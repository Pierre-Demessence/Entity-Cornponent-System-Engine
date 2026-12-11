import type { Vec3 } from '../math';
import type { VoxelRegion, VoxelSource } from './mesher';
import type { VoxelGrid } from './voxel-grid';

import { VOXEL_MAX_CHUNK_COORD } from './voxel-grid';

/** The brightest light level of either channel: `15`. */
export const VOXEL_LIGHT_MAX = 15;

/** Block rules of {@link computeVoxelLight}, as callbacks like `visibility` of the meshers. */
export interface VoxelLightOptions {
  /**
   * The world y from which every cell is open sky (sky `15`, block `0`). Omitted:
   * no sky light. It must sit at or above every block, since those cells are never
   * read from the source.
   */
  sky?: number;
  /**
   * The block light a cell of this id gives off, `0` to `15` (default `0`). Asked
   * once for each distinct id.
   */
  emission?: (id: number) => number;
  /**
   * How much a cell of this id dims the light that enters it, `0` to `15`
   * (default: `0` for id `0`, `15` for any other id). Light loses `max(1, opacity)`
   * per step; opacity `0` also lets sky light of level 15 fall straight down
   * undimmed. Asked once for each distinct id, not once per cell.
   */
  opacity?: (id: number) => number;
}

const defaultOpacity = (id: number): number => (id === 0 ? 0 : VOXEL_LIGHT_MAX);
const noEmission = (): number => 0;

/** A rule callback that is asked once per distinct id and must answer an integer from 0 to 15. */
function levelRule(who: string, name: string, rule: (id: number) => number): (id: number) => number {
  const known = new Map<number, number>();
  return (id) => {
    let level = known.get(id);
    if (level === undefined) {
      level = rule(id);
      if (!Number.isInteger(level) || level < 0 || level > VOXEL_LIGHT_MAX)
        throw new RangeError(`${who}: ${name}(${id}) returned ${String(level)}, not an integer from 0 to ${VOXEL_LIGHT_MAX}`);
      known.set(id, level);
    }
    return level;
  };
}

/**
 * Spreads the seeded `values` (1 to 15 per cell, `0` for none) over the first `ny`
 * rows of a `w × h × d` box, in place. A step into a cell loses `max(1, cost)` of
 * the level, `cost` being that cell's opacity; with `undimmedDown`, a level 15 that
 * steps down into a cell of cost 0 stays 15. Levels are settled from 15 down, so
 * each cell is expanded once at its final level.
 */
function spread(
  values: Uint8Array,
  cost: Uint8Array,
  w: number,
  h: number,
  d: number,
  ny: number,
  undimmedDown: boolean,
): void {
  const layer = w * h;
  const buckets: number[][] = [];
  for (let level = 0; level <= VOXEL_LIGHT_MAX; level++)
    buckets.push([]);
  for (let i = 0; i < values.length; i++) {
    const level = values[i]!;
    if (level > 0)
      buckets[level]!.push(i);
  }
  for (let level = VOXEL_LIGHT_MAX; level > 0; level--) {
    const bucket = buckets[level]!;
    // A level-15 bucket can grow while it is walked (the undimmed step down).
    for (let k = 0; k < bucket.length; k++) {
      const i = bucket[k]!;
      if (values[i] !== level)
        continue;
      const x = i % w;
      const y = Math.floor(i / w) % h;
      const z = Math.floor(i / layer);
      for (let face = 0; face < 6; face++) {
        let n: number;
        switch (face) {
          case 0:
            if (x + 1 >= w)
              continue;
            n = i + 1;
            break;
          case 1:
            if (x === 0)
              continue;
            n = i - 1;
            break;
          case 2:
            if (y + 1 >= ny)
              continue;
            n = i + w;
            break;
          case 3:
            if (y === 0)
              continue;
            n = i - w;
            break;
          case 4:
            if (z + 1 >= d)
              continue;
            n = i + layer;
            break;
          default:
            if (z === 0)
              continue;
            n = i - layer;
            break;
        }
        const c = cost[n]!;
        const next = undimmedDown && face === 3 && level === VOXEL_LIGHT_MAX && c === 0 ? level : level - Math.max(1, c);
        if (next > values[n]!) {
          values[n] = next;
          buckets[next]!.push(n);
        }
      }
    }
  }
}

/**
 * Computes the light of a box of cells: per cell one byte, `sky << 4 | block`
 * with each channel from `0` to `15`, laid out as {@link VoxelGrid.readRegion}
 * returns cells (x fastest, then y, then z).
 *
 * A cell's block light is the larger of its `emission` and each face neighbour's
 * block light minus `max(1, opacity)` of the cell; its sky light is the same from
 * the neighbours' sky light, except that sky light 15 enters a cell of opacity 0
 * from above undimmed. Cells at `y >= sky` are open sky (`15`, `0`) whatever the
 * source holds, and cells outside the region below `sky` pass no light: only the
 * region's own cells count, so a region read in a bigger box can come out
 * brighter at its edge.
 *
 * @param source Where the ids come from; a `readRegion` is used when it has one.
 * @param region The cells to light; `region.min` is floored.
 * @param options The block rules; see {@link VoxelLightOptions}.
 * @param out Reused as the result when given: its first `size.x * size.y * size.z`
 * cells are overwritten. Otherwise a new `Uint8Array` is returned.
 * @throws RangeError for a `region.size` that is not non-negative integers, a
 * non-finite `region.min`, a `sky` that is not an integer, an `out` that is too
 * short, a `readRegion` that returns too few cells, or an `opacity` or `emission`
 * that answers something else than an integer from `0` to `15`.
 */
export function computeVoxelLight(
  source: VoxelSource,
  region: VoxelRegion,
  options: VoxelLightOptions = {},
  out?: Uint8Array,
): Uint8Array {
  const { x: w, y: h, z: d } = region.size;
  if (!Number.isInteger(w) || !Number.isInteger(h) || !Number.isInteger(d) || w < 0 || h < 0 || d < 0)
    throw new RangeError(`computeVoxelLight: size must be non-negative integers, got (${w}, ${h}, ${d})`);
  const min = { x: Math.floor(region.min.x), y: Math.floor(region.min.y), z: Math.floor(region.min.z) };
  if (!Number.isFinite(min.x) || !Number.isFinite(min.y) || !Number.isFinite(min.z))
    throw new RangeError('computeVoxelLight: min must be finite');
  const { sky } = options;
  if (sky !== undefined && !Number.isInteger(sky))
    throw new RangeError(`computeVoxelLight: sky must be an integer, got ${String(sky)}`);
  const count = w * h * d;
  if (out === undefined)
    out = new Uint8Array(count);
  else if (out.length < count)
    throw new RangeError(`computeVoxelLight: out holds ${out.length} cells, the result needs ${count}`);
  if (count === 0)
    return out;

  const opacity = levelRule('computeVoxelLight', 'opacity', options.opacity ?? defaultOpacity);
  const emission = levelRule('computeVoxelLight', 'emission', options.emission ?? noEmission);

  let ids: ArrayLike<number>;
  if (source.readRegion !== undefined) {
    ids = source.readRegion(min, { x: w, y: h, z: d });
    if (ids.length < count)
      throw new RangeError(`computeVoxelLight: readRegion returned ${ids.length} cells, the region needs ${count}`);
  }
  else {
    const read = new Uint32Array(count);
    let i = 0;
    for (let z = 0; z < d; z++) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++)
          read[i++] = source.get(min.x + x, min.y + y, min.z + z);
      }
    }
    ids = read;
  }

  // Rows from `ny` up are open sky; the rows below it are lit by the rules.
  const openFrom = sky === undefined ? Infinity : sky - min.y;
  const ny = Math.max(0, Math.min(h, openFrom));
  const layer = w * h;

  const cost = new Uint8Array(count);
  const block = new Uint8Array(count);
  for (let z = 0; z < d; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < w; x++) {
        const i = x + w * y + layer * z;
        const id = ids[i]!;
        cost[i] = opacity(id);
        block[i] = emission(id);
      }
    }
  }
  spread(block, cost, w, h, d, ny, false);

  const skyValues = new Uint8Array(count);
  if (sky !== undefined && ny > 0 && openFrom <= h) {
    // The row under the open sky takes the full 15 from above.
    const y = ny - 1;
    for (let z = 0; z < d; z++) {
      for (let x = 0; x < w; x++) {
        const i = x + w * y + layer * z;
        skyValues[i] = cost[i] === 0 ? VOXEL_LIGHT_MAX : VOXEL_LIGHT_MAX - cost[i]!;
      }
    }
  }
  if (sky !== undefined)
    spread(skyValues, cost, w, h, d, ny, true);

  for (let z = 0; z < d; z++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = x + w * y + layer * z;
        out[i] = y < ny ? (skyValues[i]! << 4) | block[i]! : VOXEL_LIGHT_MAX << 4;
      }
    }
  }
  return out;
}

/**
 * The light of one lit chunk. `data` holds one byte per cell, `sky << 4 | block`,
 * in the chunk layout of the grid (x fastest, then y, then z): the cell at local
 * `(lx, ly, lz)` is `data[lx + sx * (ly + sy * lz)]`. `version` changes whenever a
 * light cell in or beside the chunk changes (see {@link VoxelLight}). Read `data`,
 * never write it.
 */
export interface VoxelLightChunk {
  /** Chunk coordinates, the grid's. */
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  /** The light of every cell of the chunk. */
  readonly data: Uint8Array;
  /** A number from the store's counter; a higher value means a later change. */
  readonly version: number;
}

type MutableLightChunk = { -readonly [K in keyof VoxelLightChunk]: VoxelLightChunk[K] };

const KEY_BASE = 2 * VOXEL_MAX_CHUNK_COORD + 1;
const KEY_BASE_SQ = KEY_BASE * KEY_BASE;
const SKY_SHIFT = 4;
const OPEN_SKY = VOXEL_LIGHT_MAX << SKY_SHIFT;
/** The direction of each face index; face 3 is straight down. */
const FACES: readonly (readonly [number, number, number])[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const DOWN = 3;

function requireSize(who: string, name: string, value: number): number {
  if (!Number.isInteger(value) || value < 0)
    throw new RangeError(`${who}: region size.${name} must be a non-negative integer, got ${value}`);
  return value;
}

/**
 * The light of a {@link VoxelGrid}'s chunks, kept up to date as blocks change. A
 * chunk is lit by `addChunk` once its cells are in the grid; its light then
 * flows across the borders of the lit chunks around it, and `updateCell`,
 * `updateRegion` and `removeChunk` bring it back in line with the grid.
 *
 * The store always equals {@link computeVoxelLight} over all the lit chunks
 * together, in which a chunk that is not lit passes no light, like a wall. A mesh
 * that reads its chunk plus one cell around it therefore has final light once
 * its neighbouring chunks are lit, and light that came through a chunk fades
 * from its neighbours when the chunk is removed. Light travels at most 14 cells,
 * so with chunks at least 16 cells wide the 8 chunks around a chunk are enough;
 * with chunks stacked up to `sky`, the undimmed sky light also needs every chunk
 * above it, up to `sky`.
 *
 * One byte per cell, `sky << 4 | block`, so a game scales the sky channel for the
 * time of day without relighting. Cells at `y >= sky` read as open sky (`240`)
 * and are never changed: keep every block below `sky`. A cell in a chunk that is
 * not lit reads `0`.
 *
 * Every lit chunk has a `version` from one counter shared by the store, so a
 * chunk removed and added again never repeats one. A pass that changes a light
 * cell (`addChunk`, `removeChunk`, an update) gives new versions, once per pass,
 * to the cell's lit chunk and to every lit chunk whose box, grown by one cell on
 * every side, contains it. A pass that changes nothing gives none.
 *
 * It is a {@link VoxelSource} of packed light, for the meshers' `light` option.
 */
export class VoxelLight implements VoxelSource {
  private readonly buckets: number[][] = [];
  private readonly chunkMap = new Map<number, MutableLightChunk>();
  private counter = 0;
  private readonly emission: (id: number) => number;
  private readonly grid: VoxelGrid;
  private hit: MutableLightChunk | undefined;
  private hitIndex = 0;
  private readonly journal = new Map<MutableLightChunk, Map<number, number>>();
  private journalCells: Map<number, number> | undefined;
  private journalChunk: MutableLightChunk | undefined;
  private last: MutableLightChunk | undefined;
  private readonly opacity: (id: number) => number;
  private readonly rules: VoxelLightOptions;
  private readonly skyRow: number;
  private readonly sx: number;
  private readonly sy: number;
  private readonly sz: number;

  /**
   * @param grid Where the cell ids are read from. The cells of a chunk are written
   * before `addChunk` lights it, and an edit is written before `updateCell` or
   * `updateRegion` is called.
   * @param options The block rules; see {@link VoxelLightOptions}. Each rule is
   * asked once for each distinct id for as long as the store lives, so it must
   * answer the same every time.
   * @throws RangeError for a `sky` that is not an integer.
   */
  constructor(grid: VoxelGrid, options: VoxelLightOptions = {}) {
    if (options.sky !== undefined && !Number.isInteger(options.sky))
      throw new RangeError(`VoxelLight: sky must be an integer, got ${String(options.sky)}`);
    this.grid = grid;
    this.sx = grid.chunkSize.x;
    this.sy = grid.chunkSize.y;
    this.sz = grid.chunkSize.z;
    this.skyRow = options.sky ?? Infinity;
    this.opacity = levelRule('VoxelLight', 'opacity', options.opacity ?? defaultOpacity);
    this.emission = levelRule('VoxelLight', 'emission', options.emission ?? noEmission);
    this.rules = { emission: this.emission, opacity: this.opacity, ...(options.sky === undefined ? {} : { sky: options.sky }) };
    for (let level = 0; level <= VOXEL_LIGHT_MAX; level++)
      this.buckets.push([]);
  }

  /**
   * Lights the chunk at these chunk coordinates from the grid's cells, and merges
   * its light with the lit chunks around it. A chunk missing from the grid lights
   * as all air. On a chunk that is already lit, relights it from the grid, for
   * after its cells were rewritten.
   * @param cx Chunk coordinate on x.
   * @param cy Chunk coordinate on y.
   * @param cz Chunk coordinate on z.
   * @param own The chunk's own light as {@link computeVoxelLight} gives it for the
   * chunk's box alone, when it was computed elsewhere (a worker): saves computing it
   * here. The result is the same without it.
   * @throws RangeError for chunk coordinates beyond the grid's addressable range
   * or an `own` that does not hold one value per cell of a chunk.
   */
  addChunk(cx: number, cy: number, cz: number, own?: ArrayLike<number>): void {
    const key = this.keyOf(cx, cy, cz);
    if (key < 0)
      throw new RangeError(`VoxelLight: chunk (${cx}, ${cy}, ${cz}) is beyond the addressable range`);
    const { sx, sy, sz } = this;
    const count = sx * sy * sz;
    if (own !== undefined && own.length !== count)
      throw new RangeError(`VoxelLight.addChunk: own holds ${own.length} cells, a chunk has ${count}`);
    if (this.chunkMap.has(key)) {
      this.updateRegion({ x: cx * sx, y: cy * sy, z: cz * sz }, { x: sx, y: sy, z: sz });
      return;
    }
    const chunk: MutableLightChunk = { cx: cx + 0, cy: cy + 0, cz: cz + 0, data: new Uint8Array(count), version: 0 };
    if (own === undefined) {
      computeVoxelLight(this.grid, { min: { x: cx * sx, y: cy * sy, z: cz * sz }, size: { x: sx, y: sy, z: sz } }, this.rules, chunk.data);
    }
    else {
      for (let i = 0; i < count; i++)
        chunk.data[i] = own[i]!;
    }
    this.openTheRows(chunk);
    this.chunkMap.set(key, chunk);
    this.last = undefined;
    try {
      const targets = new Set<MutableLightChunk>([chunk]);
      this.collectBorderChanges(chunk, targets);
      for (const shift of this.channels()) {
        this.seedInterface(chunk, shift);
        this.flood(shift);
      }
      this.finish(targets);
    }
    finally {
      this.clearScratch();
    }
  }

  /** The block light, `0` to `15`, of the cell containing this point. */
  block(x: number, y: number, z: number): number {
    return this.get(x, y, z) & VOXEL_LIGHT_MAX;
  }

  /** The channels this store keeps: block light, and sky light when there is a `sky`. */
  private channels(): readonly number[] {
    return this.skyRow === Infinity ? [0] : [0, SKY_SHIFT];
  }

  /** Removes every chunk. Versions keep counting from where they were. */
  clear(): void {
    this.chunkMap.clear();
    this.last = undefined;
  }

  private clearScratch(): void {
    this.journal.clear();
    this.journalChunk = undefined;
    this.journalCells = undefined;
    for (const bucket of this.buckets)
      bucket.length = 0;
  }

  /** Adds the border cells of `chunk` that read differently than when it is not lit, with the chunks that see them. */
  private collectBorderChanges(chunk: MutableLightChunk, into: Set<MutableLightChunk>): void {
    const { sx, sy, sz } = this;
    const data = chunk.data;
    for (let lz = 0; lz < sz; lz++) {
      for (let ly = 0; ly < sy; ly++) {
        const unlit = chunk.cy * sy + ly >= this.skyRow ? OPEN_SKY : 0;
        const edgeRow = ly === 0 || ly === sy - 1 || lz === 0 || lz === sz - 1;
        for (let lx = 0; lx < sx; lx++) {
          if ((edgeRow || lx === 0 || lx === sx - 1) && data[lx + sx * (ly + sy * lz)] !== unlit)
            this.collectTargets(chunk.cx, chunk.cy, chunk.cz, lx, ly, lz, into);
        }
      }
    }
  }

  /** Adds the lit chunks whose box, grown by one cell, holds the cell at local `(lx, ly, lz)` of a chunk. */
  private collectTargets(cx: number, cy: number, cz: number, lx: number, ly: number, lz: number, into: Set<MutableLightChunk>): void {
    const dx1 = lx === this.sx - 1 ? 1 : 0;
    const dy1 = ly === this.sy - 1 ? 1 : 0;
    const dz1 = lz === this.sz - 1 ? 1 : 0;
    for (let dz = lz === 0 ? -1 : 0; dz <= dz1; dz++) {
      for (let dy = ly === 0 ? -1 : 0; dy <= dy1; dy++) {
        for (let dx = lx === 0 ? -1 : 0; dx <= dx1; dx++) {
          const key = this.keyOf(cx + dx, cy + dy, cz + dz);
          const other = key < 0 ? undefined : this.chunkMap.get(key);
          if (other !== undefined)
            into.add(other);
        }
      }
    }
  }

  private enqueue(x: number, y: number, z: number, level: number): void {
    this.buckets[level]!.push(x, y, z);
  }

  /** Gives each chunk in `targets`, and each lit chunk that holds a cell the pass changed, one new version. */
  private finish(targets: Set<MutableLightChunk>): void {
    const { sx, sy } = this;
    for (const [chunk, cells] of this.journal) {
      for (const [index, old] of cells) {
        if (chunk.data[index] === old)
          continue;
        const lx = index % sx;
        const rest = (index - lx) / sx;
        const ly = rest % sy;
        this.collectTargets(chunk.cx, chunk.cy, chunk.cz, lx, ly, (rest - ly) / sy, targets);
      }
    }
    for (const chunk of targets)
      chunk.version = ++this.counter;
  }

  /**
   * Spreads the queued cells of one channel by the rules: each cell is expanded
   * once, at its final level, highest first.
   */
  private flood(shift: number): void {
    for (let level = VOXEL_LIGHT_MAX; level > 0; level--) {
      const bucket = this.buckets[level]!;
      // A level-15 bucket can grow while it is walked (the undimmed step down).
      for (let k = 0; k < bucket.length; k += 3) {
        const x = bucket[k]!;
        const y = bucket[k + 1]!;
        const z = bucket[k + 2]!;
        if (!this.locate(x, y, z) || ((this.hit!.data[this.hitIndex]! >> shift) & VOXEL_LIGHT_MAX) !== level)
          continue;
        for (let face = 0; face < 6; face++) {
          const [dx, dy, dz] = FACES[face]!;
          const nx = x + dx;
          const ny = y + dy;
          const nz = z + dz;
          if (!this.locate(nx, ny, nz))
            continue;
          const cost = this.opacity(this.grid.get(nx, ny, nz));
          const next = shift === SKY_SHIFT && face === DOWN && level === VOXEL_LIGHT_MAX && cost === 0 ? level : level - Math.max(1, cost);
          const chunk = this.hit!;
          const index = this.hitIndex;
          if (next > ((chunk.data[index]! >> shift) & VOXEL_LIGHT_MAX)) {
            this.put(chunk, index, shift, next);
            this.enqueue(nx, ny, nz, next);
          }
        }
      }
      bucket.length = 0;
    }
  }

  /**
   * The packed light of a cell: `sky << 4 | block`. A cell at `y >= sky` is open
   * sky (`240`), and one in a chunk that is not lit is `0`.
   */
  get(x: number, y: number, z: number): number {
    x = Math.floor(x);
    y = Math.floor(y);
    z = Math.floor(z);
    if (y >= this.skyRow)
      return OPEN_SKY;
    return this.locate(x, y, z) ? this.hit!.data[this.hitIndex]! : 0;
  }

  /** The light chunk at these chunk coordinates, or `undefined` when it is not lit. */
  getChunk(cx: number, cy: number, cz: number): VoxelLightChunk | undefined {
    const key = this.keyOf(cx, cy, cz);
    return key < 0 ? undefined : this.chunkMap.get(key);
  }

  /** Whether the chunk at these chunk coordinates is lit. */
  isLit(cx: number, cy: number, cz: number): boolean {
    const key = this.keyOf(cx, cy, cz);
    return key >= 0 && this.chunkMap.has(key);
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

  /**
   * Finds the stored cell at integer coordinates: sets `hit` and `hitIndex` and
   * returns `true`, or returns `false` when its chunk is not lit or the cell is at
   * or above `sky`. Light does not spread through either.
   */
  private locate(x: number, y: number, z: number): boolean {
    if (y >= this.skyRow)
      return false;
    const { sx, sy, sz } = this;
    const cx = Math.floor(x / sx);
    const cy = Math.floor(y / sy);
    const cz = Math.floor(z / sz);
    let chunk = this.last;
    if (chunk === undefined || chunk.cx !== cx || chunk.cy !== cy || chunk.cz !== cz) {
      const key = this.keyOf(cx, cy, cz);
      chunk = key < 0 ? undefined : this.chunkMap.get(key);
      if (chunk === undefined)
        return false;
      this.last = chunk;
    }
    this.hit = chunk;
    this.hitIndex = (x - cx * sx) + sx * ((y - cy * sy) + sy * (z - cz * sz));
    return true;
  }

  /** Writes the rows of a chunk at or above `sky` as open sky, whatever they held. */
  private openTheRows(chunk: MutableLightChunk): void {
    const { sx, sy, sz } = this;
    for (let ly = 0; ly < sy; ly++) {
      if (chunk.cy * sy + ly < this.skyRow)
        continue;
      for (let lz = 0; lz < sz; lz++)
        chunk.data.fill(OPEN_SKY, sx * (ly + sy * lz), sx * (ly + sy * lz + 1));
    }
  }

  /** Writes one channel of a stored cell, noting its first value in this pass. */
  private put(chunk: MutableLightChunk, index: number, shift: number, level: number): void {
    const old = chunk.data[index]!;
    if (this.journalChunk !== chunk) {
      let cells = this.journal.get(chunk);
      if (cells === undefined) {
        cells = new Map();
        this.journal.set(chunk, cells);
      }
      this.journalChunk = chunk;
      this.journalCells = cells;
    }
    if (!this.journalCells!.has(index))
      this.journalCells!.set(index, old);
    chunk.data[index] = (old & ~(VOXEL_LIGHT_MAX << shift)) | (level << shift);
  }

  /**
   * The packed light of the box `[min, min + size)`, x fastest, then y, then z,
   * read as {@link get} reads a cell.
   * @param min The minimum corner of the box, in cells.
   * @param size The box's extent in cells on each axis.
   * @param out Reused when given; its first `size.x * size.y * size.z` bytes are
   * written. Otherwise a new `Uint8Array` is returned.
   * @throws RangeError when `size` is not non-negative integers or `out` is too short.
   */
  readRegion(min: Vec3, size: Vec3, out?: Uint8Array): Uint8Array {
    const w = requireSize('VoxelLight.readRegion', 'x', size.x);
    const h = requireSize('VoxelLight.readRegion', 'y', size.y);
    const d = requireSize('VoxelLight.readRegion', 'z', size.z);
    const count = w * h * d;
    if (out === undefined)
      out = new Uint8Array(count);
    else if (out.length < count)
      throw new RangeError(`VoxelLight.readRegion: out holds ${out.length} cells, the region needs ${count}`);
    out.fill(0, 0, count);
    if (count === 0)
      return out;
    const x0 = Math.floor(min.x);
    const y0 = Math.floor(min.y);
    const z0 = Math.floor(min.z);
    for (let z = 0; z < d; z++) {
      for (let y = Math.max(0, this.skyRow - y0); y < h; y++)
        out.fill(OPEN_SKY, w * (y + h * z), w * (y + h * z + 1));
    }
    const { sx, sy, sz } = this;
    for (let cz = Math.floor(z0 / sz); cz <= Math.floor((z0 + d - 1) / sz); cz++) {
      for (let cy = Math.floor(y0 / sy); cy <= Math.floor((y0 + h - 1) / sy); cy++) {
        for (let cx = Math.floor(x0 / sx); cx <= Math.floor((x0 + w - 1) / sx); cx++) {
          const key = this.keyOf(cx, cy, cz);
          const chunk = key < 0 ? undefined : this.chunkMap.get(key);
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
              const from = (ax0 - cx * sx) + sx * ((y - cy * sy) + sy * (z - cz * sz));
              out.set(chunk.data.subarray(from, from + (ax1 - ax0)), (ax0 - x0) + w * ((y - y0) + h * (z - z0)));
            }
          }
        }
      }
    }
    return out;
  }

  /**
   * Brings one channel back in line after cells were edited or a chunk removed:
   * first the light that came through them is taken away, then the cells are
   * reset to their own seeds and the light flows back in from what is left.
   * `edited` holds `x, y, z` triples already in lit chunks; `removed` holds
   * `x, y, z, level` quads of cells that held `level` and no longer count.
   */
  private relight(shift: number, edited: readonly number[], removed: readonly number[]): void {
    const queue = [...removed];
    const touched: number[] = [];
    for (let i = 0; i < edited.length; i += 3) {
      const x = edited[i]!;
      const y = edited[i + 1]!;
      const z = edited[i + 2]!;
      if (!this.locate(x, y, z))
        continue;
      const chunk = this.hit!;
      const index = this.hitIndex;
      const old = (chunk.data[index]! >> shift) & VOXEL_LIGHT_MAX;
      touched.push(x, y, z);
      if (old > 0) {
        this.put(chunk, index, shift, 0);
        queue.push(x, y, z, old);
      }
    }
    // Removal: a neighbour dimmer than the removed cell may have drawn its light
    // from it (so may the 15 right under a removed 15 of sky) and goes too; a
    // brighter or equal one stands on its own and refills.
    for (let head = 0; head < queue.length; head += 4) {
      const x = queue[head]!;
      const y = queue[head + 1]!;
      const z = queue[head + 2]!;
      const level = queue[head + 3]!;
      for (let face = 0; face < 6; face++) {
        const [dx, dy, dz] = FACES[face]!;
        const nx = x + dx;
        const ny = y + dy;
        const nz = z + dz;
        if (!this.locate(nx, ny, nz))
          continue;
        const chunk = this.hit!;
        const index = this.hitIndex;
        const around = (chunk.data[index]! >> shift) & VOXEL_LIGHT_MAX;
        if (around === 0)
          continue;
        if (around < level || (shift === SKY_SHIFT && face === DOWN && level === VOXEL_LIGHT_MAX && around === VOXEL_LIGHT_MAX)) {
          this.put(chunk, index, shift, 0);
          queue.push(nx, ny, nz, around);
          touched.push(nx, ny, nz);
        }
        else {
          this.enqueue(nx, ny, nz, around);
        }
      }
    }
    for (let i = 0; i < touched.length; i += 3) {
      const x = touched[i]!;
      const y = touched[i + 1]!;
      const z = touched[i + 2]!;
      const seed = this.seed(x, y, z, shift);
      if (seed > 0 && this.locate(x, y, z)) {
        this.put(this.hit!, this.hitIndex, shift, seed);
        this.enqueue(x, y, z, seed);
      }
    }
    for (let i = 0; i < edited.length; i += 3) {
      for (let face = 0; face < 6; face++) {
        const [dx, dy, dz] = FACES[face]!;
        const nx = edited[i]! + dx;
        const ny = edited[i + 1]! + dy;
        const nz = edited[i + 2]! + dz;
        if (!this.locate(nx, ny, nz))
          continue;
        const level = (this.hit!.data[this.hitIndex]! >> shift) & VOXEL_LIGHT_MAX;
        if (level > 0)
          this.enqueue(nx, ny, nz, level);
      }
    }
    this.flood(shift);
  }

  /**
   * Takes a lit chunk's light away, and with it what its neighbours had received
   * through it. Needs no cells, so it may come before or after the grid deletes the
   * chunk.
   * @returns whether the chunk was lit.
   */
  removeChunk(cx: number, cy: number, cz: number): boolean {
    const key = this.keyOf(cx, cy, cz);
    const chunk = key < 0 ? undefined : this.chunkMap.get(key);
    if (chunk === undefined)
      return false;
    this.chunkMap.delete(key);
    this.last = undefined;
    const { sx, sy, sz } = this;
    try {
      const targets = new Set<MutableLightChunk>();
      this.collectBorderChanges(chunk, targets);
      for (const shift of this.channels()) {
        const removed: number[] = [];
        for (let lz = 0; lz < sz; lz++) {
          for (let ly = 0; ly < sy; ly++) {
            const y = cy * sy + ly;
            if (y >= this.skyRow)
              break;
            const edgeRow = ly === 0 || ly === sy - 1 || lz === 0 || lz === sz - 1;
            for (let lx = 0; lx < sx; lx++) {
              const level = (chunk.data[lx + sx * (ly + sy * lz)]! >> shift) & VOXEL_LIGHT_MAX;
              if (level > 0 && (edgeRow || lx === 0 || lx === sx - 1))
                removed.push(cx * sx + lx, y, cz * sz + lz, level);
            }
          }
        }
        this.relight(shift, [], removed);
      }
      this.finish(targets);
    }
    finally {
      this.clearScratch();
    }
    return true;
  }

  /** What a cell gives off by itself: its emission, or the sky light the open sky above gives the top row. */
  private seed(x: number, y: number, z: number, shift: number): number {
    const id = this.grid.get(x, y, z);
    if (shift !== SKY_SHIFT)
      return this.emission(id);
    if (y + 1 < this.skyRow)
      return 0;
    const cost = this.opacity(id);
    return cost === 0 ? VOXEL_LIGHT_MAX : VOXEL_LIGHT_MAX - cost;
  }

  /** Queues the lit cells on both sides of each face of a new chunk, for the flood to carry across. */
  private seedInterface(chunk: MutableLightChunk, shift: number): void {
    const { sx, sy, sz } = this;
    const ox = chunk.cx * sx;
    const oy = chunk.cy * sy;
    const oz = chunk.cz * sz;
    for (let lz = 0; lz < sz; lz++) {
      for (let ly = 0; ly < sy; ly++) {
        const y = oy + ly;
        if (y >= this.skyRow)
          break;
        for (let lx = 0; lx < sx; lx++) {
          const own = (chunk.data[lx + sx * (ly + sy * lz)]! >> shift) & VOXEL_LIGHT_MAX;
          let queued = false;
          for (const [dx, dy, dz] of FACES) {
            const nlx = lx + dx;
            const nly = ly + dy;
            const nlz = lz + dz;
            if (nlx >= 0 && nlx < sx && nly >= 0 && nly < sy && nlz >= 0 && nlz < sz)
              continue;
            if (own > 0 && !queued) {
              this.enqueue(ox + lx, y, oz + lz, own);
              queued = true;
            }
            if (!this.locate(ox + nlx, y + dy, oz + nlz))
              continue;
            const level = (this.hit!.data[this.hitIndex]! >> shift) & VOXEL_LIGHT_MAX;
            if (level > 0)
              this.enqueue(ox + nlx, y + dy, oz + nlz, level);
          }
        }
      }
    }
  }

  /** The sky light, `0` to `15`, of the cell containing this point. */
  sky(x: number, y: number, z: number): number {
    return this.get(x, y, z) >> SKY_SHIFT;
  }

  /** One pass over edited cells: `x, y, z` triples in lit chunks. */
  private update(edited: readonly number[], withSky: boolean, withBlock: boolean): void {
    if (edited.length === 0)
      return;
    // Ask the rules for the edited cells' ids before the first write: a rule that
    // answers badly for a new id then throws with the store still in line.
    for (let i = 0; i < edited.length; i += 3) {
      const id = this.grid.get(edited[i]!, edited[i + 1]!, edited[i + 2]!);
      this.opacity(id);
      this.emission(id);
    }
    try {
      if (withBlock)
        this.relight(0, edited, []);
      if (withSky)
        this.relight(SKY_SHIFT, edited, []);
      this.finish(new Set());
    }
    finally {
      this.clearScratch();
    }
  }

  /**
   * Brings the light back in line with the grid after one cell was written. Does
   * nothing for a cell in a chunk that is not lit or at or above `sky`.
   * @param x The cell's x; a fraction addresses the cell that contains it.
   * @param y The cell's y.
   * @param z The cell's z.
   * @param previousId The id the cell held before, when known: a rule that does not
   * differ between it and the new id is not worked out again (sky light when
   * their opacity is the same, block light when their opacity and emission are).
   */
  updateCell(x: number, y: number, z: number, previousId?: number): void {
    x = Math.floor(x);
    y = Math.floor(y);
    z = Math.floor(z);
    if (!this.locate(x, y, z))
      return;
    let withSky = this.skyRow !== Infinity;
    let withBlock = true;
    if (previousId !== undefined) {
      const id = this.grid.get(x, y, z);
      if (this.opacity(previousId) === this.opacity(id)) {
        withSky = false;
        withBlock = this.emission(previousId) !== this.emission(id);
      }
    }
    if (withSky || withBlock)
      this.update([x, y, z], withSky, withBlock);
  }

  /**
   * Brings the light back in line with the grid after the box `[min, min + size)`
   * was written. The cells in chunks that are not lit, and at or above `sky`, are
   * left out.
   * @throws RangeError when `size` is not non-negative integers.
   */
  updateRegion(min: Vec3, size: Vec3): void {
    const w = requireSize('VoxelLight.updateRegion', 'x', size.x);
    const h = requireSize('VoxelLight.updateRegion', 'y', size.y);
    const d = requireSize('VoxelLight.updateRegion', 'z', size.z);
    const x0 = Math.floor(min.x);
    const y0 = Math.floor(min.y);
    const z0 = Math.floor(min.z);
    const { sx, sy, sz } = this;
    const edited: number[] = [];
    for (const chunk of this.chunkMap.values()) {
      const ax0 = Math.max(x0, chunk.cx * sx);
      const ax1 = Math.min(x0 + w, chunk.cx * sx + sx);
      const ay0 = Math.max(y0, chunk.cy * sy);
      const ay1 = Math.min(y0 + h, chunk.cy * sy + sy, this.skyRow);
      const az0 = Math.max(z0, chunk.cz * sz);
      const az1 = Math.min(z0 + d, chunk.cz * sz + sz);
      for (let z = az0; z < az1; z++) {
        for (let y = ay0; y < ay1; y++) {
          for (let x = ax0; x < ax1; x++)
            edited.push(x, y, z);
        }
      }
    }
    this.update(edited, this.skyRow !== Infinity, true);
  }
}
