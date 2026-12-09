# `@pierre/ecs/modules/voxel`

A block world: a sparse 3D grid of integer cell ids kept in chunks, with a
version on every chunk so a renderer knows which ones to rebuild, plus the two
queries a game asks of it: which block a ray points at, and how far a box can
move before it hits one. It holds plain data and functions and works without a
world or any entities; a game decides what each id means, and which ids are
solid.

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
  face never meets it. The band also counts on an axis the box moves along, however
  slowly: a box within `1e-6` of a face it moves toward, while crossing a cell
  boundary on another axis, is stopped by the cell beyond that face.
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
  `sweepVoxelBox` reports the one on the earlier axis (x, then y, then z);
  `moveVoxelBox` resolves both.

## Dependencies

- [`modules/math`](../math/README.md) — the `Vec3` type for chunk sizes, region
  corners, rays and motions.
- [`modules/collision-3d`](../collision-3d/README.md) — the `Aabb3` type of a
  moving box and of `voxelCellBox`.

The module imports no core primitive and holds no world, component or system.
