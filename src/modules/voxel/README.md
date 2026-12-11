# `@pierre/ecs/modules/voxel`

A block world: a sparse 3D grid of integer cell ids kept in chunks, with a
version on every chunk so a renderer knows which ones to rebuild, plus the
queries a game asks of it: which block a ray points at, how far a box can move
before it hits one, the faces of a region as quads and as renderer-ready
arrays, a region shrunk to coarser cells for far views, and the sky and block
light of a region, kept up to date for the chunks of a grid. It holds plain data
and functions and works without a world or any entities; a game decides what
each id means, which ids are solid and how each looks.

## Storage

```ts
import { VoxelGrid } from '@pierre/ecs/modules/voxel';

const grid = new VoxelGrid({ chunkSize: { x: 16, y: 48, z: 16 }, idType: 'uint8' });

grid.set(3, 10, -2, 5);
grid.get(3, 10, -2);   // 5
grid.get(0, 0, 0);     // 0: an unwritten cell is empty

grid.fill({ x: -8, y: 0, z: -8 }, { x: 16, y: 4, z: 16 }, 1);   // a slab, across four chunks
const box = grid.readRegion({ x: -2, y: 0, z: -2 }, { x: 4, y: 4, z: 4 });
grid.writeRegion({ x: 0, y: 8, z: 0 }, { x: 4, y: 4, z: 4 }, box);
```

Id `0` is the empty cell. Coordinates are integers, negative ones included.
Chunks are created when something non-zero is written (or by `ensureChunk`), so
an empty world costs nothing and writing `0` into a missing chunk creates
nothing.

```ts
interface VoxelGridOptions {
  chunkSize?: Vec3;                           // cells per chunk, default 16 × 16 × 16
  idType?: 'uint8' | 'uint16' | 'uint32';     // default 'uint16'
}

class VoxelGrid {
  constructor(options?: VoxelGridOptions);
  readonly chunkSize: Readonly<Vec3>;
  readonly idType: VoxelIdType;
  readonly maxId: number;                     // 255, 65,535 or 4,294,967,295
  readonly chunkCount: number;

  get(x: number, y: number, z: number): number;
  set(x: number, y: number, z: number, id: number): void;
  fill(min: Vec3, size: Vec3, id: number): void;
  readRegion(min: Vec3, size: Vec3, out?: VoxelData): VoxelData;
  writeRegion(min: Vec3, size: Vec3, data: ArrayLike<number>): void;

  chunkCoordOf(x: number, y: number, z: number): Vec3;
  chunkOrigin(cx: number, cy: number, cz: number): Vec3;
  getChunk(cx: number, cy: number, cz: number): VoxelChunk | undefined;
  hasChunk(cx: number, cy: number, cz: number): boolean;
  ensureChunk(cx: number, cy: number, cz: number): VoxelChunk;
  deleteChunk(cx: number, cy: number, cz: number): boolean;
  touchChunk(cx: number, cy: number, cz: number): boolean;
  chunks(): IterableIterator<VoxelChunk>;
  clear(): void;
}

interface VoxelChunk {
  readonly cx: number; readonly cy: number; readonly cz: number;   // chunk coordinates
  readonly data: VoxelData;                                        // the cell ids
  readonly version: number;
}
```

A region is a box given by its minimum corner `min` and its `size` in cells,
covering `min` up to but not including `min + size`. `readRegion` and
`writeRegion` use the same layout as a chunk's `data`: x varies fastest, then
y, then z, so the cell at offset `(x, y, z)` in a box of size `(w, h, d)` is
`array[x + w * (y + h * z)]`. Pass `out` to `readRegion` to reuse an array (use the
grid's id type, so no value is truncated); cells in missing chunks read as `0`.
`writeRegion` throws for a value that is not an integer from `0` to `maxId`, as
`set` does, before writing anything.

A fractional coordinate addresses the cell that contains it. `get` of any cell
no chunk covers returns `0`; `id` must be an integer from `0` to `maxId`, or
`set` and `fill` throw a `RangeError`.

### Chunk coordinates

Cell `(x, y, z)` lives in chunk `floor(x / sx)`, `floor(y / sy)`,
`floor(z / sz)` for a chunk size `(sx, sy, sz)`, and at local offset
`(x - cx * sx, …)` inside it, so negative cells land in negative chunks.
`chunkCoordOf` and `chunkOrigin` convert between the two. Chunk coordinates
run from `-VOXEL_MAX_CHUNK_COORD` to `VOXEL_MAX_CHUNK_COORD` (65,536) on each axis; reads beyond that return `0`, and
writes there throw. A region write checks its whole box first and writes
nothing when part of it is out of range.

A chunk's `data` is one typed array of `sx * sy * sz` ids, x fastest, then y,
then z: the cell at local `(lx, ly, lz)` is `data[lx + sx * (ly + sy * lz)]`.
Read it directly for a hot loop. Writing it directly is allowed, but the grid
cannot see it: call `touchChunk` afterwards.

### Versions

Every chunk's `version` is a number from one counter shared by the whole grid.
A version means "something changed since you last looked", and a larger one is
later. A recreated chunk never repeats an old version, not even after `clear`.

A write that changes a cell gives new versions to its chunk and to every
existing chunk that the cell touches, which means every chunk whose box, grown
by one cell on every side, contains it: the face, edge and corner neighbours.
A mesher that looks one cell past its chunk's border therefore only has to
compare one number. Writing the value a cell already holds changes nothing, and
neighbours that do not exist are not created. `fill` and `writeRegion` version
each chunk once, whatever the number of cells they change.

- `deleteChunk` removes a chunk and gives new versions to all existing chunks
  around it, since their border cells now see empty space. It returns whether
  the chunk existed.
- `touchChunk` gives the chunk and its existing neighbours new versions, for
  after writing `data` by hand.
- `ensureChunk` returns the chunk, creating it empty when missing. It changes
  no existing chunk's version.
- `clear` removes every chunk.

```ts
import { VoxelGrid } from '@pierre/ecs/modules/voxel';

const grid = new VoxelGrid({ chunkSize: { x: 16, y: 16, z: 16 } });
grid.set(15, 0, 0, 1);                      // the last cell of chunk (0, 0, 0)
grid.set(16, 0, 0, 1);                      // the first cell of chunk (1, 0, 0)

const seen = new Map<string, number>();
const dirty: string[] = [];
for (const chunk of grid.chunks()) {
  const key = `${chunk.cx},${chunk.cy},${chunk.cz}`;
  if (seen.get(key) !== chunk.version)
    dirty.push(key);                        // rebuild this chunk's mesh
  seen.set(key, chunk.version);
}
```

## Rays

```ts
import { raycastVoxels, VoxelGrid } from '@pierre/ecs/modules/voxel';

const grid = new VoxelGrid({ idType: 'uint8' });
grid.fill({ x: -8, y: 0, z: -8 }, { x: 16, y: 4, z: 16 }, 1);   // ground

// Which block is the player looking at? The eye is at (0.5, 6, 0.5), looking down and forward.
const hit = raycastVoxels(
  (x, y, z) => grid.get(x, y, z) !== 0,
  { x: 0.5, y: 6, z: 0.5 },
  { x: 0, y: -1, z: 1 },   // need not be unit length
  6,                       // reach, in world units
);
if (hit !== null) {
  grid.set(hit.cell.x, hit.cell.y, hit.cell.z, 0);                // break it
  grid.set(hit.previous.x, hit.previous.y, hit.previous.z, 2);    // or place against the face
}
```

Solidity is a callback, `isSolid(x, y, z) => boolean`, so the limits of the map,
a block's rules and "everything below sea level" stay in the game; the grid is
only one way to answer it. The ray's `dir` need not be unit length: distances
are measured in the units of `origin`, along its normalised direction.

```ts
interface VoxelRayHit {
  readonly cell: Vec3;       // the solid cell that was struck
  readonly previous: Vec3;   // the cell crossed just before it: where a block placed against the face goes
  readonly normal: Vec3;     // unit vector of the struck face, pointing back toward the origin
  readonly distance: number; // from origin to the face, in world units
  readonly point: Vec3;      // origin + distance * normalised dir
}

function raycastVoxels(
  isSolid: (x: number, y: number, z: number) => boolean,
  origin: Vec3,
  dir: Vec3,
  maxDistance: number,
): VoxelRayHit | null;
```

- A ray that starts inside a solid cell hits it at distance `0`, with a zero
  `normal`; `previous` is then the same object as `cell`, so a game can tell
  "inside" from "placed against a face" by the normal and refuse to place there.
- A miss, a negative `maxDistance`, a zero or non-finite `dir` and a non-finite
  `origin` return `null`. A `maxDistance` that is `NaN` or infinite throws a
  `RangeError`.
- A ray that only grazes the edge or corner of a block may or may not count it.
- `voxelCellBox(x, y, z)` returns a cell as an `Aabb3`, for handing a cell to
  `rayVsAabb3` or another box test of `modules/collision-3d`.

### Walking the cells

`raycastVoxels` is `traverseVoxels` with a solidity test. Use the walk directly
to collect the cells along a line (a laser, a line of sight, the cells a beam
crosses) or to stop on a condition of your own.

```ts
import { traverseVoxels } from '@pierre/ecs/modules/voxel';

const crossed: string[] = [];
traverseVoxels({ x: 0.5, y: 0.5, z: 0.5 }, { x: 1, y: 0.5, z: 0 }, 6, (x, y, z, normal, t) => {
  crossed.push(`${x},${y},${z} at ${t.toFixed(2)}`);
  return crossed.length >= 4;                 // true stops the walk
});
```

```ts
type VoxelVisitor = (x: number, y: number, z: number, normal: Vec3, t: number) => boolean | undefined;

function traverseVoxels(origin: Vec3, dir: Vec3, maxDistance: number, visit: VoxelVisitor): void;
```

The cell that contains `origin` comes first, with a zero `normal` and `t = 0`.
Each later cell comes with the face it was entered through (`normal` points back
toward the ray) and the world distance `t` at which that face is crossed; a face
reached at exactly `maxDistance` counts. The normals are shared frozen objects,
so copy one to keep it. Cost follows the number of cells crossed.

## Moving a box

```ts
import { moveVoxelBox, VoxelGrid } from '@pierre/ecs/modules/voxel';

const grid = new VoxelGrid({ idType: 'uint8' });
grid.fill({ x: -8, y: 0, z: -8 }, { x: 16, y: 1, z: 16 }, 1);   // a floor, top face at y = 1
const isSolid = (x: number, y: number, z: number): boolean => grid.get(x, y, z) !== 0;

const half = { x: 0.3, y: 0.9, z: 0.3 };
const player = { x: 0.5, y: 4, z: 0.5, vx: 2, vy: 0, vz: 0 };
const dt = 1 / 60;

function step(): boolean {
  player.vy -= 30 * dt;                                       // gravity
  const { motion, resting } = moveVoxelBox(
    isSolid,
    { center: { x: player.x, y: player.y, z: player.z }, half },
    { x: player.vx * dt, y: player.vy * dt, z: player.vz * dt },
  );
  player.x += motion.x;
  player.y += motion.y;
  player.z += motion.z;
  if (resting.x !== 0) player.vx = 0;                         // a wall stops the walk
  if (resting.y !== 0) player.vy = 0;                         // floor or ceiling
  if (resting.z !== 0) player.vz = 0;
  return resting.y === -1;                                    // standing: may jump
}
```

A box is a centre and half extents, an `Aabb3` of `modules/collision-3d`. The
functions never change the box you pass: add the returned `motion` to its centre.

```ts
interface VoxelMoveResult {
  readonly motion: Vec3;    // the displacement to add to the centre
  readonly resting: Vec3;   // per axis: -1 or 1 when motion that way was blocked, else 0
}

interface VoxelSweepResult {
  readonly hit: boolean;    // a solid cell stops the box before the end of its motion
  readonly t: number;       // fraction of the motion made, 1 when nothing is in the way
  readonly motion: Vec3;    // the motion up to the contact
  readonly normal: Vec3;    // unit normal of the struck face, toward the box; zero without a hit
}

function moveVoxelBox(isSolid: (x: number, y: number, z: number) => boolean, box: Aabb3, motion: Vec3): VoxelMoveResult;
function sweepVoxelBox(isSolid: (x: number, y: number, z: number) => boolean, box: Aabb3, motion: Vec3): VoxelSweepResult;
function voxelCellBox(x: number, y: number, z: number): Aabb3;
```

- `moveVoxelBox` moves the box the way a character moves. Each time it meets a
  solid cell, the motion on that axis is dropped and the rest carries on from the
  contact point, so the box slides along walls and floors; axes are resolved in
  the order they touch. `resting` gives each blocked axis the direction of the
  blocked motion: `resting.y === -1` is a box that was moving down and stands on
  something, `resting.x === 1` one pushing into a wall on its `+x` side.
- `sweepVoxelBox` stops at the first contact and reports it: `hit`, the fraction
  `t` of the motion that was free, that motion, and the face's `normal`. Use it
  for a projectile or a single check; `moveVoxelBox` follows the same contact
  rules.
- Both ask `isSolid` only about the cells ahead of the box's leading faces, so
  the cost follows the cells the box crosses, not the size of the world.
- The box stops exactly on the face it meets, with no gap.
- Overlap of up to `1e-6` counts as touching. A box standing on a face, even one
  that rounding left a hair inside, is blocked from moving into it and never falls
  through; a box touching a face slides along it, since motion parallel to the
  face never meets it.
- A box that sits deeper than that inside a solid cell ignores that cell, and
  only that cell: the cells around it still block. An embedded box can therefore
  move out of the cell (up, when only the floor is below), but it cannot slide
  sideways through a floor or a wall it is sunk into, and a fall continues until
  the next cell boundary. Resolve an embedded box yourself, by pushing it out,
  before moving it.
- Half extents should be at least `0.001`: a box much thinner than the tolerance
  cannot be told apart from a face it touches.
- A motion is checked against the first 4,096 cell boundaries it crosses (all
  three axes together); the rest of a longer motion is free. Split very long moves.
- A non-finite number in the box or the motion moves nothing: `moveVoxelBox`
  returns a zero motion and `resting`, `sweepVoxelBox` `hit: false` with `t: 0`.
- A box that reaches the edge or corner of a cell head-on (two faces arriving at
  the same moment) is stopped by it; one that only grazes it, touching for an
  instant while moving past, is not. When two faces are reached at the same moment,
  a face that meets a cell it overlaps wins over a cell only diagonally ahead
  (a box standing on a floor and walking is stopped by the floor, not by the
  floor's far edge), and among equals `sweepVoxelBox` reports the earlier axis
  (x, then y, then z); `moveVoxelBox` resolves both.

## Meshing

```ts
import type { VoxelVisibility } from '@pierre/ecs/modules/voxel';

import { meshGreedyQuads, meshVisibleFaces, VoxelGrid } from '@pierre/ecs/modules/voxel';

const grid = new VoxelGrid({ idType: 'uint8' });
grid.fill({ x: 0, y: 0, z: 0 }, { x: 16, y: 1, z: 16 }, 1);   // a slab of stone
grid.set(4, 1, 4, 2);                                          // a block of glass on it

const region = { min: { x: 0, y: 0, z: 0 }, size: { x: 16, y: 4, z: 16 } };
const visibility = (id: number): VoxelVisibility => (id === 0 ? 'empty' : id === 2 ? 'translucent' : 'opaque');

const faces = meshVisibleFaces(grid, region, { visibility });                            // one quad per face
const merged = meshGreedyQuads(grid, region, { visibility, ambientOcclusion: true });   // fewer, larger quads
console.log(faces.count, merged.count);
```

A mesher turns a box of cells (a region, as in `readRegion`) into quads, the
flat faces a renderer draws. It reads the region and a one-cell border around
it once, so a cell on the region's edge is judged by its real neighbour: mesh a
chunk and the faces on its borders come out right, with no seam. Quads are made
only for cells inside the region.

Block rules are callbacks, as for rays: `visibility(id)` answers `'empty'`,
`'translucent'` or `'opaque'` for an id (default: `0` is empty, any other id is
opaque). It is asked once for each distinct id, not once per cell, so a
`switch` or a table lookup is fine. A cell's face toward a neighbour is drawn
when the cell is not empty and the neighbour is empty, or is translucent with a
different id:

| Cell | Neighbour | Face of the cell |
| --- | --- | --- |
| any non-empty | empty | drawn |
| opaque | translucent | drawn |
| translucent | translucent, other id | drawn |
| translucent | translucent, same id | hidden (no face inside a lake) |
| any non-empty | opaque | hidden |

```ts
type VoxelVisibility = 'empty' | 'opaque' | 'translucent';

interface VoxelSource {
  get: (x: number, y: number, z: number) => number;
  readRegion?: (min: Vec3, size: Vec3) => ArrayLike<number>;   // x fastest, then y, then z
}

interface VoxelRegion { min: Vec3; size: Vec3 }                // [min, min + size), integers

interface VoxelMeshOptions {
  ambientOcclusion?: boolean;                                  // default false
  emptySides?: readonly VoxelFace[];                           // sides whose border reads as empty; default none
  light?: VoxelSource;                                         // packed light bytes, `sky << 4 | block`; default none
  smoothLight?: boolean;                                       // default true
  visibility?: (id: number) => VoxelVisibility;
}

function meshVisibleFaces(source: VoxelSource, region: VoxelRegion, options?: VoxelMeshOptions): VoxelQuads;
function meshGreedyQuads(source: VoxelSource, region: VoxelRegion, options?: VoxelMeshOptions): VoxelQuads;
```

A `VoxelGrid` is a source as it stands. Any other store works with a `get`; give
it a `readRegion` too when it can copy a box faster than the mesher can ask for
cells one by one.

- `meshVisibleFaces` makes one quad of one cell for every drawn face.
- `meshGreedyQuads` draws the same faces and merges neighbouring ones of the same
  direction and id into larger rectangles: a flat 16 × 16 slab is six quads. It
  never merges across ids.
- `emptySides` reads the border beyond the listed sides as empty (see
  [Seams between levels](#seams-between-levels)).
- `light` and `smoothLight` record the light of each quad vertex (see
  [Light on quads](#light-on-quads)).
- Both throw a `RangeError` for a `size` that is not non-negative integers, an
  `emptySides` entry that is not a `VoxelFace` or a `visibility` that answers
  something else than the three words. A fractional `min` is floored.

### Ambient occlusion

With `ambientOcclusion: true` every quad vertex gets a count from `0` (open) to
`3` (fully occluded), from the opaque cells beside it on the layer the face looks
into: two opaque side cells give `3`, otherwise the count is the two sides plus
the corner cell. Empty and translucent cells do not occlude. A greedy quad only
merges cells whose four vertices all share one count, and only with neighbours
that share it too, so shading never smears across a merged quad; cells with
uneven counts stay single quads. With it off every count is `0` and cells merge
freely.

### The quads

```ts
interface VoxelQuads {
  ambientOcclusion: boolean;   // false: every `ao` is 0 and meshes get no occlusion attribute
  ao: Uint8Array;              // 4 per quad, one per vertex, 0..3
  count: number;
  face: Uint8Array;            // a VoxelFace per quad
  id: Uint32Array;             // the cell id each quad shows
  light?: Uint8Array;          // 8 per quad: sky then block per vertex, 0..240; with `light`
  min: Vec3;                   // the region's minimum corner, in world cells
  origin: Int32Array;          // 3 per quad: x, y, z, region-local
  size: Int32Array;            // 2 per quad: width along u, height along v
}
```

`VoxelFace` is a const object: `PosX` 0, `NegX` 1, `PosY` 2, `NegY` 3, `PosZ` 4,
`NegZ` 5, and `VOXEL_FACE_NORMALS[face]` is the unit normal of each. A quad lies
on the plane of one face of its cells. For a face along axis `a` (x, y, z = 0,
1, 2) its in-plane axes are `u = (a + 1) % 3` and `v = (a + 2) % 3`, so
`u × v` points along `+a`: for `PosY`, `u` is z and `v` is x. `origin` is the
quad's corner nearest the region's minimum corner, in region-local cells
(add `min` for world cells): on the face's own axis it is the plane the quad lies
on, the cell's coordinate plus one for a positive face and the cell's own
coordinate for a negative one. `size` is its extent along `u` then `v`.

The four vertices run counter-clockwise seen from outside, starting at `origin`:
for a positive face `origin`, `+u`, `+u+v`, `+v`; for a negative face `origin`,
`+v`, `+u+v`, `+u`. `ao` and `light` follow the same order. The arrays hold
exactly `count` entries per quad.

### Light on quads

```ts
import { meshGreedyQuads, VoxelGrid, VoxelLight, voxelQuadsToMesh } from '@pierre/ecs/modules/voxel';

const grid = new VoxelGrid({ chunkSize: { x: 16, y: 16, z: 16 }, idType: 'uint8' });
grid.fill({ x: 0, y: 0, z: 0 }, { x: 16, y: 1, z: 16 }, 1);          // a floor
grid.set(5, 1, 5, 2);                                                 // a torch on it
const light = new VoxelLight(grid, { emission: id => (id === 2 ? 14 : 0), sky: 16 });
light.addChunk(0, 0, 0);

const quads = meshGreedyQuads(grid, { min: { x: 0, y: 0, z: 0 }, size: { x: 16, y: 4, z: 16 } }, { light });
const mesh = voxelQuadsToMesh(quads);
console.log(quads.light?.length, mesh.light?.length);                  // 8 bytes per quad, 2 floats per vertex
```

Pass `light`, a source of packed light bytes (`sky << 4 | block`, as a
`VoxelLight` or a `computeVoxelLight` array read through `voxelArraySource`
holds them), and every quad carries `light`: per vertex a sky byte then a block
byte, in sixteenths of a level, so `0` is dark and `240` is level 15. The light
is read over the region and the same one-cell border as the ids.

- **Smooth** (default). A vertex takes the average of the light of four cells on
  the layer the face looks into: the face's front cell, its two side cells and
  the corner cell, rounded to the sixteenth, `round(16 × sum / n)`. Cells the
  `visibility` makes opaque are skipped, and so is the corner when both side
  cells are opaque, so a wall or a torch block never darkens the vertices beside
  it; the cells next to it hold its light minus one.
- **`smoothLight: false`.** All four vertices take the light of the front cell.
- **Greedy merging.** `meshGreedyQuads` merges only cells whose four vertices
  share one value per channel, with neighbours that share the same values, as it
  does for ambient occlusion. A face under a light gradient stays single cells.
- **`emptySides`.** The average skips the cells the source's own ids make opaque,
  not the open side's reading as empty, so an open side does not darken the
  vertices along it.
- Without `light`, quads have no `light`.

## Geometry

```ts
import { meshVisibleFaces, VoxelGrid, voxelQuadsToMesh } from '@pierre/ecs/modules/voxel';

const grid = new VoxelGrid({ idType: 'uint8' });
grid.set(0, 0, 0, 1);
const quads = meshVisibleFaces(grid, { min: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 } });

const mesh = voxelQuadsToMesh(quads, {
  color: id => (id === 1 ? 0x7D8086 : 0xFF00FF),                    // 0xRRGGBB
});
console.log(mesh.positions.length, mesh.indices.length);            // 72 and 36: 24 vertices, 12 triangles
```

`voxelQuadsToMesh` turns quads into the arrays a renderer uploads. Each quad
becomes four vertices and two triangles.

```ts
interface VoxelMesh {
  colors?: Float32Array;       // 3 per vertex, 0..1; with `color`
  indices: Uint32Array;        // 6 per quad
  normals: Float32Array;       // 3 per vertex
  light?: Float32Array;        // 2 per vertex: sky, block, each 0..1; with quads that carry light
  occlusion?: Float32Array;    // 1 per vertex: a brightness multiplier; with ambient occlusion
  positions: Float32Array;     // 3 per vertex, region-local cells
  uvs: Float32Array;           // 2 per vertex
}

interface VoxelGeometryOptions {
  aoLevels?: readonly number[];                                                   // default [1, 0.8, 0.6, 0.45]
  brightness?: (id: number, face: number, x: number, y: number, z: number) => number;  // multiplies the colour, once per quad
  color?: (id: number, face: number, x: number, y: number, z: number) => number;  // 0xRRGGBB, once per quad
  scale?: number;                                                                 // blocks per cell, default 1
}

function voxelQuadsToMesh(quads: VoxelQuads, options?: VoxelGeometryOptions): VoxelMesh;
```

- **Winding.** Triangles are counter-clockwise seen from outside, so their
  cross-product normal points along the face normal, and `normals` carries it on
  every vertex.
- **Positions** are in cells relative to the region's minimum corner: place the
  mesh at `min` (a chunk's origin) in the scene, so the arrays stay small and
  exact whatever the world coordinates.
- **UVs** run `0…w` along `u` and `0…h` along `v` for a quad of `w × h` cells, so
  a repeating texture tiles once per cell, merged quads included.
- **Colour.** `color` is called once per quad with the cell id, the face and the
  world coordinates of the quad's first cell (its minimum-corner cell: the
  region's `min` plus the cell at its `origin`). Each channel is the byte divided
  by 255. Without `color` the mesh has no `colors`.
- **Brightness.** `brightness` takes the same arguments as `color` and returns a
  multiplier for that quad's colour channels: shade each face direction
  differently, or vary blocks slightly from cell to cell. It is applied in
  floating point after the byte is divided by 255, with no rounding and no
  clamping, so a shade never steps to the nearest byte as a packed `0xRRGGBB`
  would. It needs `color` (without it there are no colours) and leaves
  `occlusion` alone.
- **Scale.** `scale` (default `1`, positive and finite, else a `RangeError`) is how
  many blocks one cell of the quads stands for. Positions and UVs are multiplied
  by it, and `color` and `brightness` receive the quad's first cell times `scale`,
  in blocks: use `2 ** level` for the quads of a downsampled region (see
  [Level of detail](#level-of-detail)).
- **Occlusion.** Present only when the quads carry ambient occlusion: per vertex,
  `aoLevels[count]`, a multiplier to darken the vertex colour or to feed a
  shader. `aoLevels` needs at least four entries.
- **Light.** Present only when the quads carry light: per vertex, the sky level
  then the block level, each over 15, to scale (sky by the time of day) and
  combine in a shader or into the vertex colours.
- **The diagonal** between the two triangles flips from `0–2` to `1–3` when
  `ao[0] + ao[2] < ao[1] + ao[3]`, so the seam follows the darker corners and the
  shading stays even. When those sums tie and the quads carry light, it flips
  when the sum of `max(sky, block)` over vertices 1 and 3 is lower than over
  vertices 0 and 2.

### Driving three.js

Mesh a chunk again when its `version` moves. Build a `BufferGeometry` from the
arrays, bake the occlusion into the vertex colours (or read `occlusion` in a
shader), and place the mesh at the region's `min`:

```ts
import { meshGreedyQuads, VoxelGrid, voxelQuadsToMesh } from '@pierre/ecs/modules/voxel';

// Stand-ins for `THREE.BufferGeometry`, `THREE.BufferAttribute` and `THREE.Mesh`.
interface BufferAttribute { readonly itemSize: number }
interface BufferGeometry {
  dispose: () => void;
  setAttribute: (name: string, attribute: BufferAttribute) => void;
  setIndex: (attribute: BufferAttribute) => void;
}
interface Mesh {
  geometry: BufferGeometry;
  position: { set: (x: number, y: number, z: number) => void };
}
declare function newAttribute(array: Float32Array | Uint32Array, itemSize: number): BufferAttribute;
declare function newGeometry(): BufferGeometry;
declare function newMesh(geometry: BufferGeometry): Mesh;   // with a vertex-coloured material
declare function removeMesh(mesh: Mesh): void;               // takes it out of the scene

const FACE_SHADE = [0.8, 0.8, 1, 0.5, 0.65, 0.65];           // by VoxelFace: sides, top, bottom, sides

const grid = new VoxelGrid({ chunkSize: { x: 16, y: 48, z: 16 }, idType: 'uint8' });
const meshes = new Map<string, { mesh: Mesh; version: number }>();

function rebuild(cx: number, cy: number, cz: number): void {
  const chunk = grid.getChunk(cx, cy, cz);
  const key = `${cx},${cy},${cz}`;
  const built = meshes.get(key);
  if (chunk === undefined) {                                // deleted with deleteChunk or clear
    if (built !== undefined) {
      built.mesh.geometry.dispose();
      removeMesh(built.mesh);
      meshes.delete(key);
    }
    return;
  }
  if (built?.version === chunk.version)
    return;                                                // nothing changed since the last build

  const min = grid.chunkOrigin(cx, cy, cz);
  const quads = meshGreedyQuads(grid, { min, size: grid.chunkSize }, { ambientOcclusion: true });
  const data = voxelQuadsToMesh(quads, {
    brightness: (_id, face) => FACE_SHADE[face]!,
    color: id => (id === 1 ? 0x5DA13E : 0x86603D),
  });

  const { colors, occlusion } = data;
  for (let v = 0; colors !== undefined && occlusion !== undefined && v < occlusion.length; v++) {
    for (let c = 0; c < 3; c++)
      colors[v * 3 + c] = colors[v * 3 + c]! * occlusion[v]!;
  }

  const geometry = newGeometry();
  geometry.setAttribute('position', newAttribute(data.positions, 3));
  geometry.setAttribute('normal', newAttribute(data.normals, 3));
  geometry.setAttribute('uv', newAttribute(data.uvs, 2));
  geometry.setAttribute('color', newAttribute(data.colors!, 3));
  geometry.setIndex(newAttribute(data.indices, 1));

  built?.mesh.geometry.dispose();
  const mesh = built?.mesh ?? newMesh(geometry);
  mesh.geometry = geometry;
  mesh.position.set(min.x, min.y, min.z);
  meshes.set(key, { mesh, version: chunk.version });
}
```

A write beside a chunk's border changes the faces of the chunk next to it, which
is why it gives that chunk a new version too (see [Versions](#versions)). The
winding is the one three.js treats as front-facing.

## Level of detail

```ts
import { downsampleVoxels, meshGreedyQuads, VoxelFace, VoxelGrid, voxelArraySource, voxelQuadsToMesh } from '@pierre/ecs/modules/voxel';

const grid = new VoxelGrid({ chunkSize: { x: 16, y: 48, z: 16 }, idType: 'uint8' });
grid.fill({ x: 0, y: 0, z: 0 }, { x: 32, y: 10, z: 32 }, 2);    // dirt
grid.fill({ x: 0, y: 10, z: 0 }, { x: 32, y: 1, z: 32 }, 1);    // grass on top
const color = (id: number): number => (id === 1 ? 0x5DA13E : 0x86603D);

// The chunk at x 16..32 is far away, drawn 4 times coarser (level 2): one cell stands for 4 × 4 × 4 blocks.
const level = 2;
const far = { min: { x: 16, y: 0, z: 0 }, size: { x: 16, y: 48, z: 16 } };
const coarse = downsampleVoxels(grid, far, level);             // 4 × 12 × 4 ids, x fastest

// Mesh the shrunk array like any source: a box of 4 × 12 × 4 cells starting at cell (4, 0, 0).
const cells = { min: { x: 4, y: 0, z: 0 }, size: { x: 4, y: 12, z: 4 } };
const farQuads = meshGreedyQuads(voxelArraySource(coarse, cells.min, cells.size), cells);
const farMesh = voxelQuadsToMesh(farQuads, { color, scale: 2 ** level });   // positions in blocks; place it at (16, 0, 0)

// The full-detail chunk beside it, with its east side open so a wall closes the step down to the far one.
const near = { min: { x: 0, y: 0, z: 0 }, size: { x: 16, y: 48, z: 16 } };
const nearQuads = meshGreedyQuads(grid, near, { emptySides: [VoxelFace.PosX] });
console.log(coarse.length, farMesh.indices.length, nearQuads.count);
```

`downsampleVoxels` turns a region of any `VoxelSource` into the same region
at a lower resolution, so far terrain can be meshed with a fraction of the cells.

```ts
interface VoxelDownsampleOptions {
  out?: VoxelData;                                     // reused as the result; otherwise a new Uint32Array
  visibility?: (id: number) => VoxelVisibility;        // default: 0 is empty, any other id is not
}

function downsampleVoxels(source: VoxelSource, region: VoxelRegion, level: number, options?: VoxelDownsampleOptions): VoxelData;
function voxelArraySource(data: ArrayLike<number>, min: Vec3, size: Vec3): VoxelSource;
```

- **Size and layout.** The result has `ceil(size / 2^level)` cells on each axis, laid
  out like `readRegion` (x fastest, then y, then z). Cell `(i, j, k)` of the result
  stands for the cells `2^level · (i, j, k)` onward of the region. A region whose
  size is not a multiple of `2^level` ends in a smaller group of cells.
- **Halvings.** The result is built by `level` halvings, each merging every 2 × 2 × 2
  group of cells into one (fewer cells at an odd edge); level `0` copies the region.
- **Empty or filled.** A group is empty (id `0`) when fewer than half of its cells
  are non-empty, so a landscape keeps its average height: a bump one block wide
  vanishes at level 2, and a hill does not grow taller. Ids that `visibility`
  calls `'empty'` count as empty, and `'translucent'` and `'opaque'` both count as
  filled; id `0` is always empty.
- **Which id.** A filled group takes the most common non-empty id of its upper layer
  (the larger `y`), or of its lower layer when the upper one has none, so grass over
  dirt shows as grass. A tie goes to the smaller id.
- **`out`** is written from its start and must hold the result (a shorter one throws
  `RangeError`); cells past the result are left as they were. Pick an array wide
  enough for the ids, since a `Uint8Array` truncates a larger one.
- **Errors.** A `level` that is not an integer from `0` to `16`, a `region.size` that
  is not non-negative integers, a non-finite `region.min` and a `visibility` that
  answers something else than the three words throw a `RangeError`.

`voxelArraySource` makes a `VoxelSource` out of an array laid out as
`readRegion` returns it: `data` holds the box `[min, min + size)` and every cell
outside it reads `0`. Use it to mesh a downsampled array, or to read a chunk copy
that a worker sent back; the array is read in place, not copied.

### Seams between levels

Where a full-detail region meets a coarser one, the two surfaces differ in height,
and a gap shows between them. Mesh the finer region with the side toward the coarser
one listed in `emptySides`, and mesh the coarser one from an array source: its
border reads empty on every side.

- **`emptySides`** takes `VoxelFace` values. The one-cell slab beyond each listed side
  of the region, its edge and corner cells included, reads as empty whatever the
  source holds, so the cells along that side draw their faces toward it as a wall
  from the region's bottom to its surface. Ambient occlusion treats the slab as
  open. Unlisted sides keep reading their real neighbours; an entry that is not a
  `VoxelFace` throws a `RangeError`.
- **Which wall shows.** Wherever the finer surface is higher, its wall closes the
  step; wherever the coarser one is, the coarser region's own wall does. The two
  surfaces can differ either way, so both regions are open toward each other.
- **Cost.** A cave or overhang that crosses an open side is walled off there.
- **`scale`** of `voxelQuadsToMesh` is the number of blocks one cell of the mesh
  stands for, `2 ** level` for a downsampled region: positions and UVs grow by it,
  and `color` and `brightness` receive blocks. Place the mesh at the region's `min`
  times `scale`.

## Light

```ts
import { computeVoxelLight, VoxelGrid } from '@pierre/ecs/modules/voxel';

const STONE = 1;
const TORCH = 2;
const grid = new VoxelGrid({ idType: 'uint8' });
grid.fill({ x: 0, y: 0, z: 0 }, { x: 8, y: 1, z: 8 }, STONE);    // a floor
grid.fill({ x: 0, y: 4, z: 0 }, { x: 8, y: 1, z: 8 }, STONE);    // a roof
grid.set(3, 1, 3, TORCH);

const region = { min: { x: 0, y: 0, z: 0 }, size: { x: 8, y: 6, z: 8 } };
const light = computeVoxelLight(grid, region, {
  emission: id => (id === TORCH ? 14 : 0),
  opacity: id => (id === 0 || id === TORCH ? 0 : 15),
  sky: 6,                                                        // every cell from y = 6 up is open sky
});

const at = (x: number, y: number, z: number): number => light[x + 8 * (y + 6 * z)]!;
console.log(at(3, 1, 3) & 15, at(5, 1, 3) & 15);                 // block light: 14 at the torch, 12 two cells away
console.log(at(3, 5, 3) >> 4, at(3, 2, 3) >> 4);                 // sky light: 15 above the roof, 0 under it
```

`computeVoxelLight` works out the light of a region of cells: per cell one byte,
`sky << 4 | block`, each channel from `0` (dark) to `15` (full). The two channels
are kept apart so a game can scale the sky one for the time of day without
computing the light again.

```ts
interface VoxelLightOptions {
  emission?: (id: number) => number;   // block light a cell gives off, 0..15; default 0
  opacity?: (id: number) => number;    // how much a cell dims the light entering it, 0..15
  sky?: number;                        // the world y from which every cell is open sky
}

const VOXEL_LIGHT_MAX: 15;
function computeVoxelLight(source: VoxelSource, region: VoxelRegion, options?: VoxelLightOptions, out?: Uint8Array): Uint8Array;
```

- **Layout.** The result is laid out like `readRegion` (x fastest, then y, then
  z). Pass `out` to reuse an array: its first `size.x * size.y * size.z` bytes are
  overwritten, and a shorter one throws a `RangeError`.
- **Block light.** A cell's block light is the larger of its `emission` and
  each face neighbour's block light minus `max(1, opacity)` of the cell: a torch
  of 14 lights the cells within 13 steps, around corners, and a cell of opacity
  `15` takes in nothing but still shines its own emission.
- **Sky light.** The same rule over the neighbours' sky light, with one
  exception: sky light `15` enters a cell of opacity `0` from above undimmed, so
  open air under the sky is fully lit all the way down. A cell of opacity `1`
  (leaves, water) costs sky light the same one step as any move, but stops that
  undimmed fall. Light moving sideways under a roof loses one per cell.
- **The sky.** Cells at `y >= sky` are open sky (sky `15`, block `0`) whatever the
  source holds there, so keep every block below `sky`. Without `sky` there is no
  sky light.
- **Opacity.** The default is `0` for id `0` and `15` for any other id. One value
  per id describes both what a block does to sky and to block light. Coming
  from Minecraft Java, `1` is leaves and water: it costs block light nothing
  extra and only ends the undimmed fall.
- **The region is the world.** Cells outside it pass no light, as if solid, so a
  region lit alone is darker along its edges than the same cells lit inside a
  bigger one. Light travels at most 14 cells from its source, except the sky's
  undimmed fall, which goes as deep as the air does: pad a region by 14 cells
  sideways, and reach it up to `sky`, for its inner cells to read as they would
  in the whole world.
- **Rules.** `opacity` and `emission` are asked once for each distinct id and must
  answer an integer from `0` to `15`, else a `RangeError`. A `size` that is not
  non-negative integers, a non-finite `min`, a `sky` that is not an integer and a
  `readRegion` that returns too few cells also throw.

### The light store

`VoxelLight` keeps the light of a grid's chunks and brings it up to date as
blocks change, so a game never recomputes a whole world for one torch.

```ts
import { VoxelGrid, VoxelLight } from '@pierre/ecs/modules/voxel';

const STONE = 1;
const TORCH = 2;
const grid = new VoxelGrid({ chunkSize: { x: 16, y: 16, z: 16 }, idType: 'uint8' });
const light = new VoxelLight(grid, {
  emission: id => (id === TORCH ? 14 : 0),
  opacity: id => (id === 0 || id === TORCH ? 0 : 15),
  sky: 32,                                    // every cell from y = 32 up is open sky
});

grid.fill({ x: 0, y: 0, z: 0 }, { x: 32, y: 1, z: 16 }, STONE);
light.addChunk(0, 0, 0);                      // write a chunk's cells, then light it
light.addChunk(1, 0, 0);

grid.set(14, 1, 8, TORCH);                    // write the edit, then update the light
light.updateCell(14, 1, 8, 0);                // 0: the id the cell held before
console.log(light.block(14, 1, 8), light.block(18, 1, 8));    // 14 at the torch, 10 across the chunk border

const seen = new Map<string, number>();
for (const [cx, cy, cz] of [[0, 0, 0], [1, 0, 0]] as const) {
  const chunk = light.getChunk(cx, cy, cz)!;
  if (seen.get(`${cx},${cy},${cz}`) !== chunk.version)
    seen.set(`${cx},${cy},${cz}`, chunk.version);                // rebuild this chunk's mesh
}

light.removeChunk(1, 0, 0);                   // a chunk that unloads
```

```ts
class VoxelLight implements VoxelSource {
  constructor(grid: VoxelGrid, options?: VoxelLightOptions);
  addChunk(cx: number, cy: number, cz: number, own?: ArrayLike<number>): void;
  removeChunk(cx: number, cy: number, cz: number): boolean;
  updateCell(x: number, y: number, z: number, previousId?: number): void;
  updateRegion(min: Vec3, size: Vec3): void;
  get(x: number, y: number, z: number): number;
  sky(x: number, y: number, z: number): number;
  block(x: number, y: number, z: number): number;
  readRegion(min: Vec3, size: Vec3, out?: Uint8Array): Uint8Array;
  isLit(cx: number, cy: number, cz: number): boolean;
  getChunk(cx: number, cy: number, cz: number): VoxelLightChunk | undefined;
  clear(): void;
}

interface VoxelLightChunk {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly data: Uint8Array;           // the chunk's cells, laid out as VoxelChunk.data
  readonly version: number;
}
```

- **Lit chunks.** `addChunk` lights a chunk from the grid's cells, so write them
  first; a chunk missing from the grid lights as all air, and one that is already
  lit is lit again from the grid. Its light merges with the lit chunks around it,
  across the borders, in either order. `removeChunk` takes a chunk's light away,
  with what its neighbours had received through it; it needs no cells, so it may
  come before or after `deleteChunk`.
- **Unlit chunks pass no light.** The store equals `computeVoxelLight` over all
  the lit chunks together, with the unlit ones as solid. Light travels at most 14
  cells, so with chunks at least 16 cells wide a chunk plus a one-cell border
  holds its final light once the 8 chunks around it are lit; the undimmed sky
  light also needs the chunks above, up to `sky`. Removing a chunk darkens its
  neighbours' border cells until it is added again.
- **Own light.** `own` is the chunk's light computed alone with
  `computeVoxelLight` over its box, for a game that does that work elsewhere
  (a worker); it must hold one value per cell, else a `RangeError`, and the
  result is the same without it.
- **Edits.** Write the cell in the grid, then call `updateCell`, or
  `updateRegion` for a written box. `previousId`, the id the cell held before,
  saves work: sky light is not computed again when the old and new ids have the
  same opacity, nor block light when their emission is the same too. Cells in
  chunks that are not lit, and at or above `sky`, are left out.
- **Reading.** `get` is the packed byte, `sky` and `block` its two channels.
  A cell in a chunk that is not lit reads `0`, and a cell at or above `sky` reads
  sky `15`, block `0` whatever the store holds. `readRegion` reads a box the way
  `VoxelGrid.readRegion` does, so the store is a `VoxelSource` of light. A game
  scales the sky channel for the time of day when it draws, without relighting.
- **Versions.** Every lit chunk has a `version` from one counter shared by the
  store. A pass that changes a light cell (`addChunk`, `removeChunk`, an update)
  gives new versions, once per pass, to the cell's lit chunk and to each lit
  chunk whose box, grown by one cell on every side, contains it; a pass that
  changes nothing gives none, and a chunk added again never repeats a version.
- **Rules.** The options are those of `computeVoxelLight`. Each rule is asked once
  for each distinct id for as long as the store lives, so it must answer the same
  every time. An update asks them for the ids of the edited cells before it
  changes anything, so a rule that answers outside `0` to `15` throws with the
  light left as it was. `clear` removes every chunk.

## Dependencies

- [`modules/math`](../math/README.md) — the `Vec3` type for chunk sizes, region
  corners, rays, motions and meshing regions.
- [`modules/collision-3d`](../collision-3d/README.md) — the `Aabb3` type of a
  moving box and of `voxelCellBox`.

The module imports no core primitive and holds no world, component or system.
