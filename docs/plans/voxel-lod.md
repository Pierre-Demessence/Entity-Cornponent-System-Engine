# Voxel block LOD (`modules/voxel`, `modules/chunk-streaming`)

Delivers the backlog entry **`modules/voxel` — block LOD**, proven by giving the
endless `examples/minecraft` a far view distance.

Canon (checked against sources, 2026-12): Distant Horizons (quadtree of
sections, each detail level halves the resolution; a merged slice keeps the
most common value of its 2×2 columns and the top block's colour; cracks hidden
by vertical column walls and overdraw), godot_voxel `VoxelLodTerrain` (grids of
blocks twice the size per level, `lod_distance` doubling per level, a parent
kept until its children are ready and the reverse, `generate_block(…, lod)`;
blocky meshers have limited LOD support), bevy_voxel_world (`chunk_lod` per
chunk, a level-L chunk spans `32 << L` voxels at the same sample count, old
chunks despawned once the new ones cover them, seams left to the game, its
example uses skirts), Godot `visibility_range_*_margin` (hysteresis), Unity
`LODGroup`, Unreal HLOD.

Status: Items 1–7 done; finished, waiting for the user's review (play test, then "finish").

## Goal

Far terrain is drawn as coarser blocks (2, 4, then 8 blocks wide) so minecraft
shows land out to 1,024 blocks instead of 128, with no holes where two levels of
detail meet. The engine gains the pieces any block game needs for this:
shrinking a block grid, meshing it without cracks, and choosing each area's
level by distance in the chunk streamer.

## Acceptance criteria

- **AC1** `downsampleVoxels(source, region, level, { visibility?, out? })` returns
  the region's ids at `2^level`-cell resolution, size `ceil(size / 2^level)` per
  axis, x fastest, built by `level` halvings. A 2×2×2 group (fewer cells on an odd
  edge) is non-empty when at least half its cells are; its id is then the most
  common non-empty id of its upper layer, or of its lower layer when the upper one
  is empty; ties go to the smaller id. Translucent ids count as non-empty. Level 0
  copies. A non-integer level, a level above 16 or a bad `size` throw
  `RangeError`. `voxelArraySource(data, min, size)` is a `VoxelSource` over such an
  array (`0` outside the box). Check: unit tests per rule.
- **AC2** `VoxelMeshOptions.emptySides: readonly VoxelFace[]` makes both meshers
  read the one-cell border slab on each listed side as empty, its edge and corner
  cells included: the cells along it draw their faces toward it, and ambient
  occlusion treats it as open. Unlisted sides are unchanged; an invalid face throws
  `RangeError`. Check: unit tests.
- **AC3** Seams close: for each level pair 0/1, 0/3, 1/2 and 2/3 and each of the
  ±x and ±z sides, over terrain with a slope, a fine-higher cliff and a
  coarse-higher cliff on the border, the finer region meshed with that side open
  and the coarser one (downsampled, from an array source, `scale` `2^level`) cover
  every unit square of the shared border plane between the two surfaces with a
  quad facing the lower side. Check: `lod-seams.test.ts` in `modules/voxel`.
- **AC4** `VoxelGeometryOptions.scale` (default 1) multiplies positions and UVs,
  and `color` / `brightness` receive world cells `(min + origin) × scale`. A
  non-positive or non-finite scale throws `RangeError`. Check: unit tests.
- **AC5** With `lodRadii` (strictly ascending, each below `loadRadius`) the
  streamer's wanted layout is: top-level nodes (level `lodRadii.length`) within
  `loadRadius`; a level-k node split into its children while a source is nearer
  than `lodRadii[k-1]`, merged back once every source is at least
  `lodRadii[k-1] + lodMargin` away. A level-k node `(x, y, z)` covers chunks
  `x·2^k … (x+1)·2^k − 1` per axis, clipped to `bounds`. `levelOf(cx, cy, cz)` gives
  the wanted layout's level over a chunk. Without `lodRadii` every existing
  streamer test passes unchanged. Bad radii or a negative margin throw
  `RangeError`. Check: unit tests.
- **AC6** Swaps leave no hole and no overlap: the nodes replacing a shown area are
  applied in one `update`, once all are loaded (new nodes' `onLoad`, then the
  replaced nodes' `onUnload`). A failing member calls `onError` and the old nodes
  stay until a `reload` of that member succeeds or the layout abandons the swap; an
  abandoned swap drops its pending nodes without `onLoad`; moving back and forth
  inside the margin swaps nothing. Check: unit tests plus a seeded random walk
  asserting, after every `update`, that shown nodes are disjoint and cover every
  chunk they covered before that is still within `unloadRadius`.
- **AC7** Loads run nearest first across levels. A settled member waiting for the
  rest of its swap holds no `maxInFlight` slot, so a group larger than
  `maxInFlight` completes (test with `maxInFlight` 1 and an 8-node split). A swap
  group counts its size against `maxAppliedPerUpdate` and is never split (it may
  exceed the budget when it is the first thing applied in that `update`). Check:
  unit tests.
- **AC8** Minecraft's coarse job: a level-k node's mesh equals meshing
  `downsampleVoxels` of its chunks generated one by one, with edited chunks taken
  from the grid when their data is loaded and from the session edits otherwise.
  Check: `terrain-jobs.test.ts`.
- **AC9** In minecraft (radii a `createGame` option; tests run with `lodRadii`
  `[32, 64]` and `loadRadius` 128), after the spawn area settles the shown nodes
  cover every chunk within `loadRadius` without overlap, and every level-0 node in
  the wanted layout has its 9 data chunks inside the data load radius; a level-0
  chunk beside a coarser node is meshed with that side open and re-meshed when the
  neighbour's level changes; walking moves the rings; `R` reloads every node that
  held an edit. Check: `game.test.ts`, in-process jobs.
- **AC10** One chunk entity per shown node with its level; the frustum cull uses
  the node's box. With fog off and a magenta clear colour, a headless frame from a
  hilltop looking 30° down across the level-0/1 and level-1/2 rings has no run of
  more than 2 magenta pixels in any row below the terrain's silhouette. Check:
  `game.test.ts` and a scratch Playwright script.
- **AC11** At full radius in the hub: during a 30 s headless sprint the longest
  streaming tick on the main thread stays under 4 ms, and the first full layout is
  loaded within 30 s of spawn on the dev machine (numbers in the commit body).
  Check: scratch Playwright script.
- **AC12** Gate green after every item: lint, `typecheck`, `typecheck:examples`,
  `test`, `docs:api`, `docs:usage`, `docs:manual`, `docs:examples` regenerated
  when their input changes; both READMEs describe without justifying and their
  samples compile. Check: the commands.

## Design

**Downsampling.** A pure function over a `VoxelSource`, so it works on a grid, a
chunk copy or a worker array. The half-full rule keeps volume: a coarse surface
is on average as high as the real one, not raised by up to `2^level − 1` as an
"any solid" rule would (which turns forests into plateaus at 8×). Its cost: a
feature thinner than half a coarse cell (a one-block bridge, a lone trunk)
disappears at that level. The upper-layer rule picks the block seen from above
(grass over dirt), close to Distant Horizons' top-block colour.

**Seams: open sides.** A side listed in `emptySides` draws vertical walls along
the region's edge, as Distant Horizons does. On a solid heightfield, walls between
two areas sit inside the other area's ground except where the surface steps,
where they are the step's real face; since a coarse surface can be higher or
lower than the fine one, both sides of a level change are open. Coarse nodes are
meshed from an array source with nothing around it, so all their sides are open
(bottom faces included: a few merged quads) and they need no neighbour data.
Known costs: a cave or overhang crossing a coarse border is walled off, seen only
from far; a crack can show for the frames between a neighbour's swap and a
level-0 chunk's re-mesh, which the minecraft side rule below keeps rare.
Block light (`docs/plans/voxel-light.md`) sets how `emptySides` reads light and
leaves coarse nodes unlit; whichever plan lands second applies its "Block LOD"
rules.

**Streamer layout.**

```ts
interface ChunkStreamerOptions<T> {
  // existing options …
  lodRadii?: readonly number[];      // lodRadii[k]: how far level k reaches
  lodMargin?: number;                // default 0
}
// Every callback gains a trailing `level`: load(coord, level), ready(coord, level),
// onLoad(coord, value, previous, level), onUnload(coord, value, level),
// onError(coord, error, level). get / has / status / reload / unload take an
// optional trailing level (default 0); entries() yields it; levelOf(cx, cy, cz).
```

Node coordinates align to a global `2^k` grid, so they do not move with the
player. Distance is box distance to the node's clipped box. A swap group is a set
of shown nodes and the wanted nodes covering the same chunks; it may span several
levels after a teleport. A `reload` of a shown node is a group of one.

**Minecraft.**

```mermaid
flowchart LR
  P[player] --> D[data streamer<br/>level 0, radius 192]
  P --> M[mesh streamer<br/>levels 0–3, radius 1024]
  D -- grid --> M0[level-0 job, mesh worker<br/>padded chunk, open sides]
  M --> M0
  M --> MK[coarse job, coarse workers<br/>generate or edited copy → downsample → greedy mesh, scale 2^k]
  M0 --> R[chunk entity per node]
  MK --> R
```

- **Levels.** `lodRadii` `[128, 256, 512]`, `loadRadius` 1,024, `unloadRadius`
  1,088, `lodMargin` 16; levels 0–3, coarse cells 2, 4, 8 blocks (48 is divisible
  by 8).
- **Data radius.** A level-0 chunk can sit 144 + 22.6 (half a level-1 node's
  diagonal) from the player while its parent is not yet merged, and needs a
  neighbour one more chunk out: data load 192 (was 168) and unload 224.
- **Pools.** Three `WorkerPool`s from `n = max(3, hardwareConcurrency − 1)`: mesh 1
  (level-0 jobs, so an edit's re-mesh never waits behind a coarse job), data
  `max(1, floor((n − 1) / 2))`, coarse the rest. The data streamer's `maxInFlight`
  is its pool size; the mesh streamer's is `1 + coarse` and its `load` routes by
  level. `ready` is true for coarse nodes.
- **Coarse job.** Input `{ x, z, level, edits: { cx, cz, cells }[] }` (cells
  transferred); it generates each other chunk of the node with `generateChunk`,
  downsamples chunk by chunk into a 16 × (48 >> k) × 16 array (equal to
  downsampling the node, since chunks align with groups) and returns the mesh,
  buffers transferred. Filling to 1,024 generates about 13,000 chunks; the old
  whole-map generator costs 4.7 ms per chunk, so Item 4 re-measures `generateChunk`
  first. A coarse generator (godot_voxel's `lod` argument) is left out: far terrain
  would differ from the downsampled near terrain.
- **Level-0 sides.** A side is open when the neighbour chunk is coarse in the
  wanted layout (`levelOf`) or in the shown nodes (the game's node map); the
  version scan also reloads a chunk whose side set changed.
- **Edits.** Only level-0 chunks are within reach. A merge abandoned because the
  player came back discards its result; `R` reloads every node that held an edit.
  World-streaming's safety net (a data unload unloads meshed neighbours) is
  dropped: a level-0 mesh stays drawn without its data, and its re-mesh waits on
  `ready`.
- **Look.** Fog from 600 to 1,000, camera near 0.1 (was 0.05, for depth
  precision) and far 1,100; the stats line counts nodes per level.

## Checklist

- [x] **Item 1 — downsampling.** `src/modules/voxel/downsample.ts`
  (`downsampleVoxels`, `voxelArraySource`), tests, index export, README "Level of
  detail" section with a runnable sample (AC1).
  - Visible after: nothing: engine API only.
  - Needs you: nothing.
- [x] **Item 2 — open sides and scale.** `mesher.ts` `emptySides`, `geometry.ts`
  `scale`, `lod-seams.test.ts`, README (AC2–AC4); voxel-light's AC7 if that
  plan has landed.
  - Visible after: nothing: engine API only.
  - Needs you: nothing.
- [x] **Item 3 — streamer levels.** `chunk-streamer.ts` layout, swaps, slot rule,
  `levelOf`, tests including the random walk, README "Level of detail" section
  (AC5–AC7).
  - Visible after: a new section on the Manual's Chunk streaming page.
  - Needs you: nothing.
  - Decided during the run: `levelOf` returns `undefined` for a chunk the wanted layout does not cover (outside `bounds`, beyond the load radius, before the first `update`, after `clear`), not a sentinel number, since item 5 must tell "no node" from "level 0". Alternative: `-1`. Change it in `levelOf` and its README line.
  - Decided during the run: `lodRadii` takes positive radii and at most 16 entries (a top-level node then spans the whole ±65,536 coordinate range); the plan only said strictly ascending and below `loadRadius`. Alternative: allow 0 or more levels. Change it in the constructor checks.
  - Decided during the run: a top-level node that has anything loaded or running stays in the layout up to `unloadRadius`, while one with only a waiting record leaves at `loadRadius`, as for plain chunks; it is what keeps shown nodes covering every chunk still within `unloadRadius`. Alternative: keep a node only while its own box is within `loadRadius`. Change it in `computeLayout`.
  - Decided during the run: when a swap does not fit the rest of `maxAppliedPerUpdate`, the update stops applying results (errors still run) instead of applying smaller ones that are farther, so a large swap is not starved by nearer ones. Alternative: skip it and keep going. Change it in `apply`.
- [x] **Item 4 — coarse jobs.** Measure `generateChunk`; `terrain-jobs.ts` coarse
  job, worker message, inline version, the three pools (AC8).
  - Visible after: nothing: the jobs are not called yet.
  - Needs you: nothing.
  - Measured during the run: `generateChunk` costs 5.6 ms per chunk (200 chunks, warm, under Vitest); downsampling a chunk costs 0.08 to 0.12 ms at levels 1 to 3. Filling to 1,024 generates about 13,000 chunks: 73 s on one core, about 5 s on the 15 coarse workers a 32-thread machine gets, 24 s on 3. AC11's 30 s fits the dev machine; no coarse generator is needed.
  - Decided during the run: coarse jobs accept levels 1 to 4 (`MAX_COARSE_LEVEL`, log2 of `CHUNK`): a chunk's 16 cells must divide into whole coarse cells, which 2^5 does not. Level 0 is the mesh job, not a coarse node, and the plan's levels 1 to 3 fit. Alternative: allow any level and clip. Change it in `meshCoarse`.
  - Decided during the run: `TerrainJobs.coarse(x, z, level, edits)` is a required member, and `meshCoarse` takes the generator as an argument (the worker and `inlineJobs` bind the seed), so the tests keep their generated-chunk cache. `WorkerJobs.size` is replaced by `dataSize` and `coarseSize`; `main.ts` takes `dataSize` for the data streamer and keeps the mesh streamer at 1 until item 5 sets it to `1 + coarseSize`. Alternative: an optional job or a seed in the job. Change it in `terrain-jobs.ts`.
- [x] **Item 5 — minecraft levels.** Radii options, data radius, mesh streamer
  levels, level-0 side sets, `ChunkDef.level`, cull and renderer by node box, `R`
  reload, safety net removed, coarse nodes unlit if voxel-light has landed;
  `game.test.ts` (AC9, AC10). Relies on item 3's `levelOf` returning `undefined`
  for a chunk no node covers (not a number), to tell "no node" from level 0.
  The worker coarse job transfers the edits' buffers (they are detached after the
  call), so this item passes fresh copies of the grid's cells for every coarse
  call, never views of the grid's own storage, and a retry after a failure sends
  new copies; add a test for that retry.
  - Visible after: land reaches the horizon as coarser blocks.
  - Needs you: nothing.
  - Decided during the run: the radii and margin are `WorldOptions.mesh.lodRadii` / `lodMargin` (no `createGame` exists; `makeWorld` takes them), defaulting to `[128, 256, 512]` and 16; an empty `lodRadii` gives the plain one-column streamer the older tests use. Alternative: a separate option object. Change it in `mesh-streamer.ts` and `game.ts`.
  - Decided during the run: the camera clip planes (near 0.1, far 1,100) and the fog (600 to 1,000) change here, not in item 6, because land at the horizon is not visible with the old far plane of 220; item 6 keeps the stats line and the AC11 measurements. Alternative: leave them for item 6. Change it in `game.ts` (`CAMERA_NEAR`, `CAMERA_FAR`) and `render.ts` (`FOG_NEAR`, `FOG_FAR`); `makeRenderer` also takes an optional look (clear colour, fog on or off) for the AC10 check.
  - Decided during the run: the version scan (`reloadStaleMeshes`) skips a level-0 chunk the wanted layout no longer holds at level 0: its re-mesh would only run ahead of the coarse nodes that replace it (reloads start before new loads), which stalled a walk's swaps for several ticks. Alternative: re-mesh it anyway. Change it in `reloadStaleMeshes`.
  - Decided during the run: `TerrainJobs.mesh` and `meshChunk` take an optional trailing `openSides` (default none); the worker request carries `sides`. Alternative: a required argument. Change it in `terrain-jobs.ts`.
  - Decided during the run: a failed coarse node is retried by `reload`, as a failed data or level-0 chunk is; no automatic retry is added, and the retry test calls `reload`. Alternative: retry from the streaming system. Change it in `streamingSystem`.
  - Not applicable: "coarse nodes unlit if voxel-light has landed": `docs/plans/voxel-light.md` has not landed, so the voxel-light plan applies its "Block LOD" rules when it does.
  - Measured during the run: hilltop view at full radius with real workers: 840 nodes and 505 data columns settled within about 18 s of loading the page; longest streaming tick 4.1 to 5.6 ms in that scratch page (Item 6 measures AC11 properly); no run of more than 1 magenta pixel below the silhouette (AC10).
- [x] **Item 6 — view distance.** The stats line counts shown nodes per level
  (it still reads "N drawn / M meshed" over all levels), and the AC11
  measurements. Item 5 already set the camera near and far and the fog. Profile
  `update()` and `reloadStaleMeshes` (the per-tick `openSideMask` scan over
  `meshVersions`) first: Item 5's scratch page read the longest streaming tick at
  4.1 to 5.6 ms, above AC11's 4 ms bound, so AC11 may need a fix there.
  - Visible after: the far view in the hub, with fog only at the very edge.
  - Needs you: play test in the hub: look out from a hill, sprint, walk up to a
    wall at eye level to check the 0.1 near plane does not clip it, watch the
    ring edges for holes or popping (at the end).
  - Measured during the run (AC11): real workers on a 32-thread machine, headless Chrome, the game's own `start()` with `streamingSystem.run` and `ChunkStreamer.update` timed in a scratch page (timer resolution 0.1 ms). First full layout (858 nodes: L0 276, L1 207, L2 207, L3 168, 0 jobs left) 14 s after the page opened. During a 30 s Shift+W sprint with jumps (193 blocks) the longest streaming tick was 2.7 ms (p99 1.7 ms, mean 0.8 ms: data `update` 0.22, mesh `update` 0.32, `reloadStaleMeshes` and the rest 0.24, at most 0.6); during the load, 3.8 ms. No tick passed 4 ms, so no fix was needed in `update()` or the `openSideMask` scan; item 5's 4.1 to 5.6 ms was not reproduced (a different scratch page; cause not found).
  - Decided during the run: the stats line keeps its first line as it was and adds a second, `nodes L0 276 · L1 207 · L2 207 · L3 168`, with the hint moved from 24 to 40 px; one long line wrapped over the hint on a phone-width page. The two lines are separate elements (`stats`, `statsNodes` in a `statsBox`), so the first still wraps on a narrow page. Alternative: one line. Change it in `main.ts` (`statsBox`, `hint`).
  - The far view (rings, fog at the edge) was screenshotted in item 5 (`5-hilltop-fog.png`); item 6 changes only the stats overlay, so its pictures show the overlay at ground level.
- [x] **Item 7 — finish.** Decisions (open sides instead of transition meshes;
  downsampled full generation instead of a coarse generator; the half-full
  rule), delete the backlog entry and this plan.
  - Visible after: nothing: docs only.
  - Needs you: "finish" after the play test (stops the run).
