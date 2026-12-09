import type { Vec3 } from '../math';

/** The typed arrays a chunk's cells are stored in, one per {@link VoxelIdType}. */
export type VoxelData = Uint8Array | Uint16Array | Uint32Array;

/** How wide a cell id is: `'uint8'` (0–255), `'uint16'` (0–65,535) or `'uint32'`. */
export type VoxelIdType = 'uint8' | 'uint16' | 'uint32';

/** Options for {@link VoxelGrid}. */
export interface VoxelGridOptions {
  /** Cells per chunk along each axis, positive integers. Default `{ x: 16, y: 16, z: 16 }`. */
  chunkSize?: Vec3;
  /** Width of a cell id. Default `'uint16'`. */
  idType?: VoxelIdType;
}

/**
 * One block of cells. `data` holds `sx * sy * sz` ids with x varying fastest,
 * then y, then z: the cell at local `(lx, ly, lz)` is `data[lx + sx * (ly + sy * lz)]`.
 *
 * `version` changes whenever the grid writes a cell in or beside the chunk (see
 * {@link VoxelGrid}). Writing `data` directly does not change it; call
 * {@link VoxelGrid.touchChunk} afterwards.
 */
export interface VoxelChunk {
  /** Chunk coordinates: the chunk covers cells `cx * sx` to `cx * sx + sx - 1` on x, and likewise on y and z. */
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  /** The cell ids, x fastest, then y, then z. */
  readonly data: VoxelData;
  /** A number from the grid's shared counter; a higher value means a later change. */
  readonly version: number;
}

type MutableChunk = { -readonly [K in keyof VoxelChunk]: VoxelChunk[K] };

/** Largest chunk coordinate, positive or negative, a grid addresses on each axis. */
export const VOXEL_MAX_CHUNK_COORD = 65536;

const KEY_BASE = 2 * VOXEL_MAX_CHUNK_COORD + 1;
const KEY_BASE_SQ = KEY_BASE * KEY_BASE;
const ID_MAX: Record<VoxelIdType, number> = { uint8: 0xFF, uint16: 0xFFFF, uint32: 0xFFFFFFFF };
/** Neighbour offset `(0, 0, 0)` in the 27-bit neighbourhood mask. */
const SELF_BIT = 1 << 13;

const OFFSETS: readonly (readonly [number, number, number])[] = (() => {
  const list: [number, number, number][] = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++)
        list.push([dx, dy, dz]);
    }
  }
  return list;
})();

function requirePositiveInt(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 1)
    throw new RangeError(`VoxelGrid: chunkSize.${name} must be a positive integer, got ${value}`);
  return value;
}

function requireSize(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 0)
    throw new RangeError(`VoxelGrid: region size.${name} must be a non-negative integer, got ${value}`);
  return value;
}

/** `0b010` plus `0b001` on the low edge of an axis and `0b100` on the high edge. */
function axisMask(local: number, size: number): number {
  return 2 | (local === 0 ? 1 : 0) | (local === size - 1 ? 4 : 0);
}

/**
 * A sparse grid of integer cell ids, stored in fixed-size chunks that exist only
 * once something non-zero is written. Id `0` is the empty cell and every
 * unwritten cell reads as `0`. Cell coordinates are integers and may be negative;
 * a fractional coordinate addresses the cell that contains it.
 *
 * Every chunk carries a `version` drawn from one counter shared by the grid, so
 * a chunk deleted and created again never repeats an old version. A write that
 * changes a cell gives new versions to its chunk and to every existing chunk whose
 * box, grown by one cell on every side, contains the cell (face, edge and corner
 * neighbours): a mesher that reads one cell past its chunk's border stays current
 * by comparing a single number. Writing the value a cell already holds changes
 * nothing.
 *
 * Chunk coordinates run from `-65,536` to `65,536` on each axis. Reads outside
 * that range return `0`; writes there throw a `RangeError`.
 */
export class VoxelGrid {
  private readonly chunkMap = new Map<number, MutableChunk>();
  /** Cells per chunk on x, y and z. */
  readonly chunkSize: Readonly<Vec3>;
  private counter = 0;

  /** Width of a cell id. */
  readonly idType: VoxelIdType;
  private last: MutableChunk | undefined;
  /** The largest id the grid stores: 255, 65,535 or 4,294,967,295. */
  readonly maxId: number;
  private readonly scratch = new Set<MutableChunk>();
  private readonly sx: number;
  private readonly sxy: number;
  private readonly sy: number;
  private readonly sz: number;

  /**
   * @param options Chunk size and id width; see {@link VoxelGridOptions}.
   * @throws RangeError when a chunk size is not a positive integer.
   */
  constructor(options: VoxelGridOptions = {}) {
    const size = options.chunkSize ?? { x: 16, y: 16, z: 16 };
    this.sx = requirePositiveInt('x', size.x);
    this.sy = requirePositiveInt('y', size.y);
    this.sz = requirePositiveInt('z', size.z);
    this.sxy = this.sx * this.sy;
    this.chunkSize = Object.freeze({ x: this.sx, y: this.sy, z: this.sz });
    this.idType = options.idType ?? 'uint16';
    if (!(this.idType in ID_MAX))
      throw new RangeError(`VoxelGrid: unknown idType ${String(this.idType)}`);
    this.maxId = ID_MAX[this.idType];
  }

  private bumpAround(chunk: MutableChunk, mask: number): void {
    if (mask === SELF_BIT) {
      chunk.version = ++this.counter;
      return;
    }
    const set = this.scratch;
    this.collect(chunk, mask, set);
    for (const target of set)
      target.version = ++this.counter;
    set.clear();
  }

  /** The neighbourhood bits of a changed cell: its own chunk, plus each neighbour whose grown box holds it. */
  private cellMask(lx: number, ly: number, lz: number): number {
    const { sx, sy, sz } = this;
    if (lx !== 0 && lx !== sx - 1 && ly !== 0 && ly !== sy - 1 && lz !== 0 && lz !== sz - 1)
      return SELF_BIT;
    const mx = axisMask(lx, sx);
    const my = axisMask(ly, sy);
    const mz = axisMask(lz, sz);
    let mask = 0;
    for (let dz = 0; dz < 3; dz++) {
      if (!(mz & (1 << dz)))
        continue;
      for (let dy = 0; dy < 3; dy++) {
        if (!(my & (1 << dy)))
          continue;
        for (let dx = 0; dx < 3; dx++) {
          if (mx & (1 << dx))
            mask |= 1 << (dx + 3 * dy + 9 * dz);
        }
      }
    }
    return mask;
  }

  /** The chunk coordinates of the chunk that contains a cell. */
  chunkCoordOf(x: number, y: number, z: number): Vec3 {
    return {
      x: Math.floor(Math.floor(x) / this.sx) + 0,
      y: Math.floor(Math.floor(y) / this.sy) + 0,
      z: Math.floor(Math.floor(z) / this.sz) + 0,
    };
  }

  /** Number of chunks currently stored. */
  get chunkCount(): number {
    return this.chunkMap.size;
  }

  /** The cell coordinates of a chunk's minimum corner. */
  chunkOrigin(cx: number, cy: number, cz: number): Vec3 {
    return { x: cx * this.sx + 0, y: cy * this.sy + 0, z: cz * this.sz + 0 };
  }

  /** Every existing chunk, in creation order. Do not add or delete chunks while iterating. */
  chunks(): IterableIterator<VoxelChunk> {
    return this.chunkMap.values();
  }

  /**
   * Removes every chunk. Versions keep counting from where they were, so a chunk
   * created afterwards never repeats one.
   */
  clear(): void {
    this.chunkMap.clear();
    this.last = undefined;
  }

  /** Adds the existing chunks selected by `mask` (bit `dx + 1 + 3 * (dy + 1) + 9 * (dz + 1)`) to `into`. */
  private collect(chunk: MutableChunk, mask: number, into: Set<MutableChunk>): void {
    if (mask & SELF_BIT)
      into.add(chunk);
    if (mask === SELF_BIT)
      return;
    for (let i = 0; i < 27; i++) {
      if (i === 13 || !(mask & (1 << i)))
        continue;
      const [dx, dy, dz] = OFFSETS[i]!;
      const key = this.keyOf(chunk.cx + dx, chunk.cy + dy, chunk.cz + dz);
      const other = key < 0 ? undefined : this.chunkMap.get(key);
      if (other !== undefined)
        into.add(other);
    }
  }

  private create(cx: number, cy: number, cz: number, key: number): MutableChunk {
    const chunk: MutableChunk = {
      cx: cx + 0,
      cy: cy + 0,
      cz: cz + 0,
      data: this.makeData(this.sxy * this.sz),
      version: ++this.counter,
    };
    this.chunkMap.set(key, chunk);
    return chunk;
  }

  /**
   * Removes a chunk and its cells, and gives new versions to the existing chunks
   * around it (face, edge and corner), whose border cells now see empty space.
   * @returns whether the chunk existed.
   */
  deleteChunk(cx: number, cy: number, cz: number): boolean {
    const key = this.keyOf(cx, cy, cz);
    const chunk = key < 0 ? undefined : this.chunkMap.get(key);
    if (chunk === undefined)
      return false;
    this.chunkMap.delete(key);
    if (this.last === chunk)
      this.last = undefined;
    this.bumpAround(chunk, 0x7FFFFFF & ~SELF_BIT);
    return true;
  }

  /**
   * The chunk at these chunk coordinates, created empty when missing. Creating an
   * empty chunk changes no cell, so no neighbour is versioned.
   * @throws RangeError for chunk coordinates beyond ±{@link VOXEL_MAX_CHUNK_COORD}.
   */
  ensureChunk(cx: number, cy: number, cz: number): VoxelChunk {
    const key = this.keyOf(cx, cy, cz);
    if (key < 0)
      throw new RangeError(`VoxelGrid: chunk (${cx}, ${cy}, ${cz}) is beyond the addressable range`);
    return this.chunkMap.get(key) ?? this.create(cx, cy, cz, key);
  }

  /**
   * Sets every cell of the box `[min, min + size)` to `id`. Filling with `0`
   * creates no chunk. Each changed chunk is versioned once, together with the
   * neighbours a single {@link set} would version.
   * @throws RangeError for a bad `id`, a `size` that is not non-negative integers,
   * or a box that reaches beyond the addressable range (nothing is written).
   */
  fill(min: Vec3, size: Vec3, id: number): void {
    this.requireId(id);
    this.writeBox(min, size, undefined, id);
  }

  /** The id at a cell; `0` when nothing was ever written there. */
  get(x: number, y: number, z: number): number {
    x = Math.floor(x);
    y = Math.floor(y);
    z = Math.floor(z);
    const cx = Math.floor(x / this.sx) + 0;
    const cy = Math.floor(y / this.sy) + 0;
    const cz = Math.floor(z / this.sz) + 0;
    let chunk = this.last;
    if (chunk === undefined || chunk.cx !== cx || chunk.cy !== cy || chunk.cz !== cz) {
      const key = this.keyOf(cx, cy, cz);
      chunk = key < 0 ? undefined : this.chunkMap.get(key);
      if (chunk === undefined)
        return 0;
      this.last = chunk;
    }
    return chunk.data[(x - cx * this.sx) + this.sx * ((y - cy * this.sy) + this.sy * (z - cz * this.sz))]!;
  }

  /** The chunk at these chunk coordinates, or `undefined` when none exists. */
  getChunk(cx: number, cy: number, cz: number): VoxelChunk | undefined {
    const key = this.keyOf(cx, cy, cz);
    return key < 0 ? undefined : this.chunkMap.get(key);
  }

  /** Whether a chunk exists at these chunk coordinates. */
  hasChunk(cx: number, cy: number, cz: number): boolean {
    const key = this.keyOf(cx, cy, cz);
    return key >= 0 && this.chunkMap.has(key);
  }

  private hasNonZero(
    source: ArrayLike<number>,
    x0: number,
    y0: number,
    z0: number,
    w: number,
    h: number,
    ax0: number,
    ax1: number,
    ay0: number,
    ay1: number,
    az0: number,
    az1: number,
  ): boolean {
    for (let z = az0; z < az1; z++) {
      for (let y = ay0; y < ay1; y++) {
        let from = (ax0 - x0) + w * ((y - y0) + h * (z - z0));
        for (let x = ax0; x < ax1; x++, from++) {
          if (source[from] !== 0)
            return true;
        }
      }
    }
    return false;
  }

  /** The map key of valid chunk coordinates, or `-1` for a fractional, non-finite or out-of-range one. */
  private keyOf(cx: number, cy: number, cz: number): number {
    const r = VOXEL_MAX_CHUNK_COORD;
    if (!(Number.isInteger(cx) && Number.isInteger(cy) && Number.isInteger(cz)
      && cx >= -r && cx <= r && cy >= -r && cy <= r && cz >= -r && cz <= r)) {
      return -1;
    }
    return (cx + r) + (cy + r) * KEY_BASE + (cz + r) * KEY_BASE_SQ;
  }

  private makeData(length: number): VoxelData {
    switch (this.idType) {
      case 'uint8': return new Uint8Array(length);
      case 'uint16': return new Uint16Array(length);
      default: return new Uint32Array(length);
    }
  }

  /**
   * Copies the box `[min, min + size)` into an array, x fastest, then y, then z
   * (the layout of {@link VoxelChunk.data}). Cells in missing chunks, or beyond the
   * addressable range, read as `0`.
   * @param min The minimum corner of the box, in cells.
   * @param size The box's extent in cells on each axis.
   * @param out Reused when given (and long enough); otherwise a new array of the
   * grid's id type is returned. Its first `size.x * size.y * size.z` entries are written.
   * @throws RangeError when `size` is not non-negative integers or `out` is too short.
   */
  readRegion(min: Vec3, size: Vec3, out?: VoxelData): VoxelData {
    const w = requireSize('x', size.x);
    const h = requireSize('y', size.y);
    const d = requireSize('z', size.z);
    const count = w * h * d;
    if (out === undefined)
      out = this.makeData(count);
    else if (out.length < count)
      throw new RangeError(`VoxelGrid.readRegion: out holds ${out.length} cells, the region needs ${count}`);
    else
      out.fill(0, 0, count);
    if (count === 0)
      return out;
    const x0 = Math.floor(min.x);
    const y0 = Math.floor(min.y);
    const z0 = Math.floor(min.z);
    const { sx, sy, sz } = this;
    const r = VOXEL_MAX_CHUNK_COORD;
    const cxMin = Math.max(Math.floor(x0 / sx), -r);
    const cxMax = Math.min(Math.floor((x0 + w - 1) / sx), r);
    const cyMin = Math.max(Math.floor(y0 / sy), -r);
    const cyMax = Math.min(Math.floor((y0 + h - 1) / sy), r);
    const czMin = Math.max(Math.floor(z0 / sz), -r);
    const czMax = Math.min(Math.floor((z0 + d - 1) / sz), r);
    for (let cz = czMin; cz <= czMax; cz++) {
      for (let cy = cyMin; cy <= cyMax; cy++) {
        for (let cx = cxMin; cx <= cxMax; cx++) {
          const chunk = this.chunkMap.get(this.keyOf(cx, cy, cz));
          if (chunk === undefined)
            continue;
          const ax0 = Math.max(x0, cx * sx);
          const ax1 = Math.min(x0 + w, cx * sx + sx);
          const ay0 = Math.max(y0, cy * sy);
          const ay1 = Math.min(y0 + h, cy * sy + sy);
          const az0 = Math.max(z0, cz * sz);
          const az1 = Math.min(z0 + d, cz * sz + sz);
          for (let z = az0; z < az1; z++) {
            for (let y = ay0; y < ay1; y++) {
              let from = (ax0 - cx * sx) + sx * ((y - cy * sy) + sy * (z - cz * sz));
              let to = (ax0 - x0) + w * ((y - y0) + h * (z - z0));
              for (let x = ax0; x < ax1; x++)
                out[to++] = chunk.data[from++]!;
            }
          }
        }
      }
    }
    return out;
  }

  private requireId(id: number): void {
    if (!Number.isInteger(id) || id < 0 || id > this.maxId)
      throw new RangeError(`VoxelGrid: id ${id} is not an integer from 0 to ${this.maxId}`);
  }

  /**
   * Writes a cell. Writing `0` into a chunk that does not exist creates nothing;
   * any other id creates the chunk.
   * @throws RangeError when `id` is not an integer from `0` to {@link maxId}, or the
   * cell lies beyond ±{@link VOXEL_MAX_CHUNK_COORD} chunks on an axis.
   */
  set(x: number, y: number, z: number, id: number): void {
    this.requireId(id);
    x = Math.floor(x);
    y = Math.floor(y);
    z = Math.floor(z);
    const cx = Math.floor(x / this.sx) + 0;
    const cy = Math.floor(y / this.sy) + 0;
    const cz = Math.floor(z / this.sz) + 0;
    let chunk = this.last;
    if (chunk === undefined || chunk.cx !== cx || chunk.cy !== cy || chunk.cz !== cz) {
      const key = this.keyOf(cx, cy, cz);
      if (key < 0)
        throw new RangeError(`VoxelGrid: cell (${x}, ${y}, ${z}) is beyond the addressable range`);
      chunk = this.chunkMap.get(key);
      if (chunk === undefined) {
        if (id === 0)
          return;
        chunk = this.create(cx, cy, cz, key);
      }
      this.last = chunk;
    }
    const lx = x - cx * this.sx;
    const ly = y - cy * this.sy;
    const lz = z - cz * this.sz;
    const index = lx + this.sx * (ly + this.sy * lz);
    if (chunk.data[index] === id)
      return;
    chunk.data[index] = id;
    this.bumpAround(chunk, this.cellMask(lx, ly, lz));
  }

  /**
   * Gives a chunk, and the existing chunks around it, new versions. Call it after
   * writing a chunk's `data` directly, since that cannot be seen.
   * @returns whether the chunk existed.
   */
  touchChunk(cx: number, cy: number, cz: number): boolean {
    const chunk = this.getChunk(cx, cy, cz) as MutableChunk | undefined;
    if (chunk === undefined)
      return false;
    this.bumpAround(chunk, 0x7FFFFFF);
    return true;
  }

  private writeBox(min: Vec3, size: Vec3, source: ArrayLike<number> | undefined, id: number): void {
    const w = requireSize('x', size.x);
    const h = requireSize('y', size.y);
    const d = requireSize('z', size.z);
    const count = w * h * d;
    if (source !== undefined && source.length < count)
      throw new RangeError(`VoxelGrid.writeRegion: data holds ${source.length} cells, the region needs ${count}`);
    if (count === 0)
      return;
    if (source !== undefined) {
      for (let i = 0; i < count; i++)
        this.requireId(source[i]!);
    }
    const x0 = Math.floor(min.x);
    const y0 = Math.floor(min.y);
    const z0 = Math.floor(min.z);
    const { sx, sy, sz } = this;
    const cxMin = Math.floor(x0 / sx);
    const cxMax = Math.floor((x0 + w - 1) / sx);
    const cyMin = Math.floor(y0 / sy);
    const cyMax = Math.floor((y0 + h - 1) / sy);
    const czMin = Math.floor(z0 / sz);
    const czMax = Math.floor((z0 + d - 1) / sz);
    if (this.keyOf(cxMin, cyMin, czMin) < 0 || this.keyOf(cxMax, cyMax, czMax) < 0)
      throw new RangeError('VoxelGrid: the region reaches beyond the addressable range');
    const changed = new Set<MutableChunk>();
    for (let cz = czMin; cz <= czMax; cz++) {
      for (let cy = cyMin; cy <= cyMax; cy++) {
        for (let cx = cxMin; cx <= cxMax; cx++) {
          const ax0 = Math.max(x0, cx * sx);
          const ax1 = Math.min(x0 + w, cx * sx + sx);
          const ay0 = Math.max(y0, cy * sy);
          const ay1 = Math.min(y0 + h, cy * sy + sy);
          const az0 = Math.max(z0, cz * sz);
          const az1 = Math.min(z0 + d, cz * sz + sz);
          const key = this.keyOf(cx, cy, cz);
          let chunk = this.chunkMap.get(key);
          if (chunk === undefined) {
            if (source === undefined ? id === 0 : !this.hasNonZero(source, x0, y0, z0, w, h, ax0, ax1, ay0, ay1, az0, az1))
              continue;
            chunk = this.create(cx, cy, cz, key);
          }
          let mask = 0;
          const data = chunk.data;
          for (let z = az0; z < az1; z++) {
            const lz = z - cz * sz;
            for (let y = ay0; y < ay1; y++) {
              const ly = y - cy * sy;
              let to = (ax0 - cx * sx) + sx * (ly + sy * lz);
              let from = (ax0 - x0) + w * ((y - y0) + h * (z - z0));
              for (let x = ax0; x < ax1; x++, to++, from++) {
                const before = data[to]!;
                data[to] = source === undefined ? id : source[from]!;
                if (data[to] !== before)
                  mask |= this.cellMask(x - cx * sx, ly, lz);
              }
            }
          }
          if (mask !== 0)
            this.collect(chunk, mask, changed);
        }
      }
    }
    for (const chunk of changed)
      chunk.version = ++this.counter;
  }

  /**
   * Writes an array laid out as {@link readRegion} returns it into the box
   * `[min, min + size)`. A chunk whose part of the box is all `0` is not created.
   * @throws RangeError when `size` is not non-negative integers, `data` is too short,
   * a value is not an integer from `0` to {@link maxId}, or the box reaches beyond
   * the addressable range (nothing is written).
   */
  writeRegion(min: Vec3, size: Vec3, data: ArrayLike<number>): void {
    this.writeBox(min, size, data, 0);
  }
}
