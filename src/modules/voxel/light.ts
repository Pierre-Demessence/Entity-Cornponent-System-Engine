import type { VoxelRegion, VoxelSource } from './mesher';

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
function levelRule(name: string, rule: (id: number) => number): (id: number) => number {
  const known = new Map<number, number>();
  return (id) => {
    let level = known.get(id);
    if (level === undefined) {
      level = rule(id);
      if (!Number.isInteger(level) || level < 0 || level > VOXEL_LIGHT_MAX)
        throw new RangeError(`computeVoxelLight: ${name}(${id}) returned ${String(level)}, not an integer from 0 to ${VOXEL_LIGHT_MAX}`);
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

  const opacity = levelRule('opacity', options.opacity ?? defaultOpacity);
  const emission = levelRule('emission', options.emission ?? noEmission);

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
