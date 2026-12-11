# `@pierre/ecs/modules/chunk-streaming`

Keeps the part of a big world that matters loaded: you name the points the
world must exist around (a player, a camera) and a radius, and the streamer
loads the chunks inside it nearest first through a job you supply, then drops
the ones left behind. It holds plain data and callbacks and works without a
world or any entities; what a chunk's value is, and how it is built, is yours.

## Streaming around a player

```ts
import { ChunkStreamer } from '@pierre/ecs/modules/chunk-streaming';

const terrain = new ChunkStreamer<Uint8Array>({
  chunkSize: { x: 16, y: 16, z: 16 },
  loadRadius: 96,
  unloadRadius: 128,
  load: coord => generateChunk(coord.x, coord.y, coord.z), // sync, or a Promise
  onLoad: (coord, cells) => showChunk(coord, cells),
  onUnload: coord => hideChunk(coord),
  onError: (coord, error) => console.error('chunk failed', coord, error),
});

// Each frame, with the positions the world must surround:
terrain.update([player.position]);
```

`update` unloads the chunks beyond `unloadRadius` of every source, starts jobs
for the chunks within `loadRadius`, then applies the results that are ready.
Distances run from a source's exact position to the chunk's box, in the same
world units as `chunkSize`, and are recomputed on every `update`. Chunk `(0, 0,
0)` starts at the origin and chunk coordinates are integers, up to 65,536
either side of it on each axis. With no sources every chunk is unloaded.

Setting `unloadRadius` above `loadRadius` leaves a margin where a chunk stays
loaded, so a source hovering at the edge of the load radius does not load and
unload the same chunk over and over. It defaults to `loadRadius` and may not be
smaller.

## Options

```ts
interface ChunkStreamerOptions<T> {
  chunkSize: Vec3;                         // world units per chunk, positive
  loadRadius: number;
  unloadRadius?: number;                   // default loadRadius
  bounds?: { min: Vec3; max: Vec3 };       // inclusive chunk coordinates
  maxInFlight?: number;                    // default 4
  maxAppliedPerUpdate?: number;            // default Infinity
  lodRadii?: readonly number[];            // default none, see Level of detail
  lodMargin?: number;                      // default 0
  load: (coord: Readonly<Vec3>, level: number) => T | PromiseLike<T>;
  ready?: (coord: Readonly<Vec3>, level: number) => boolean;
  onLoad?: (coord: Readonly<Vec3>, value: T, previous: T | undefined, level: number) => void;
  onUnload?: (coord: Readonly<Vec3>, value: T, level: number) => void;
  onError?: (coord: Readonly<Vec3>, error: unknown, level: number) => void;
}
```

Every callback ends with the node's `level`, which is always `0` without
`lodRadii`; a callback that ignores it is unaffected.

- `bounds` limits the chunks that exist; nothing outside it loads. A 2D game
  sets the `z` range to `0..0`, a world made of columns sets the `y` range to
  `0..0`. The default is the full ±65,536 range.
- `maxInFlight` caps the jobs running or finished but not yet applied. A
  synchronous `load` counts until the same `update` applies it, so an `update`
  starts at most `maxInFlight` of them. A job whose chunk was unloaded keeps its
  slot until it settles, so a pool behind `load` never queues work. A node of a
  swap that waits for the rest of its swap is the exception (see
  [Swaps](#swaps)).
- `maxAppliedPerUpdate` caps how many results `onLoad` receives in one
  `update`, nearest first, to spread the cost of applying them over frames. A
  result that waits keeps its in-flight slot, except a swap node (see
  [Swaps](#swaps)).
- `ready` holds a chunk back: while it returns `false` the chunk is
  `'waiting'`, asked again on every `update`, and takes no slot. Use it for a
  chunk whose job needs other data first, such as a neighbour's. `ready` is
  asked only while a slot is free, so a wanted chunk reads `'unloaded'`, not
  `'waiting'`, in an `update` that starts with every slot taken.
- A result is applied in the first `update` after its job settles, so an
  asynchronous job is never applied between two `update` calls. A job that
  settles for a chunk that was unloaded, or that is beyond `unloadRadius` by the
  next `update`, is dropped without `onLoad`.

## Reading and changing chunks

```ts
class ChunkStreamer<T> {
  update(sources: Iterable<Readonly<Vec3>>): void;
  chunkCoordOf(position: Readonly<Vec3>): Vec3;
  get(cx: number, cy: number, cz: number, level?: number): T | undefined;
  has(cx: number, cy: number, cz: number, level?: number): boolean;
  status(cx: number, cy: number, cz: number, level?: number): ChunkStatus;
  reload(cx: number, cy: number, cz: number, level?: number): void;
  unload(cx: number, cy: number, cz: number, level?: number): void;
  levelOf(cx: number, cy: number, cz: number): number | undefined;
  clear(): void;
  entries(): IterableIterator<[Readonly<Vec3>, T, number]>;
  readonly loadedCount: number;
  readonly pendingCount: number;
}

type ChunkStatus = 'unloaded' | 'waiting' | 'loading' | 'loaded' | 'failed';
```

- `status` is `'waiting'` while `ready` holds the chunk, `'loading'` while its
  first job runs or waits to be applied, `'loaded'` once it has a value,
  `'failed'` after a job threw and `'unloaded'` for a chunk the streamer does not
  hold. `get` returns the chunk's current value, or `undefined` while it has
  none.
- `reload` runs a chunk's job again, for a chunk whose source data changed. A
  loaded chunk keeps its old value, readable with `get`, until the new one is
  applied (`onLoad` receives both), and runs ahead of new loads, still gated by
  `ready`. A chunk that is loading applies the result of its running job, then
  runs once more. A failed chunk retries. Any other chunk is left alone.
- `unload` drops a chunk at once: `onUnload` is called if it has a value and a
  running job is discarded. A chunk still within range loads again on the next
  `update`. `clear` unloads every chunk.
- A job that throws or rejects calls `onError` and leaves the chunk `'failed'`,
  not retried until `reload`, or until it is unloaded and wanted again. When a
  reload fails the chunk keeps its previous value, readable with `get`, and
  `onUnload` still receives it later.
- `pendingCount` is the number of chunks with a job running or waiting to be
  applied, reloads included.

Callbacks may call `reload`, `unload` and the read methods, and an exception in
one propagates out of `update` with the streamer left consistent. Calling
`update` from a callback throws.

## Level of detail

Far from a source a world can be loaded coarser. With `lodRadii`, a chunk is
part of a node of level `k`, which covers `2^k` chunks per axis, and the streamer
loads fine nodes near a source and coarse ones farther out:

```ts
import { ChunkStreamer } from '@pierre/ecs/modules/chunk-streaming';

const terrain = new ChunkStreamer<Uint8Array>({
  chunkSize: { x: 16, y: 16, z: 16 },
  loadRadius: 256,
  lodRadii: [64, 128],  // level 0 within 64, level 1 within 128, level 2 beyond
  lodMargin: 16,
  load: (coord, level) => buildNode(coord.x, coord.y, coord.z, level),
  onLoad: (coord, cells, _previous, level) => showNode(coord, cells, level),
  onUnload: (coord, _cells, level) => hideNode(coord, level),
});

terrain.update([player.position]);
```

- `lodRadii[k]` is how far level `k` reaches. Nodes of level `lodRadii.length`
  tile the world within `loadRadius`; each is split into its eight children
  (fewer where `bounds` clips them) while a source is nearer than the radius
  below it, and the children split the same way down to level 0. Strictly
  ascending, positive, each below `loadRadius`, at most 16.
- A node of level `k` at `(x, y, z)` covers the chunks `x·2^k … (x+1)·2^k − 1`
  on the x axis and likewise on y and z, clipped to `bounds`. Its coordinates
  stay on a grid aligned to the origin, so nodes do not move with a source. The
  distance to a node is measured to its clipped box.
- `lodMargin` is extra distance a source must pass before a split node merges
  back: it splits at `lodRadii[k]` and merges at `lodRadii[k] + lodMargin`.
- `get`, `has`, `status`, `reload` and `unload` take the node's level as a last
  argument, default `0`. `entries` yields it as the third item, and
  `levelOf(cx, cy, cz)` returns the level the wanted layout gives a chunk as of
  the latest `update`, or `undefined` for a chunk it does not cover.
- `unloadRadius` applies to the top-level nodes: one that has loaded or running
  nodes stays until it is beyond `unloadRadius` of every source.

### Swaps

A node that replaces shown ones (a split, a merge, a teleport) is not applied
alone. The streamer loads every node of the swap, applies them together in one
`update` (each new node's `onLoad`, then each replaced node's `onUnload`), and
until then keeps showing the old nodes, so the shown nodes never leave a hole or
overlap. A node with nothing shown under it loads and applies alone.

- A node of a swap that is loaded and waiting for the others holds no
  `maxInFlight` slot, so a swap larger than `maxInFlight` completes.
- A swap counts as many results as it has new nodes towards
  `maxAppliedPerUpdate` and is never split: it waits for an update where it
  fits, or is applied alone when it is the first thing applied.
- When a node of a swap fails, `onError` is called and the old nodes stay shown.
  `reload` of the failed node retries it.
- When the wanted layout changes before a swap completes (the source came back),
  the swap is dropped: its loaded nodes are discarded without `onLoad` and the
  old nodes stay.
- `reload` of a shown node reloads it by itself, keeping its value until the new
  one arrives.

Loads start nearest first across all levels.

## Jobs off the main thread

`load` may return a promise, so a job can run on a pool from
[`modules/worker-pool`](../worker-pool/README.md). `maxInFlight` then matches
the number of workers, and the job's result arrives in `onLoad`:

```ts
import { ChunkStreamer } from '@pierre/ecs/modules/chunk-streaming';
import { WorkerPool } from '@pierre/ecs/modules/worker-pool';

const pool = new WorkerPool<{ x: number; z: number }, Uint8Array>(
  () => new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' }),
  { size: 3 },
);

const terrain = new ChunkStreamer<Uint8Array>({
  chunkSize: { x: 16, y: 1, z: 16 },
  bounds: { min: { x: -64, y: 0, z: -64 }, max: { x: 63, y: 0, z: 63 } },
  loadRadius: 128,
  maxInFlight: pool.size,
  load: coord => pool.run({ x: coord.x, z: coord.z }),
  onLoad: (coord, cells) => showChunk(coord, cells),
});
```

## Dependencies

- `modules/math` — the `Vec3` type used for chunk sizes, positions and
  coordinates.
