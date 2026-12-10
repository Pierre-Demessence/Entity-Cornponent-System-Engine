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
  load: (coord: Readonly<Vec3>) => T | PromiseLike<T>;
  ready?: (coord: Readonly<Vec3>) => boolean;
  onLoad?: (coord: Readonly<Vec3>, value: T, previous: T | undefined) => void;
  onUnload?: (coord: Readonly<Vec3>, value: T) => void;
  onError?: (coord: Readonly<Vec3>, error: unknown) => void;
}
```

- `bounds` limits the chunks that exist; nothing outside it loads. A 2D game
  sets the `z` range to `0..0`, a world made of columns sets the `y` range to
  `0..0`. The default is the full ±65,536 range.
- `maxInFlight` caps the jobs running or finished but not yet applied. A
  synchronous `load` counts until the same `update` applies it, so an `update`
  starts at most `maxInFlight` of them. A job whose chunk was unloaded keeps its
  slot until it settles, so a pool behind `load` never queues work.
- `maxAppliedPerUpdate` caps how many results `onLoad` receives in one
  `update`, nearest first, to spread the cost of applying them over frames. A
  result that waits keeps its in-flight slot.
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
  get(cx: number, cy: number, cz: number): T | undefined;
  has(cx: number, cy: number, cz: number): boolean;
  status(cx: number, cy: number, cz: number): ChunkStatus;
  reload(cx: number, cy: number, cz: number): void;
  unload(cx: number, cy: number, cz: number): void;
  clear(): void;
  entries(): IterableIterator<[Readonly<Vec3>, T]>;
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
