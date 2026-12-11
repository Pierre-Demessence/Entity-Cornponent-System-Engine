# Voxel block light (`modules/voxel`)

Delivers the backlog entry **`modules/voxel` — block light**, proven by dark
caves and a torch in the endless `examples/minecraft`.

Canon (checked against sources, 2026-12): Minecraft Java (minecraft.wiki
"Light", "Chunk format": sky and block light stored apart, 4 bits each, 0–15;
sky 15 goes straight down through transparent blocks undimmed, every other step
loses 1; leaves, water and other filters stop that undimmed 15 and leave block
light as through air; torch 14; above the world top is full sky; time of day
applied when light is used, not stored; a chunk is lit only once its neighbours
are loaded), Luanti (`light_source` 0–14, `LIGHT_SUN` 15,
`sunlight_propagates`; day and night banks in `param1`, blended at draw time;
per-direction `m_lighting_complete` flags finish light when an unloaded
neighbour loads; smooth lighting averages the cells around a vertex and skips
opaque ones), 0fps "Voxel lighting" (2018: breadth-first flood fill over the 6
faces, sky kept apart from block light). The removal-then-refill pass on edits
is Ben Arnold's (Seed of Andromeda, "Fast Flood Fill Lighting", site unreachable
when checked: TLS failure); Voxelize and Canvas describe the same pass.
godot_voxel documents no per-cell light.

Status: Item 6 is next; Items 1 to 5 are done. Block LOD (voxel-lod) has landed, so
"Block LOD" below applies.

## Goal

Caves and covered places are dark, open ground is lit by the sky, and a torch
the player places lights its surroundings, with light flowing across chunk
borders and updating when blocks change. The engine gains the pieces any block
game needs for this: per-cell light computed and kept up to date, and meshes
that carry it per vertex.

## Acceptance criteria

- **AC1** `computeVoxelLight(source, region, options?, out?)` returns the
  region's light, one byte per cell `sky << 4 | block`, x fastest: a cell's block
  light is the larger of its `emission(id)` and each face neighbour's block light
  minus `max(1, opacity(id))`; its sky light the same from neighbours' sky light,
  except that sky 15 enters a cell of opacity 0 straight down undimmed. Cells at
  `y ≥ sky` are open sky (15, 0); other cells outside the region pass no light.
  The result equals a brute-force relaxation on seeded random grids. A callback
  answering a non-integer or a value outside 0–15 throws `RangeError`; each is
  asked once per distinct id. Check: unit tests per rule plus the random check.
- **AC2** `VoxelLight` holds the light of its lit chunks: after any seeded random
  sequence of `addChunk`, `removeChunk`, grid edits followed by `updateCell`
  (with and without `previousId`) or `updateRegion`, every lit cell equals the
  reference: `computeVoxelLight` over the box of all lit chunks, through a source
  that reads unlit chunks as an opacity-15 id. `addChunk` with the chunk's
  precomputed `own` light gives the same result as without, and an `own` of the
  wrong length throws `RangeError`; a chunk missing from the grid lights as all
  air; `addChunk` on a lit chunk relights it; updates inside unlit chunks do
  nothing. Check: unit tests plus the random sequence, which includes emitters
  beside a removal wave, filters (opacity 1–3) and cells just under `sky`.
- **AC3** `get`, `sky`, `block` and `readRegion` read stored light; unlit cells
  read `0`, cells at `y ≥ sky` read sky 15, block 0. Check: unit tests.
- **AC4** A pass (`addChunk`, `removeChunk`, an update) that changes a light cell
  gives new versions, once per pass, to its light chunk and to each lit
  neighbour whose box grown by one cell holds it; a pass that changes nothing
  versions nothing; versions never repeat, as `VoxelGrid`'s. `updateCell` with a
  `previousId` of the same opacity skips the sky channel, and of the same opacity
  and emission skips both. Check: unit tests.
- **AC5** With `VoxelMeshOptions.light` (a `VoxelSource` of packed light), both
  meshers fill `VoxelQuads.light`, 8 per quad: per vertex sky then block, in
  sixteenths of a level, `round(16 × sum / n)` (0–240). Smooth (default): the
  average over the face's front cell, its two side cells and the corner cell on
  the layer the face looks into, skipping cells whose `visibility` is opaque and
  the corner when both sides are. `smoothLight: false`: the front cell's light on
  all four. Greedy merging joins only cells whose four vertices share one value
  per channel, with neighbours of the same values. Without `light`, quads have no
  `light` and every existing test passes. Check: unit tests, including greedy and
  per-face meshes giving the same light at each unit face's vertices.
- **AC6** `voxelQuadsToMesh` returns `light`, 2 per vertex (sky, block), each the
  level over 15, only when the quads carry light. When the occlusion sums of the
  two diagonals tie, the seam follows the diagonal with the lower sum of
  `max(sky, block)`. Check: unit tests.
- **AC7** With `emptySides` (voxel-lod), the light average skips the cells the
  source's ids make opaque, not the open side's forced-empty reading, so an open
  side does not darken the vertices along it. Applies once both plans have
  landed. Check: a unit test in whichever lands second.
- **AC8** Minecraft rules: a Torch block on hotbar key 6 emits 14 and passes
  light; leaves have opacity 1; air 0; every other block 15. Check:
  `game.test.ts`.
- **AC9** Minecraft light follows the world: a data chunk's light is added after
  its cells are written (own light computed in the generate job; a session-edit
  copy is lit on the main thread) and removed when it unloads; `setBlock` updates
  the cell with its previous id; `R` and a reset clear the store. After the spawn
  area settles and after a walk, the padded light box each mesh job reads equals
  `computeVoxelLight` over that chunk's 3 × 3 neighbourhood. Placing a torch in a
  closed room dug underground re-meshes the chunks whose light changed, with mesh
  light above 0 near it; breaking it returns them to 0; closing a shaft darkens
  the cells below. Check: `game.test.ts`, in-process jobs.
- **AC10** The mesh job receives the padded light box with the cells; a meshed
  chunk whose light version moved is re-meshed like one whose grid version moved.
  Coarse nodes (voxel-lod) carry no light. Check: `game.test.ts`.
- **AC11** Look, from the mesh job's colours: in a closed underground room the
  floor's colours are at most 5 % of the same floor's colours with the roof
  removed (sky-lit); with a torch on the floor, the floor cells within 2 blocks are
  at least 40 %; the torch's own faces equal its unlit colour. Check:
  `game.test.ts`; headless screenshots of the dark room, the torch-lit room and a
  cave mouth kept for the user.
- **AC12** Cost in the hub: the world-streaming sprint measure (longest streaming
  tick under 4 ms) still holds with light; `setBlock` of a torch, and breaking the
  roof of a 40-deep shaft, each take under 2 ms on the main thread (numbers in the
  commit body). Check: scratch Playwright script.
- **AC13** Gate green after every item: lint, `typecheck`, `typecheck:examples`,
  `test`, `docs:api`, `docs:usage`, `docs:manual`, `docs:examples` regenerated
  when their input changes; the README describes without justifying and its
  samples compile. Check: the commands.

## Design

**Rules.** Callbacks, like `visibility` (decisions: "Voxel block rules are
callbacks"): `opacity(id)` 0–15 (default `0` for id 0, else 15) and
`emission(id)` 0–15 (default 0), plus `sky?: number`, the world y from which every
cell is open sky (omitted: no sky light); it must sit at or above every block,
since cells from `sky` up are never stored. One opacity per id reproduces
Minecraft Java: opacity 1 costs block light nothing extra (`max(1, 1)`) and only
breaks the undimmed downward sky. `VOXEL_LIGHT_MAX` is 15.

```ts
interface VoxelLightOptions { sky?: number; opacity?: (id: number) => number; emission?: (id: number) => number }
function computeVoxelLight(source: VoxelSource, region: VoxelRegion, options?: VoxelLightOptions, out?: Uint8Array): Uint8Array;
class VoxelLight {
  constructor(grid: VoxelGrid, options?: VoxelLightOptions);
  get / sky / block(x, y, z); readRegion(min, size, out?);          // a VoxelSource
  addChunk(cx, cy, cz, own?: ArrayLike<number>); removeChunk(cx, cy, cz): boolean;
  updateCell(x, y, z, previousId?); updateRegion(min, size); isLit / getChunk(cx, cy, cz); clear();
}
interface VoxelLightChunk { cx; cy; cz; data: Uint8Array; version }  // data in the grid's chunk layout
```

**Storage.** A separate store beside the grid, one `Uint8Array` per lit chunk in
the grid's chunk layout, its own version counter. Lit is its own set, not
`grid.hasChunk` (an all-air chunk has no grid chunk). Two nibbles per cell like
Minecraft's arrays and Luanti's banks: a game scales sky light at draw time (day
and night) without relighting.

**Unlit chunks pass no light.** The store always equals a flood fill over the lit
chunks alone, so every operation is exact and testable against one reference.
`addChunk` reads the grid, so the cells are written first; it only adds light
(seed the chunk's own light, then the lit cells on both sides of each lit
border), which is exact because adding cells never lowers the flood fill.
`removeChunk` needs no cells and may come before or after `deleteChunk`. Light
travels at most 14 cells, so with chunks at least 16 cells wide the light a mesh
reads (its chunk plus a one-cell border) is final once its 8 neighbours are lit;
with stacked chunks the undimmed sky also needs every chunk above, up to `sky`.
Minecraft's mesh streamer already waits for the 3 × 3 data. Unloading a chunk
darkens its neighbours' border cells; that light comes back when it reloads.

**Updates.** Per channel, skipped when `previousId` shows the channel cannot
change (sky: same opacity; block: same opacity and emission). Removal starts at
the edited cells with their old values, which become 0; a lit neighbour lower
than the value being removed (for sky, also a 15 directly below a removed 15) is
zeroed and queued for removal, any other lit neighbour joins the refill queue.
Every zeroed or edited cell is then reset to its own seeds (`emission`, and sky 15
when the cell above is open sky (`y + 1 ≥ sky`) and its opacity is 0, or `15 − max(1, opacity)`)
and joins the refill when above 0, along with every lit non-zeroed neighbour of
an edited cell. The refill spreads by the rules. Edits inside unlit chunks are
ignored. A pass collects changed cells per chunk and versions each chunk once,
with the neighbour rule of `VoxelGrid.set`.

**Meshing.** `readPadded` reads the padded light box beside the ids; the greedy
mask key packs occlusion and both channels' four vertex values, so shading never
smears across a merged quad. Opaque in the average is the mesher's `visibility`,
so a torch or leaves cell is never averaged into its neighbours' vertices; its
neighbours hold its light minus one. Known cost: faces under a light gradient
(around a torch, at a shadow's edge) stay single quads.

**Block LOD** (landed with voxel-lod). The mesher keeps the source's
visibility for light beside the one `emptySides` overrides (AC7). Coarse nodes
are meshed without light and drawn as sky 15, block 0: far terrain is mostly
open ground, and the store covers only data chunks.

**Minecraft.**

```mermaid
flowchart LR
  G[generate job, worker<br/>cells + own light] --> D[data onLoad]
  D --> L[(VoxelLight)]
  E[setBlock] --> L
  U[data onUnload] --> L
  L -- padded light + version --> M[mesh job, worker<br/>quads, light baked into colours]
  M --> R[renderer applies arrays]
```

- **Rules** live in `blocks.ts` (`BLOCK_OPACITY`, `BLOCK_EMISSION`) so the
  workers and the game share them; `sky` is `HEIGHT`.
- **Torch.** Id 8, colour warm yellow, solid, opaque to sight, opacity 0,
  emission 14; input action `slot6` on `Digit6`. A full glowing cube: the mesher
  draws only cubes.
- **Bake**, in the mesh job: per vertex `l = max(sky, block) / 15`, brightness
  `0.03 + 0.97 · l / (4 − 3l)` (a curve close to Minecraft's: half light reads as
  a fifth) multiplies the face shade and jitter; quads of emitting ids skip it.
  At 2 blocks from a torch (light 12) a floor reads about 48 %.
- **Versions.** The mesh job carries grid and light versions; the version scan
  reloads on either.
- **Main-thread fallback** if AC12 fails: data applies queue `addChunk` and
  `removeChunk` under a per-tick light budget, and mesh `ready` also requires the
  9 chunks lit.

## Checklist

- [x] **Item 1 — light rules and flood fill.** `src/modules/voxel/light.ts`
  (`VoxelLightOptions`, `VOXEL_LIGHT_MAX`, `computeVoxelLight`), a brute-force
  reference in the test file, index export, README "Light" section with a
  runnable sample (AC1).
  - Visible after: nothing: engine API only.
  - Needs you: nothing.
- [x] **Item 2 — the light store.** `VoxelLight` in `light.ts`: chunks, lit set,
  add and remove with border merges, removal and refill, `previousId` skips,
  versions, reads; the seeded random sequence test; README (AC2–AC4).
  - Visible after: nothing: engine API only.
  - Needs you: nothing.
  - Decided during the run: `VoxelLight` asks each rule once per distinct id for
    its whole life (a cache in the store), and `computeVoxelLight` calls from
    `addChunk` go through that same cache. Why: the callbacks run per cell in the
    edit passes and the plan's AC1 already asks once per id. Alternative: ask
    again on every pass, which lets rules change over time but costs a call per
    cell. Change it by dropping the `levelRule` wrapping in the constructor.
  - Decided during the run: `addChunk` on an already lit chunk relights it with
    `updateRegion` over its box and does not read `own` beyond checking its
    length. Why: the plan says it relights, and the update pass is already exact.
    Alternative: drop the chunk and add it again, which versions its neighbours
    even when nothing changed.
- [x] **Item 3 — meshes carry light.** `mesher.ts` `light` and `smoothLight`,
  `VoxelQuads.light`, `geometry.ts` `light` and the diagonal rule, README; AC7 if
  voxel-lod has landed (AC5–AC7).
  - Visible after: nothing: engine API only.
  - Needs you: nothing.
  - Decided during the run: the smooth light average skips the front cell when it
    is opaque (only possible with `emptySides`) and gives 0 when every cell is
    skipped. Why: an open side must not darken its vertices (AC7). Alternative:
    always count the front cell. Change it in `Scan.vertexLight` in `mesher.ts`.
- [x] **Item 4 — minecraft light data.** Rules and Torch in `blocks.ts`, `slot6`
  in `main.ts` and the input system, a `VoxelLight` in the world, own light in the
  generate job, data load and unload, `setBlock`, reset, padded light in the mesh
  job, version scan, coarse nodes unlit if voxel-lod has landed; `game.test.ts`
  (AC8–AC10).
  - Visible after: key 6 places a torch block; the lighting does not show yet.
  - Needs you: nothing.
  - Decided during the run: the generate job answers `{ cells, light? }` (`ChunkData`
    in `terrain-jobs.ts`) and the data streamer carries that value; a saved
    session copy has no `light`, so the main thread computes it in `addChunk`.
    Why: AC9 asks for the own light computed in the job, and a copy lit on the main
    thread is the other case. Alternative: a separate light job. Change it in
    `data-streamer.ts` `load` and `onLoad`.
  - Decided during the run: `meshChunk` passes the padded light to the mesher, so
    its quads already carry light and the seam diagonal already follows it, while
    the colours stay unlit until Item 5. Why: the job must read the light for the
    bake anyway. Alternative: ignore it until Item 5 (an unused parameter). Change
    it in `meshChunk` in `terrain-jobs.ts`.
  - Decided during the run: `resetGame` clears the light store before the data
    streamer unloads its chunks, so those unloads find it empty. Why: avoids a
    removal pass per chunk on a reset that clears everything. Alternative: clear it
    after. Change it in `game.ts` `resetGame`.
- [x] **Item 5 — the look.** Bake in the mesh job, `game.test.ts` colour checks,
  headless screenshots (AC11).
  - Visible after: caves are dark, trees cast faint shade, torches light the area
    around them.
  - Needs you: nothing.
  - Decided during the run: AC11's "floor cells within 2 blocks" of the torch is
    read as cells at most 2 steps away along the axes (Manhattan, 12 cells), not
    the 5 × 5 square. Why: the square's corners are 4 steps away, at light 10,
    where the plan's own curve gives about 30 %, so the 40 % bound holds only for
    the nearer cells; "at 2 blocks, light 12" says the same. Alternative: lower
    the bound to 25 % for the square. Change it in the `near` loop of the closed-room
    test in `game.test.ts`.
- [ ] **Item 6 — cost.** AC12 measurements; the main-thread fallback if they fail.
  Since Item 4 the mesh job passes light to the mesher, so greedy merging splits
  faces under a light gradient and chunks get more quads before Item 5 bakes any
  colour: record the mesh job's quad count and time before (light omitted) and
  after, so the cost of the split is not read as the cost of the bake.
  - Visible after: nothing new, unless the fallback is needed: then light can
    settle a few frames after a chunk appears at the edge of the loaded area.
  - Needs you: play test in the hub: walk into a cave, place torches, break and
    rebuild a cave roof, carry torches across chunk borders (at the end).
- [ ] **Item 7 — finish.** Decisions (light in a store beside the grid; unlit
  chunks pass no light; one opacity per id), delete the backlog entry and this
  plan.
  - Visible after: nothing: docs only.
  - Needs you: "finish" after the play test (stops the run).
