# `@pierre/ecs/modules/voxel`

Storage for a block world: a sparse 3D grid of integer cell ids kept in
chunks, with a version on every chunk so a renderer knows which ones to
rebuild. It holds plain data and works without a world or any entities; a
game decides what each id means.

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

## Dependencies

- [`modules/math`](../math/README.md) — the `Vec3` type for chunk sizes and
  region corners.

The module imports no core primitive and holds no world, component or system.
