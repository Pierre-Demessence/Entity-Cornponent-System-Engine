# `modules/voxel`

Delivers the Ready backlog entry `modules/voxel` (3D siblings), and migrates
`examples/minecraft` onto it in the same branch.

Canon: Zylann's `godot_voxel` (`VoxelBuffer`, `VoxelTool.raycast` → position /
previous position / normal / distance, `VoxelMesherBlocky` baked occlusion),
noa-engine (`fast-voxel-raycast` `traceRay(getVoxel, …)`, `voxel-aabb-sweep`
with per-axis `resting`, mesher AO), Bevy's `block-mesh` (`visible_block_faces`,
`greedy_quads`, `Empty / Translucent / Opaque`), Amanatides & Woo 1987 for the
walk, 0fps "Ambient occlusion for Minecraft-like worlds" for AO and its flip.

Status: items 1-5 done and committed on branch `voxel`; item 6 (finish) waits for
the user's play test of minecraft in the hub (item 5, `Needs you`) and "finish".
AC8 screenshots: the same pose before and after the migration is byte-identical.

## Goal

A game stores a block world in chunks, picks the block under a ray, moves a box
through solid blocks and turns chunks into renderer-neutral meshes with one
module. Minecraft looks and plays exactly as before on it, with its hand-rolled
grid, collision, picking and mesher deleted.

## Acceptance criteria

- **AC1** `VoxelGrid.get` returns `0` for any unwritten cell, out-of-range chunk
  keys included; `set` of `0` into a missing chunk creates nothing; a non-zero
  `set` creates the chunk; `set` beyond ±65,536 chunks per axis throws. WHEN a
  write changes a cell, its chunk and every existing chunk whose box grown by
  one cell contains it (face, edge and corner neighbours) get a new version;
  WHEN the value is unchanged nothing bumps; `deleteChunk` bumps its existing
  neighbours. Versions come from one grid-wide counter, so a recreated chunk
  never repeats an old version. Check: unit tests.
- **AC2** `fill`, `readRegion` and `writeRegion` (all `min` + `size`) match
  cell-by-cell `get`/`set` across chunk borders and negative coordinates and
  bump as AC1. Check: tests.
- **AC3** `raycastVoxels` returns the same cell and world-unit distance as a
  brute-force `rayVsAabb3` over every cell with `dir` normalised, on 500 seeded
  grids and rays starting outside solid cells; `previous` is the cell before
  it, `normal` the struck face. A ray starting inside a solid cell hits it at
  distance 0 with a zero normal and `previous === cell`. A zero or non-finite
  `dir`, or a miss, returns `null`; a non-finite `maxDistance` throws. Check:
  tests, brute force as oracle.
- **AC4** `sweepVoxelBox` stops at the brute-force `aabb3VsAabb3Swept` fraction
  (±1e-6) on 500 seeded cases starting clear of solid cells; a box touching a
  face slides along it unblocked; a box penetrating by more than the tolerance
  ignores the cells it overlaps. `moveVoxelBox` zeroes each blocked axis and
  continues, `resting` holds its sign. 1000 gravity steps onto a floor never
  penetrate and report `resting.y === -1` every step. Non-finite motion moves
  nothing. Check: tests.
- **AC5** `meshVisibleFaces` draws exactly the faces the Design rule gives: one
  cube 6 quads, two touching cubes 10, translucent–same translucent 0 between,
  translucent–opaque only the opaque side, empty–translucent only the
  translucent side. `meshGreedyQuads` covers the same faces (equal area) with
  fewer quads (a 16×16 slab: 6), never merging across id or AO. Check: tests.
- **AC6** `voxelQuadsToMesh` winds counter-clockwise from outside (triangle
  cross product along the face normal), normals match faces, uvs run 0…w and
  0…h, AO values follow the corner order, and the diagonal flips when
  `ao[0] + ao[2] < ao[1] + ao[3]`. Check: tests.
- **AC7** Minecraft seed 1337 fills every cell of the 96×48×96 map exactly as
  before (a hash recorded before the change). Check: `worldgen.test.ts`.
- **AC8** Minecraft plays as before: falls onto terrain and stays above it,
  walks, jumps, breaks and places, a block placed on a chunk border or corner
  remeshes every chunk it touches, R makes a new world, placing while the ray
  starts inside a block does nothing. Check: updated `game.test.ts`; headless
  screenshots before and after from the same pose, identical by pixel diff
  (report the diff).
- **AC9** Terrain generation and meshing all 36 chunks each take at most 1.5×
  their pre-migration time (median of 5, a scratch script; numbers in the
  commit body). A miss blocks item 5 with the numbers.
- **AC10** The module imports only core, `modules/math` (`Vec3`) and
  `modules/collision-3d` (`Aabb3`), documented in its README; `git grep` finds
  no `VoxelGrid` class, `sweepBox`, `raycastVoxels`, `cellBox`, `meshChunk`,
  `.place`, `grid.sx` or `ChunkDef` `version` left in `examples/minecraft`.
  Check: `scripts/architecture.test.ts`; `git grep`.
- **AC11** Gate green after every item: lint, `typecheck`, `typecheck:examples`,
  `test`, `docs:api` and `docs:usage` regenerated, README samples compiled.

## Design

- **Module.** `src/modules/voxel/`: `voxel-grid.ts`, `traversal.ts`, `sweep.ts`,
  `mesher.ts`, `geometry.ts`, `index.ts`, `README.md`, tests beside each. Plain
  data and functions, no world in signatures. "World, saves and services" in
  `MODULE_CATEGORIES`. README and JSDoc describe use only: no canon, consumer
  counts or status (AGENTS.md); its three.js recipe imports nothing, as
  `camera-3d/README.md` does.
- **Storage.** `new VoxelGrid({ chunkSize?: Vec3 = 16³, idType?: 'uint8' |
  'uint16' | 'uint32' = 'uint16' })`, any positive integer per axis. Chunks in a
  `Map` keyed by packed chunk coordinates; `get`/`set` cache the last chunk.
  Surface: `get`, `set`, `fill`, `readRegion`, `writeRegion`, `chunkCoordOf`,
  `chunkOrigin`, `getChunk`, `hasChunk`, `ensureChunk`, `deleteChunk`,
  `touchChunk`, `chunks()`, `clear()`. `VoxelChunk { cx, cy, cz, data,
  version }`; writing `data` directly does not bump (call `touchChunk`).
- **Block rules are callbacks.** Solidity is `isSolid(x, y, z) => boolean`, so
  map limits stay in the game; visibility is `visibility(id) => 'empty' |
  'translucent' | 'opaque'` (default `0` empty, else opaque). No registry.
- **Walk.** `traverseVoxels(origin, dir, maxDistance, visit(x, y, z, normal,
  t))` visits crossed cells in order until `visit` returns `true`.
  `raycastVoxels(isSolid, origin, dir, maxDistance)` → `{ cell, previous,
  normal, distance, point } | null`.
- **Sweep.** `voxelCellBox(x, y, z)` → `Aabb3`. `sweepVoxelBox(isSolid, box,
  motion)` → `{ hit, t, motion, normal }`; `moveVoxelBox(isSolid, box, motion)`
  → `{ motion, resting }`, axes resolved in the order of contact. Both walk the
  leading face's cells (cost follows cells crossed) and never mutate `box`.
  Overlap below a 1e-6 tolerance counts as touching and blocks, so a body
  resting exactly on a face never falls through; contact stops on the face.
- **Meshers.** `meshVisibleFaces(source, { min, size }, options?)` and
  `meshGreedyQuads(same)` → `VoxelQuads`: typed arrays `face`, `id`, `origin`
  (region-local min corner), `size` (w×h in the face plane), `ao` (4 per quad,
  0–3, in vertex order: counter-clockwise from outside starting at `origin`),
  plus `count` and the region `min`. `source` is `{ get }`; `readRegion`, when
  present, copies the region plus a one-cell border once. A's face toward B is
  drawn when `A ≠ empty ∧ (B empty ∨ (B translucent ∧ id(B) ≠ id(A)))`. Only
  opaque cells occlude for AO. Options: `visibility`, `ambientOcclusion`
  (default off). `VoxelFace` is an `as const` object with `VOXEL_FACE_NORMALS`.
- **Geometry.** `voxelQuadsToMesh(quads, { color?(id, face, x, y, z) =>
  0xRRGGBB, aoLevels? = [1, 0.8, 0.6, 0.45] })` → `{ positions, normals, uvs,
  indices: Uint32Array, colors?, occlusion? }`; positions region-local,
  callback coordinates world cells.
- **Minecraft, logic (item 4).** `VoxelWorld.grid` is a `VoxelGrid` (16×48×16,
  `uint8`). `voxels.ts` keeps the game's rules: `inMap`, `collidesAt` (walls and
  floor solid, sky open), `pickableAt` (outside the map is air), `surfaceY`.
  `setBlock` and `interact` use `inMap`; `touchChunk`, `ChunkDef.version` and
  `version: 0` go; `resetGame` calls `grid.clear()`. `generateTerrain(grid,
  seed, size)` takes the map size (no `game.ts` import: cycle).
  Movement uses `moveVoxelBox`: `onGround` when `resting.y === -1`, each
  blocked axis zeroes its velocity. Picking uses `raycastVoxels`; `target` is
  its hit type; `interact` places at `previous` and not when the normal is zero.
  Sweep and raycast tests leave `voxels.test.ts`; the `collidesAt`, `pickableAt`
  and `surfaceY` tests stay; `worldgen.test.ts` reads through `readRegion`.
- **Minecraft, render (item 5).** `mesher.ts` goes. `render.ts` meshes with
  `meshVisibleFaces`, AO off; its `color` callback keeps `BLOCK_COLOR` × the old
  per-face shades (±X 0.8, +Y 1, −Y 0.5, ±Z 0.65) × the per-cell jitter. Each
  mesh sits at its chunk origin and remeshes when `grid.getChunk(cx, 0,
  cz)?.version` moves; a missing chunk shows nothing. `manifest.ts` adds
  `voxel`.

## Checklist

- [x] **1. Grid.** `voxel-grid.ts` with tests, `index.ts`, README storage
  section, `MODULE_CATEGORIES`, regenerated docs. Verify AC1, AC2, AC11.
  - Decided during the run: `touchChunk` versions the chunk and its existing
    neighbours (like `deleteChunk`), because a hand-written `data` change cannot
    say which border cells moved and a mesher reads one cell past its border;
    the alternative is the chunk alone. Change it in `VoxelGrid.touchChunk`.
  - Decided during the run: "±65,536 chunks" is the inclusive range
    `-65,536…65,536` per axis; `set`, `fill`, `writeRegion` and `ensureChunk`
    throw outside it even for id `0`, and a region write checks its whole box
    before writing anything; reads outside return `0`. Alternative: a silent
    no-op for zero writes. Change it in `VoxelGrid.keyOf` and its callers.
  - Decided during the run: chunk and region data are laid out x fastest, then
    y, then z (`x + sx * (y + sy * z)`); the plan left the order open. Items 3
    and 4 read through `readRegion`, so changing it later touches only
    `VoxelGrid` and its README.
  - Visible after: nothing: no example uses it yet.
  - Needs you: nothing.
- [x] **2. Walk and sweep.** `traversal.ts`, `sweep.ts`, seeded oracle tests,
  README sections. Verify AC3, AC4, AC11.
  - Decided during the run: the sweep walks the leading corner of the box with
    the Amanatides & Woo steps and tests, at each boundary the leading face
    crosses, only the cells of the new layer that the box overlaps on the other
    two axes (cost = cells crossed x the box's cross-section), instead of every
    cell of the swept box. Alternative: the swept AABB's cells, simpler but
    cubic for long diagonal motion. Change it in `findContact` in `sweep.ts`.
  - Decided during the run: the 1e-6 tolerance is applied per axis: a leading
    face already past a boundary by at most 1e-6 counts as touching it (hit at
    `t = 0`, blocked axis travels `0`); overlap of at most 1e-6 on the other axes
    is not an overlap, so a box slides. Deeper penetration of the leading
    boundary ignores that layer (only the cells the box already overlaps; its
    neighbours still block, so a box sunk in a floor cannot walk sideways through
    the floor). Alternative: depenetrate first. Change it in `findContact`.
  - Decided during the run: the blocked axis of a contact travels the exact
    distance to the face (`boundary - leading edge`, never negative toward the
    motion), not `t * motion`, so a landing leaves no rounding gap or sink.
    `sweepVoxelBox` returns that in `motion` for the struck axis.
  - Decided during the run: `resting` holds the sign of the blocked motion
    (`y: -1` standing on a floor, `y: 1` under a ceiling, `x: 1` pushing into a
    `+x` wall); a contact reached exactly at the end of the motion (`t = 1`)
    counts as blocked. Alternative: only contacts before the end.
  - Decided during the run: `sweepVoxelBox` for a non-finite box or motion returns
    `{ hit: false, t: 0, motion: zero, normal: zero }` (nothing moves), `moveVoxelBox`
    a zero motion and `resting`; `t` is `1` for an ordinary miss. Simultaneous
    contacts report the earlier axis (x, y, z), the opposite tie-break of
    `aabb3VsAabb3Swept`; only the axis differs, never `t`.
  - Decided during the run: faces that reach a cell boundary at the same moment
    (within 1e-9 of the motion) are tested together, first each against the cells
    it truly overlaps, then, as `crossRange` with `entering`, each against the cell
    the other tied faces are about to enter. So a box arriving diagonally at the
    exact corner of a cell is stopped by it (the brute force agrees), a box that
    only grazes an edge for an instant passes (`aabb3VsAabb3Swept` would count a
    hit: nothing is penetrated), and a box standing on a floor and walking is
    stopped by the floor, not by the floor's far edge (found in review of item 4:
    walking into a just-removed wall stopped dead). A contact reached exactly at
    the end of the motion counts. A moving cross axis whose face is not at a
    boundary now takes the cell its leading face is in, to the exact edge, so a
    corner met by faces arriving a hair apart (1e-9 to 1e-6) is still stopped
    (second review round; checked on 280,000 perturbed random cases with no
    penetration). Alternative: stop on grazes too. Change it in `findContact` /
    `crossRange`.
  - Decided during the run: a sweep looks at no more than 4,096 cell boundaries
    (all axes together, `MAX_CROSSINGS`); the rest of a longer motion is free, so
    `1e300` returns at once and finite. Alternative: clamp the motion, or throw.
    Documented in the JSDoc and README (split very long moves).
  - Decided during the run: `traverseVoxels` returns nothing for a zero or
    non-finite `dir`, a non-finite `origin` or a negative `maxDistance` and throws
    `RangeError` for a non-finite `maxDistance` (so `raycastVoxels` does both);
    `previous` is the very same object as `cell` for a start inside the block (the
    plan's `previous === cell`); the visitor gets shared frozen normals while the
    `raycastVoxels` result gets copies. The visitor type is
    `(…) => boolean | undefined`.
  - Visible after: nothing: no example uses it yet.
  - Needs you: nothing.
- [x] **3. Meshers.** `mesher.ts`, `geometry.ts`, tests, README sections with
  the three.js recipe. Verify AC5, AC6, AC10 (module side), AC11.
  - Decided during the run: `VoxelFace` is an `as const` object in a fixed order
    (`PosX` 0, `NegX` 1, `PosY` 2, `NegY` 3, `PosZ` 4, `NegZ` 5) with
    `VOXEL_FACE_NORMALS` in that order. A face along axis `a` has in-plane axes
    `u = (a + 1) % 3`, `v = (a + 2) % 3` (`u × v = +a`); a quad's `origin` is its
    region-local corner nearest the region's minimum corner, the plane coordinate
    being the cell plus one for a positive face and the cell for a negative one;
    `size` is `w` along `u`, `h` along `v`. Vertices run counter-clockwise from
    outside from `origin`: `origin, +u, +u+v, +v` for a positive face,
    `origin, +v, +u+v, +u` for a negative one. Alternative: another axis or vertex
    order. Change it in `mesher.ts` (`Scan.aoOf`, the `origin` rule) and `geometry.ts`
    (`CORNERS`), and the README "The quads" section.
  - Decided during the run: ambient occlusion is a count `0…3` per vertex (both
    side cells opaque gives 3, else sides plus corner), sampled on the outside
    layer of the face; only opaque cells occlude. `aoLevels` (default
    `[1, 0.8, 0.6, 0.45]`) maps it to a brightness multiplier. `VoxelQuads` carries
    an `ambientOcclusion` flag: with it off every `ao` is 0 and the mesh gets no
    `occlusion` attribute. The quad diagonal flips to `1–3` when
    `ao[0] + ao[2] < ao[1] + ao[3]`. Alternative: always emit `occlusion`.
  - Decided during the run: `meshGreedyQuads` merges only cells of the same face,
    id and a flat occlusion tuple (the four values of a cell equal each other and
    the neighbour's); cells with uneven values stay single-cell quads, and with
    ambient occlusion off everything merges freely. Alternative: merge by exact
    four-value equality (more merges, same shading). Change it in `Scan.greedy`.
  - Decided during the run: both meshers read the region plus a one-cell border once
    (`source.readRegion` when present, else `get` per cell) into a padded id array
    and resolve `visibility` once per distinct id (a table for ids below 65,536, a
    `Map` above), never per cell; quads live in growable typed arrays trimmed to
    `count`. `color(id, face, x, y, z)` gets the world cell of the quad's first
    cell and is called once per quad; `colors` are `byte / 255`. `size` must be
    non-negative integers and `visibility` must answer the three words, else a
    `RangeError`; a fractional `min` is floored. Measured against the old
    per-cell mesher on a 96×48×96 heightmap terrain (about 19% solid), 36 chunks:
    new/old time ratio 1.07–1.18 (AC9 bound 1.5).
  - Decided during the run: `VoxelGeometryOptions.brightness(id, face, x, y, z)`
    multiplies a quad's colour channels in floating point (byte / 255 times the
    multiplier, no rounding or clamping), so per-face shades and per-cell jitter
    keep the exactness of the old float colours that a packed `0xRRGGBB` would
    lose. It applies only when `color` is given (without `color` there are no
    colours and `brightness` is not called) and never touches `occlusion`.
    Alternative: grey colours from `brightness` alone. Change it in
    `voxelQuadsToMesh`.
  - Visible after: nothing: no example uses it yet.
  - Needs you: nothing.
- [x] **4. Minecraft logic.** First, on the current code, record the terrain
  hash, the AC9 timings and the AC8 screenshot. Then migrate as in Design.
  Verify AC7, AC8 (tests), AC9 (generation), AC11.
  - Baseline (recorded before the change): seed 1337 on the 96×48×96 map hashes
    to FNV-1a `4c9cab91` (offset `0x811C9DC5`, prime `0x01000193`, cells in x, z,
    y order); terrain generation median of 5 is 171 ms (AC9 bound 256 ms); the old
    per-cell mesher takes a median of 44 ms for all 36 chunks (item 5's baseline,
    bound 66 ms). After this item: same hash, generation 177 ms (ratio 1.04); the
    old mesher on the new grid, kept only until item 5, takes 59 ms.
  - Decided during the run: the map layout constants `CHUNK`, `CHUNKS`, `HEIGHT`
    and `WORLD_SIZE` move from `game.ts` to `voxels.ts`, and their importers
    (`main.ts`, `mesher.ts`, the tests) follow. `inMap`, `collidesAt` and
    `surfaceY` need them, and `worldgen.ts` needs `surfaceY`, so leaving them in
    `game.ts` makes `game` → `worldgen` → `voxels` → `game` a cycle. Alternative:
    a local column scan in `worldgen.ts`, or a new `layout.ts`. Change it by
    moving the four lines.
  - Decided during the run: `generateTerrain(grid, seed, size)` takes `size` as a
    `Vec3` (`{ x: WORLD_SIZE, y: HEIGHT, z: WORLD_SIZE }`), since the generator
    also loops over height and the tests use a 48-cell map; it never writes
    outside it. `surfaceY` scans from `HEIGHT`, not from `size.y`. Alternative: a
    single number for a square map. Change it in `worldgen.ts`.
  - Decided during the run: until item 5 deletes `mesher.ts`, `meshChunk` keeps
    its own logic and reads the map height from `HEIGHT` instead of `grid.sy`, and
    `render.ts` remeshes when `grid.getChunk(cx, 0, cz)?.version ?? 0` differs from
    the version last meshed. Alternative: start item 5's renderer here. Item 5
    replaces both.
  - Decided during the run: `interact` ignores a target whose normal is zero (the
    ray starts inside a block): it neither breaks nor places. The old picking
    skipped the eye's own cell and chose the next one; this case is practically
    unreachable, since the player's box keeps the eye out of solid cells. A placement
    cell outside the map is refused as before. `movementSystem` zeroes the
    velocity of a blocked axis, a ceiling included, as the old per-axis sweeps did.
  - Decided during the run: the `ChunkDef` component keeps `cx`, `cz` and
    `visible` and nothing else; the chunk entities' `version` is gone and the
    renderer reads the grid's.
  - Visible after: nothing: play is unchanged.
  - Needs you: nothing.
- [x] **5. Minecraft render.** As in Design. Verify AC8 (screenshots), AC9
  (meshing), AC10, AC11.
  - Decided during the run: the face shades live in `render.ts` as a table keyed by
    `VoxelFace` (not a bare array in face order), so a change of the module's face
    numbering cannot silently reshade the faces. Alternative: an array indexed by
    face. Change it in `FACE_SHADE`.
  - Decided during the run: the triangulation diagonal of some faces (-X and +Y at
    least) differs from the old mesher's, since the module starts each quad at its
    minimum corner. Every quad is planar and one flat colour (AO off), so the pixels
    do not change; the quads, their vertex winding and their float colours are
    identical to the old mesher's (checked on all 37,304 quads of seed 1337 with a
    scratch script). Alternative: none without a module option for the start corner.
  - Measured (AC9): meshing all 36 chunks of seed 1337 as `render.ts` does, median
    of 5, three runs: 13.8, 10.3 and 10.4 ms against the pre-migration 44 ms (bound
    66 ms).
  - Visible after: nothing: minecraft looks the same.
  - Needs you: play a minute in the hub — walk, jump, break and place across a
    chunk border (at the end).
- [ ] **6. Finish.** Decision "block rules are callbacks, no registry" to
  `docs/decisions.md`; delete the backlog entry and this plan.
  - Visible after: nothing: docs only.
  - Needs you: nothing.
