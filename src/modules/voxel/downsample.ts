import type { Vec3 } from '../math';
import type { VoxelRegion, VoxelSource, VoxelVisibility } from './mesher';
import type { VoxelData } from './voxel-grid';

/** The highest `level` {@link downsampleVoxels} accepts: a cell 65,536 cells wide. */
const MAX_LEVEL = 16;

function requireSize(what: string, size: Vec3): { d: number; h: number; w: number } {
  const { x: w, y: h, z: d } = size;
  if (!Number.isInteger(w) || !Number.isInteger(h) || !Number.isInteger(d) || w < 0 || h < 0 || d < 0)
    throw new RangeError(`${what}: size must be non-negative integers, got (${w}, ${h}, ${d})`);
  return { d, h, w };
}

function floorMin(what: string, min: Vec3): Vec3 {
  const out = { x: Math.floor(min.x), y: Math.floor(min.y), z: Math.floor(min.z) };
  if (!Number.isFinite(out.x) || !Number.isFinite(out.y) || !Number.isFinite(out.z))
    throw new RangeError(`${what}: min must be finite`);
  return out;
}

/**
 * A {@link VoxelSource} over an array laid out as {@link VoxelGrid.readRegion}
 * returns it: the box `[min, min + size)`, x fastest, then y, then z. Every cell
 * outside the box reads as `0`.
 *
 * @param data The ids; the array is read on demand, not copied.
 * @param min The minimum corner of the box, in cells. A fraction is floored.
 * @param size The box's extent in cells on each axis.
 * @throws RangeError for a `size` that is not non-negative integers, a non-finite
 * `min`, or a `data` shorter than the box.
 */
export function voxelArraySource(data: ArrayLike<number>, min: Vec3, size: Vec3): VoxelSource {
  const { d, h, w } = requireSize('voxelArraySource', size);
  const origin = floorMin('voxelArraySource', min);
  if (data.length < w * h * d)
    throw new RangeError(`voxelArraySource: data holds ${data.length} cells, the box needs ${w * h * d}`);
  return {
    get(x, y, z) {
      const lx = Math.floor(x) - origin.x;
      const ly = Math.floor(y) - origin.y;
      const lz = Math.floor(z) - origin.z;
      // Written as "inside" so a NaN coordinate fails every comparison and reads as outside.
      if (!(lx >= 0 && ly >= 0 && lz >= 0 && lx < w && ly < h && lz < d))
        return 0;
      return data[lx + w * (ly + h * lz)]!;
    },
    readRegion(from, extent) {
      const rw = extent.x;
      const rh = extent.y;
      const rd = extent.z;
      const out = new Uint32Array(rw * rh * rd);
      const x0 = Math.floor(from.x);
      const y0 = Math.floor(from.y);
      const z0 = Math.floor(from.z);
      const ax0 = Math.max(x0, origin.x);
      const ax1 = Math.min(x0 + rw, origin.x + w);
      for (let z = Math.max(z0, origin.z); z < Math.min(z0 + rd, origin.z + d); z++) {
        for (let y = Math.max(y0, origin.y); y < Math.min(y0 + rh, origin.y + h); y++) {
          let src = (ax0 - origin.x) + w * ((y - origin.y) + h * (z - origin.z));
          let dst = (ax0 - x0) + rw * ((y - y0) + rh * (z - z0));
          for (let x = ax0; x < ax1; x++)
            out[dst++] = data[src++]!;
        }
      }
      return out;
    },
  };
}

/** Options of {@link downsampleVoxels}. */
export interface VoxelDownsampleOptions {
  /**
   * Reused as the result when given: its first `ceil(size / 2^level)` cells per
   * axis are written, and it must be long enough and hold the ids (a `Uint8Array`
   * truncates an id above 255). Otherwise a new `Uint32Array` is returned.
   */
  out?: VoxelData;
  /**
   * How an id looks (default: `0` is empty, any other id is not). Only empty or not
   * matters, so `'translucent'` counts as not empty. Id `0` is always empty.
   */
  visibility?: (id: number) => VoxelVisibility;
}

const nonZero = (id: number): boolean => id !== 0;

const upperIds = [0, 0, 0, 0];
const lowerIds = [0, 0, 0, 0];

/** Halves a `w × h × d` array into `ceil(w / 2) × ceil(h / 2) × ceil(d / 2)`; `0` is empty. */
function halve(
  src: ArrayLike<number>,
  w: number,
  h: number,
  d: number,
  dst: VoxelData,
  solid: (id: number) => boolean,
): void {
  const nw = Math.ceil(w / 2);
  const nh = Math.ceil(h / 2);
  const nd = Math.ceil(d / 2);
  let to = 0;
  for (let oz = 0; oz < nd; oz++) {
    const z0 = oz * 2;
    const z1 = Math.min(z0 + 2, d);
    for (let oy = 0; oy < nh; oy++) {
      const y0 = oy * 2;
      const y1 = Math.min(y0 + 2, h);
      for (let ox = 0; ox < nw; ox++) {
        const x0 = ox * 2;
        const x1 = Math.min(x0 + 2, w);
        let filled = 0;
        let upper = 0;
        let lower = 0;
        for (let z = z0; z < z1; z++) {
          for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
              const id = src[x + w * (y + h * z)]!;
              if (!solid(id))
                continue;
              filled++;
              if (y === y0)
                lowerIds[lower++] = id;
              else
                upperIds[upper++] = id;
            }
          }
        }
        if (filled * 2 < (x1 - x0) * (y1 - y0) * (z1 - z0)) {
          dst[to++] = 0;
          continue;
        }
        // The block seen from above wins; the lower layer only speaks for a group whose upper layer is empty.
        const ids = upper > 0 ? upperIds : lowerIds;
        const n = upper > 0 ? upper : lower;
        let best = ids[0]!;
        let bestCount = 0;
        for (let i = 0; i < n; i++) {
          const id = ids[i]!;
          let count = 0;
          for (let j = 0; j < n; j++) {
            if (ids[j] === id)
              count++;
          }
          if (count > bestCount || (count === bestCount && id < best)) {
            best = id;
            bestCount = count;
          }
        }
        dst[to++] = best;
      }
    }
  }
}

function readSource(source: VoxelSource, min: Vec3, w: number, h: number, d: number): ArrayLike<number> {
  const count = w * h * d;
  if (source.readRegion !== undefined) {
    const ids = source.readRegion(min, { x: w, y: h, z: d });
    if (ids.length !== count)
      throw new RangeError(`downsampleVoxels: readRegion returned ${ids.length} cells, the region needs ${count}`);
    return ids;
  }
  const ids = new Uint32Array(count);
  let i = 0;
  for (let z = 0; z < d; z++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++)
        ids[i++] = source.get(min.x + x, min.y + y, min.z + z);
    }
  }
  return ids;
}

function solidTest(visibility: ((id: number) => VoxelVisibility) | undefined): (id: number) => boolean {
  if (visibility === undefined)
    return id => id !== 0;
  const known = new Map<number, boolean>();
  return (id) => {
    if (id === 0)
      return false;
    let solid = known.get(id);
    if (solid === undefined) {
      const result = visibility(id);
      if (result !== 'empty' && result !== 'translucent' && result !== 'opaque')
        throw new RangeError(`downsampleVoxels: visibility(${id}) returned ${String(result)}, not 'empty', 'translucent' or 'opaque'`);
      solid = result !== 'empty';
      known.set(id, solid);
    }
    return solid;
  };
}

/**
 * Shrinks a region of cells to `2^level` times coarser cells: the ids of the
 * region at a resolution where one cell stands for `2^level` cells per axis, as a
 * level of detail for far terrain. The result is laid out as
 * {@link VoxelGrid.readRegion} returns it (x fastest, then y, then z) and holds
 * `ceil(size / 2^level)` cells per axis; it is built by `level` halvings.
 *
 * A halving merges each 2 × 2 × 2 group of cells (fewer on an odd edge). The group
 * is empty when fewer than half of its cells are non-empty, so a surface keeps its
 * average height instead of rising by up to `2^level - 1` cells; a feature thinner
 * than half a coarse cell vanishes. Otherwise it takes the most common non-empty
 * id of its upper layer (the larger `y`), or of its lower layer when the upper one
 * has none, so a grass block over dirt shows as grass; ties go to the smaller id.
 * Level `0` is a copy. Empty cells read `0`, and translucent ids count as
 * non-empty.
 *
 * @param source Where the ids come from; a `readRegion` is used when it has one.
 * @param region The cells to shrink; `region.min` is floored.
 * @param level The number of halvings: an integer from `0` to `16`.
 * @throws RangeError for a `level` that is not an integer from `0` to `16`, a
 * `region.size` that is not non-negative integers, a non-finite `region.min`, an
 * `out` that is too short, or a `visibility` that returns something else than
 * `'empty'`, `'translucent'` or `'opaque'`.
 */
export function downsampleVoxels(
  source: VoxelSource,
  region: VoxelRegion,
  level: number,
  options: VoxelDownsampleOptions = {},
): VoxelData {
  if (!Number.isInteger(level) || level < 0 || level > MAX_LEVEL)
    throw new RangeError(`downsampleVoxels: level must be an integer from 0 to ${MAX_LEVEL}, got ${level}`);
  const { d, h, w } = requireSize('downsampleVoxels', region.size);
  const min = floorMin('downsampleVoxels', region.min);
  const scale = 2 ** level;
  const rw = Math.ceil(w / scale);
  const rh = Math.ceil(h / scale);
  const rd = Math.ceil(d / scale);
  const count = rw * rh * rd;
  let out = options.out;
  if (out === undefined)
    out = new Uint32Array(count);
  else if (out.length < count)
    throw new RangeError(`downsampleVoxels: out holds ${out.length} cells, the result needs ${count}`);
  if (count === 0)
    return out;

  const solid = solidTest(options.visibility);
  let cells = readSource(source, min, w, h, d);
  if (level === 0) {
    for (let i = 0; i < count; i++)
      out[i] = cells[i]!;
    return out;
  }
  let cw = w;
  let ch = h;
  let cd = d;
  for (let step = 0; step < level; step++) {
    const nw = Math.ceil(cw / 2);
    const nh = Math.ceil(ch / 2);
    const nd = Math.ceil(cd / 2);
    const target = step === level - 1 ? out : new Uint32Array(nw * nh * nd);
    halve(cells, cw, ch, cd, target, step === 0 ? solid : nonZero);
    cells = target;
    cw = nw;
    ch = nh;
    cd = nd;
  }
  return out;
}
