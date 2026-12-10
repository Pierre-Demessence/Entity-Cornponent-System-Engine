# World streaming (`modules/chunk-streaming`)

Delivers the streaming half of the backlog entry **World streaming / chunking**
(chunked saves become their own entry), proven by turning `examples/minecraft`
into an endless world in the same branch.

Canon (solid, one consumer; checked against the docs): Unreal World Partition
(streaming sources, a loading range, cells unloaded when no source covers them,
4 cells loading at once by default), `godot_voxel` (`VoxelViewer.view_distance`,
`VoxelTerrain.bounds`, data `block_loaded` and `mesh_block_entered` signals, a
main-thread apply budget, `VoxelStream` saving modified blocks only),
`bevy_voxel_world` (`spawning_distance`, `min_despawn_distance`,
`max_spawn_per_frame`, `max_active_chunk_threads`, nearest first). Transfer: MDN
`postMessage(message, transfer)`, Comlink `transfer(value, buffers)`.

Status: items 1 to 7 done; next open item is 8 (finish).

## Goal

A game names the points the world must exist around and a radius; the engine
loads the chunks inside it nearest-first through the game's own async job, drops
the ones left behind, and re-runs a chunk's job on request while the old result
stays. Minecraft becomes an endless world built that way, generated and meshed
in Web Workers, with edits kept for the session.

## Acceptance criteria

- **AC1** `WorkerPool.run(input, { transfer })` and `handleJobs(fn, { transfer })`
  post with the given buffers (input) and the picker's buffers (result); the
  sender's buffers are detached afterwards. Without options nothing changes;
  `pool.size` is the worker count. Check: unit tests over a Node
  `MessageChannel` (the `handleJobs` test fakes the worker global).
- **AC2** `update(sources)` loads every chunk inside `bounds` whose box is within
  `loadRadius` of a source position (exact position, recomputed every update),
  nearest first, ties by coordinate; at most `maxInFlight` jobs running or settled
  but unapplied; sync results applied in the same `update`, async ones in the first
  `update` after they settle; at most `maxAppliedPerUpdate` applied per `update`.
  Nothing outside `bounds` or `loadRadius` starts loading. Check: unit tests,
  including a source moving inside one chunk across a radius boundary.
- **AC3** A chunk farther than `unloadRadius` (default `loadRadius`) from every
  source is unloaded, `onUnload` called once; between the radii it stays. A job
  that settles for a chunk unloaded or beyond `unloadRadius` is dropped without
  `onLoad`. Check: unit tests.
- **AC4** `ready(coord) === false` holds a chunk as `'waiting'`, retried each
  update. `reload` on a loaded chunk re-runs it ahead of new loads (still gated by
  `ready`) while `get` returns the old value (`onLoad` gets both); on a loading
  chunk the running result is applied, then the job runs once more; on a failed
  chunk it retries; otherwise it does nothing. `unload` drops a chunk at once,
  discarding a running job. Callbacks may call `reload`, `unload` and the read
  methods. `clear()` unloads all. Check: unit tests, one per case.
- **AC5** A job that throws or rejects calls `onError` and leaves the chunk
  `'failed'`, not retried until `reload` or it is unloaded and wanted again.
  `unloadRadius < loadRadius`, a non-positive chunk size, `maxInFlight < 1` and
  inverted bounds throw `RangeError`. Check: unit tests.
- **AC6** `generateChunk(cx, cz, seed)` is deterministic; chunks generated one by
  one and assembled equal a reference that generates a 5 × 5-chunk region in one
  pass (ground plus every tree rooted in it or within 2 cells of it), and the seed
  used has a tree rooted within 2 cells of a border. The ground of the 96 × 48 × 96
  area at the origin for seed 1337 equals the pre-change ground. Check:
  `worldgen.test.ts`.
- **AC7** As the player walks, data chunks load ahead and unload behind, meshed
  chunks follow, and after every tick each meshed chunk has its 8 neighbours'
  data loaded; a 30-chunk walk keeps both counts bounded. Unloading a data chunk
  by hand unloads its meshed neighbours. Check: `game.test.ts`, in-process jobs.
- **AC8** A block edit re-meshes, through the grid versions, the chunk holding it
  and each meshed neighbour it touches (border and corner cases, as today's
  `setBlock` tests); the old mesh stays until the new one is applied; an edit
  landing while that chunk's mesh job runs gets one more mesh after it. Check:
  `game.test.ts` with deferred jobs.
- **AC9** An edited chunk that unloads and loads again keeps its edits; a chunk
  only touched by a neighbour's edit is regenerated, not stored; `R` forgets all
  edits. Check: `game.test.ts`.
- **AC10** A chunk without loaded data collides as solid and is air to the
  crosshair; below `y = 0` is solid and above `HEIGHT` open. After spawn, `R` or a
  respawn the player is held still (no gravity) with a "Generating world…" hint
  until the spawn chunk's data is loaded, then placed on its surface; the home
  beacon is set at that first placement and hidden before. Check: `game.test.ts`,
  `voxels.test.ts`.
- **AC11** Only `terrain-jobs.ts`, `inline-jobs.ts`, `terrain.worker.ts`,
  `worldgen.ts` and tests reference `generateChunk`, `meshVisibleFaces` or
  `voxelQuadsToMesh`, and `main.ts` does not import `inline-jobs.ts`. A headless
  30 s sprint in the hub, started once the spawn area has settled, never meets a
  chunk without data, and the longest streaming tick on the main thread stays
  under 4 ms (numbers in the commit body). Check: `git grep`; a scratch Playwright
  script.
- **AC12** `modules/chunk-streaming` imports only core and `modules/math`
  (README says so), its README and JSDoc describe without justifying, its samples
  compile, and the Manual lists it under "World, saves and services". Gate green
  after every item: lint, `typecheck`, `typecheck:examples`, `test`, and
  `docs:api`, `docs:usage`, `docs:manual`, `docs:examples` regenerated when their
  input changes. Check: the commands.

## Design

**Worker pool.** `WorkerLike.postMessage(message, transfer?)`; a queued job keeps
its transfer list. A result picker (`result => buffers`), not auto-detection,
which would detach buffers the worker keeps. Priority and abort of queued jobs
stay out: the streamer caps its own jobs, so the pool queue stays empty.

**Streamer.** Plain data and callbacks, no world; chunk coordinates are a `Vec3`
(2D games set `bounds` z `0..0`, column worlds y `0..0`), limited to ±65,536 per
axis like `VoxelGrid`.

```ts
interface ChunkStreamerOptions<T> {
  chunkSize: Vec3; loadRadius: number; unloadRadius?: number;
  bounds?: { min: Vec3; max: Vec3 };            // inclusive chunk coordinates
  maxInFlight?: number;                         // default 4
  maxAppliedPerUpdate?: number;                 // default Infinity
  load: (coord: Readonly<Vec3>) => T | PromiseLike<T>;
  ready?: (coord: Readonly<Vec3>) => boolean;
  onLoad?: (coord: Readonly<Vec3>, value: T, previous: T | undefined) => void;
  onUnload?: (coord: Readonly<Vec3>, value: T) => void;
  onError?: (coord: Readonly<Vec3>, error: unknown) => void;
}
class ChunkStreamer<T> {   // status: 'unloaded' | 'waiting' | 'loading' | 'loaded' | 'failed'
  update(sources); get / has / status(cx, cy, cz); chunkCoordOf(position);
  reload / unload(cx, cy, cz); clear(); entries(); loadedCount; pendingCount;
}
```

`update` order: unload, dispatch (reloads, then new loads nearest-first), apply.
A sequence number per job makes late results harmless.

**Minecraft.**

```mermaid
flowchart LR
  P[player] --> D[data streamer<br/>generate job]
  D -- writeRegion --> G[(VoxelGrid)]
  P --> M[mesh streamer<br/>ready: 9 data chunks]
  G -- padded readRegion --> M
  M -- chunk entity + mesh --> R[three.js renderer]
  G -. version moved .-> M
```

- **Generation.** `generateChunk(cx, cz, seed)` returns the column in the grid's
  layout. Ground (density, caves, surface dressing) is per column, as today.
  Trees: a local integer hash of `(x, z, seed)` draws the chance and trunk height;
  a root is eligible from the tree-free ground only (grass top, `top + 8 <
  HEIGHT`), checked for every column up to 2 cells past the chunk. A cell is wood
  if any trunk covers it, else leaves if any canopy covers it and the ground is
  air, else ground, so the result does not depend on order. The pre-change ground
  hash is recorded first with the old passes minus `plantTrees`, using the fnv1a
  loop of `worldgen.test.ts`.
- **Radii** (world units, box distance): mesh load 128 (8 chunks) and unload 144;
  data load 168 (≥ 144 + a chunk diagonal) and unload 192. Budgets per tick: 4
  data and 2 meshes applied. Pool `max(2, hardwareConcurrency - 1)`: generation
  `maxInFlight` size − 1, meshing 1, so an edit's re-mesh never waits behind
  generation.
- **Tick.** A `streaming` system after `movement`: data `update`, then mesh
  `update`, then the version scan (a meshed chunk whose grid version differs from
  the one sent with its job is reloaded), then spawn placement. Data `onUnload`
  also unloads its meshed neighbours (a safety net the radii make rare).
- **Jobs.** `terrain-jobs.ts` holds the pure jobs (`generate`; `mesh` over an
  18 × 50 × 18 padded box, colours and shading moved from `render.ts`);
  `TerrainJobs` has a worker implementation (`terrain.worker.ts`, results'
  buffers transferred) and `inline-jobs.ts` for tests.
- **"Has data"** is `dataStreamer.status(...) === 'loaded'`, never
  `grid.hasChunk` (an all-air write creates no chunk).
- **Edits.** `setBlock` adds the cell's own chunk to a session `edited` set. On
  data unload an edited chunk is copied (`readRegion`) into a session map before
  `deleteChunk`; its next load returns the copy instead of a job. `R` clears both.
- **ECS.** A chunk entity per meshed chunk (`ChunkDef` gains a `mesh` counter the
  renderer watches), created on the first mesh and destroyed on unload; a
  key-to-entity map replaces `chunkIds`. Mesh arrays stay in the mesh streamer.
- **Spawn.** `GameState.spawning` holds movement and gravity; the spawn column
  stays (48, 48); `state.home` is set on the first placement after a reset.
- **Look.** Fog ends at 128 so the edge is never seen; the stats line shows drawn
  and meshed chunks and jobs pending.

## Checklist

Each item's check includes its ACs' tests; a visible item adds a headless
screenshot (the camera does not need pointer lock).

- [x] **Item 1 — worker-pool transfer.** `src/modules/worker-pool/`: options,
  `size`, tests (AC1); README documents transfer and drops the "Not included" note
  and the dead link to a deleted plan. Backlog: add "`modules/worker-pool` —
  priority and abort of queued jobs" (Deferred; Godot `WorkerThreadPool.add_task`
  `high_priority`, `AbortSignal`; gate: a consumer queueing more jobs than workers
  with mixed urgency).
  - Visible after: nothing: engine API only.
  - Needs you: nothing.
- [x] **Item 2 — `modules/chunk-streaming`.** `chunk-streamer.ts`, tests,
  `index.ts`, README with a runnable sample; `MODULE_CATEGORIES` in
  `scripts/manual.ts` (AC2–AC5, AC12).
  - Visible after: a new Manual page, Chunk streaming.
  - Needs you: nothing.
  - Decided during the run: a job slot is held until the job settles, also for a
    job whose chunk was unloaded or cleared, and a finished job holds its slot
    until it is applied. Why: a worker pool behind `load` never queues work and
    `maxAppliedPerUpdate` throttles through the same cap. Alternative: free the
    slot on unload. To change: `cancel` and `settle` in `chunk-streamer.ts`.
  - Decided during the run: `ready` is asked only while a slot is free, so a
    held chunk reads `'waiting'` only then (documented in the README and the
    `ready` JSDoc). Why: asking for candidates that cannot start costs a call per
    wanted chunk per update. Alternative: ask `ready` for every candidate without
    starting jobs. To change: `dispatch`.
  - Decided during the run: a failed reload keeps the chunk's previous value
    (`get` and `has` still answer, `onUnload` still receives it) and `reload`
    retries it; a reload requested while a job runs applies that result, then
    runs once more. Why: a consumer keeps showing the old chunk instead of a
    hole. Alternative: drop the value on failure. To change: `applyError` and
    `reload`.
  - Decided during the run: chunk coordinates are integers within ±65,536 per
    axis and keys are packed into one number; the default `bounds` is that
    range. Why: a numeric `Map` key avoids a string per chunk. Alternative:
    string keys with no limit. To change: `keyOf` and `MAX_CHUNK_COORD`.
- [x] **Item 3 — per-chunk generation.** Ground hash first, then `generateChunk`,
  the bounded map filled chunk by chunk, tests (AC6).
  - Visible after: trees stand in other places; the ground is unchanged.
  - Needs you: nothing.
  - Decided during the run: `generateChunk` is `generateRegion(x0, z0, w, d,
    seed)` over one chunk; the region form is exported for the AC6 reference and
    computes the ground of a padded area (2 cells each side, about 1.5x a chunk's
    ground cost) before laying trees. Why: one code path makes "same cells
    however the world is cut" true by construction. Alternative: compute only
    the surface height of the margin columns. To change: `generateRegion`. The
    old `generateTerrain` and `plantTrees` are removed, the game fills its map
    through `fillWorld` in `game.ts`, and `rng` leaves the minecraft entry of
    `examples/manifest.ts` (no longer imported; the manifest test requires it).
    The ground hash recorded first from the old passes minus `plantTrees` is
    `42c2fe07`.
- [x] **Item 4 — endless data.** Data streamer with inline jobs, `streaming`
  system, map rules, spawn hold and home, chunk entities per data chunk still
  meshed on the main thread from the grid, `main.ts` stats; migrate
  `game.test.ts` (settle helper) and `voxels.test.ts` (AC10, data half of AC7).
  - Visible after: the world is endless; chunks may pop and stutter.
  - Needs you: nothing.
  - Decided during the run: the data streamer calls `generateChunk` itself
    through a `generate` option of `VoxelWorld` (`makeWorld(options)`), with no
    `inline-jobs.ts` yet, and it holds the generated array as the chunk's
    value after writing it to the grid (about 12 KB per chunk). Why: item 5
    introduces `terrain-jobs.ts` and `inline-jobs.ts`; the option is the seam
    tests use to cache terrain and set small radii. Alternative: create the
    jobs files now. To change: `makeDataStreamer` in `data-streamer.ts`.
  - Decided during the run: a respawn (`respawn` in `game.ts`) holds the player
    at the spawn column again but keeps `state.home`; only `resetGame` clears
    it. Why: the plan sets the home "on the first placement after a reset".
    Alternative: re-set it on every placement. To change: `placeAtSpawn`.
  - Decided during the run: `chunk-streaming` is added to the minecraft entry's
    `modules` in `examples/manifest.ts` now, because `scripts/examples.test.ts`
    fails once the example imports it; the manifest summary stays for item 7.
    The `docs:usage` report is regenerated for the same reason.
- [x] **Item 5 — mesh streamer.** `terrain-jobs.ts`, `inline-jobs.ts`, mesh
  streamer, version scan, entities per meshed chunk, renderer reading the streamer
  (AC7, AC8). The `generate` seam and the `generateChunk` import leave `game.ts`
  for `inline-jobs.ts` (AC11); item 7 runs the AC11 `git grep` to confirm.
  - Visible after: no faces at the world edge.
  - Needs you: nothing.
  - Decided during the run: `VoxelWorld` takes `{ jobs, data, mesh }`
    (`WorldOptions`) and defaults `jobs` to `inlineJobs(WORLD_SEED)` inside
    `game.ts`, so `main.ts` never imports `inline-jobs.ts` (AC11) and item 7
    passes the worker jobs from `main.ts`. `terrain-jobs.ts` holds the types and
    the mesh job (`meshChunk`); there is no pass-through `generate` there,
    `inline-jobs.ts` and the worker call `generateChunk` themselves. Why: a
    one-line re-export of `generateChunk` adds nothing. Alternative: a `generate`
    wrapper in `terrain-jobs.ts`. To change: `makeWorld` and `inline-jobs.ts`.
  - Decided during the run: the mesh streamer holds up to 2 jobs and applies 2
    per tick for now (`MESH_IN_FLIGHT`); item 7's pool split sets it to 1. The
    grid version each mesh job was built from is kept per chunk in
    `VoxelWorld.meshVersions`, not in the streamer value, so an edit during a
    chunk's first mesh job is caught too (a chunk with no value has none to
    compare). Alternative: scan only meshed entries and miss that case. To
    change: `reloadStaleMeshes` in `mesh-streamer.ts`.
  - Decided during the run: `chunkKey` moves to `voxels.ts` and the stats line
    counts data and mesh jobs together ("loading"). Why: both streamers use the
    key; the plan's stats wording (drawn, meshed, jobs pending) belongs to item
    7's look pass. To change: `main.ts` stats line.
- [x] **Item 6 — session edits** (AC9).
  - Visible after: edits survive walking away and back.
  - Needs you: nothing.
  - Decided during the run: the edited set and the saved copies are fields of
    `VoxelWorld` (`editedChunks`, `savedChunks`); a chunk loaded back from its
    copy stays marked edited and its copy stays in the map until the next unload
    overwrites it. Why: it is saved again at its next unload with later edits,
    and a copy is 12 KB per edited chunk. Alternative: drop the copy on load.
    To change: `makeDataStreamer` in `data-streamer.ts`.
- [x] **Item 7 — workers.** `terrain.worker.ts`, worker `TerrainJobs` in
  `main.ts`, pool split, fog, manifest summary and modules (AC11).
  - Visible after: the endless world streams without stutter.
  - Needs you: play test in the hub: sprint far one way, edit on chunk borders,
    walk back to an edit (at the end).
  - Decided during the run: one `WorkerPool` serves both streamers and its
    factory is `workerJobs` in `worker-jobs.ts` (the protocol types sit in
    `terrain-jobs.ts`), called from `main.ts`, not inline in it. `main.ts`
    passes `maxInFlight` per streamer (data `size - 1`, mesh 1) and the
    `MESH_IN_FLIGHT` default stays 2 for the in-process tests. Why: keeps
    `main.ts` short and tests on the defaults. Alternative: define the jobs in
    `main.ts`. To change: `workerJobs`, `makeWorld` call in `main.ts`.
  - Decided during the run: the stats line reads "63 drawn / 228 meshed · 0
    jobs · broken 0 · placed 0". Why: the full "chunks drawn, chunks meshed,
    jobs pending" wording wrapped over the hint at 390 px, and a bare "63/228"
    left the 228 unlabelled. Alternative: separate, longer labels. To change:
    `main.ts` stats line.
- [ ] **Item 8 — finish.** Decisions (the streamer owns ordering and its job cap;
  data and meshes are two streamers), backlog (replace the entry with "Chunked
  saves for large worlds", Speculative), delete this plan.
  - Visible after: nothing: docs only.
  - Needs you: "finish" after the play test (stops the run).
