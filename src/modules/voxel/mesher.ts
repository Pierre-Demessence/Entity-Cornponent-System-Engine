import type { Vec3 } from '../math';

/**
 * The six faces of a cell, in the order a {@link VoxelQuads} stores them and
 * {@link VOXEL_FACE_NORMALS} lists their normals.
 */
export const VoxelFace = {
  NegX: 1,
  NegY: 3,
  NegZ: 5,
  PosX: 0,
  PosY: 2,
  PosZ: 4,
} as const;

/** One of the six {@link VoxelFace} values. */
export type VoxelFace = (typeof VoxelFace)[keyof typeof VoxelFace];

/** The unit normal of each {@link VoxelFace}, indexed by face. */
export const VOXEL_FACE_NORMALS: readonly Readonly<Vec3>[] = Object.freeze([
  Object.freeze({ x: 1, y: 0, z: 0 }),
  Object.freeze({ x: -1, y: 0, z: 0 }),
  Object.freeze({ x: 0, y: 1, z: 0 }),
  Object.freeze({ x: 0, y: -1, z: 0 }),
  Object.freeze({ x: 0, y: 0, z: 1 }),
  Object.freeze({ x: 0, y: 0, z: -1 }),
]);

/** How a block id looks to the meshers: nothing, see-through, or hiding what is behind it. */
export type VoxelVisibility = 'empty' | 'opaque' | 'translucent';

/**
 * Where a mesher reads cell ids from. A {@link VoxelGrid} fits as is.
 * `readRegion` is optional: when present it is called once for the region and a
 * one-cell border around it, and `get` is not used.
 */
export interface VoxelSource {
  /** The id at a cell, `0` for an empty one. */
  get: (x: number, y: number, z: number) => number;
  /** The ids of the box `[min, min + size)`, x fastest, then y, then z. */
  readRegion?: (min: Vec3, size: Vec3) => ArrayLike<number>;
}

/** The box of cells a mesher turns into quads: `[min, min + size)`, integers. */
export interface VoxelRegion {
  /** Minimum corner, in cells. A fraction is floored. */
  min: Vec3;
  /** Extent in cells on each axis: non-negative integers. */
  size: Vec3;
}

/** Options shared by {@link meshVisibleFaces} and {@link meshGreedyQuads}. */
export interface VoxelMeshOptions {
  /**
   * Record per-vertex ambient occlusion (default `false`): each vertex of a quad
   * gets `0` (open) to `3` (fully occluded) from the opaque cells beside it.
   */
  ambientOcclusion?: boolean;
  /**
   * Sides of the region whose border reads as empty, whatever the source holds
   * there (default none): the one-cell slab beyond each listed side, its edge and
   * corner cells included. The region's cells along such a side draw their faces
   * toward it, and ambient occlusion treats it as open. Use it for a region beside
   * a coarser level of detail, so the surface it ends in is closed by walls.
   */
  emptySides?: readonly VoxelFace[];
  /**
   * Light to record per quad vertex: a source of packed light bytes, `sky << 4 |
   * block`, such as a `VoxelLight`, or an array `computeVoxelLight` filled read
   * through `voxelArraySource`. It is read over the region and a one-cell border
   * like the ids. Without it the quads carry no `light`.
   */
  light?: VoxelSource;
  /**
   * Whether a vertex's light averages the cells around it (default `true`): the
   * face's front cell, its two side cells and the corner cell on the layer the face
   * looks into, skipping the opaque ones. With `false` all four vertices of a face
   * take the front cell's light. Used only with `light`.
   */
  smoothLight?: boolean;
  /**
   * How an id looks (default: `0` is empty, any other id opaque). Called once per
   * distinct id in the region and its border, not once per cell.
   */
  visibility?: (id: number) => VoxelVisibility;
}

/**
 * Flat, typed-array quads: quad `q` is `face[q]`, `id[q]`, `origin[3q…3q+2]`,
 * `size[2q…2q+1]`, `ao[4q…4q+3]` and, when present, `light[8q…8q+7]`. The arrays hold exactly `count` entries per
 * quad, and only the first `count` quads of a longer, hand-built set are read.
 *
 * A quad lies on one face plane of the cell. For a face along axis `a` (x, y, z =
 * 0, 1, 2) its in-plane axes are `u = (a + 1) % 3` and `v = (a + 2) % 3`, so
 * `u × v` points along `+a`. `origin` is the quad's corner nearest the region's
 * minimum corner, in region-local cells: the first cell's coordinate on the
 * in-plane axes, and on the face's own axis the plane the face lies on (the cell's
 * coordinate plus one for a positive face, the cell's coordinate for a negative
 * one). `size` is the extent along `u` then `v`, in cells.
 *
 * The four vertices run counter-clockwise seen from outside, starting at
 * `origin`: for a positive face `origin`, `+u`, `+u+v`, `+v`; for a negative face
 * `origin`, `+v`, `+u+v`, `+u`. `ao` follows that order.
 */
export interface VoxelQuads {
  /** The cell id each quad shows. */
  id: Uint32Array;
  /**
   * Whether `ao` holds real occlusion. When `false` every value is `0` and
   * {@link voxelQuadsToMesh} adds no `occlusion` attribute.
   */
  ambientOcclusion: boolean;
  /** Per vertex, four per quad: `0` (open) to `3` (fully occluded). */
  ao: Uint8Array;
  /** How many quads the arrays describe. */
  count: number;
  /** The {@link VoxelFace} of each quad. */
  face: Uint8Array;
  /**
   * Per vertex, two bytes: sky light, then block light, in sixteenths of a level
   * (`0…240`; a level is `value / 16`), eight per quad in vertex order. Present
   * only when the quads were meshed with `light`.
   */
  light?: Uint8Array;
  /** The region's minimum corner in world cells: add it to a region-local `origin` for world cells. */
  min: Vec3;
  /** Region-local origin per quad, three per quad: x, y, z. */
  origin: Int32Array;
  /** Per quad, two: the extent along `u` and along `v`, in cells. */
  size: Int32Array;
}

const NONE = -1;
const UNKNOWN_CACHE = 65536;

/** Growable quad storage; `finish` trims it to the exact length. */
class QuadBuffer {
  id: Uint32Array;
  ao: Uint8Array;
  capacity: number;
  count = 0;
  face: Uint8Array;
  light: Uint8Array | undefined;
  origin: Int32Array;
  size: Int32Array;

  constructor(capacity: number, withLight: boolean) {
    this.capacity = capacity;
    this.light = withLight ? new Uint8Array(capacity * 8) : undefined;
    this.face = new Uint8Array(capacity);
    this.id = new Uint32Array(capacity);
    this.origin = new Int32Array(capacity * 3);
    this.size = new Int32Array(capacity * 2);
    this.ao = new Uint8Array(capacity * 4);
  }

  finish(min: Vec3, ambientOcclusion: boolean): VoxelQuads {
    const n = this.count;
    const quads: VoxelQuads = {
      id: this.id.slice(0, n),
      ambientOcclusion,
      ao: this.ao.slice(0, n * 4),
      count: n,
      face: this.face.slice(0, n),
      min,
      origin: this.origin.slice(0, n * 3),
      size: this.size.slice(0, n * 2),
    };
    if (this.light !== undefined)
      quads.light = this.light.slice(0, n * 8);
    return quads;
  }

  private grow(): void {
    const capacity = this.capacity * 2;
    const face = new Uint8Array(capacity);
    face.set(this.face);
    const id = new Uint32Array(capacity);
    id.set(this.id);
    const origin = new Int32Array(capacity * 3);
    origin.set(this.origin);
    const size = new Int32Array(capacity * 2);
    size.set(this.size);
    const ao = new Uint8Array(capacity * 4);
    ao.set(this.ao);
    if (this.light !== undefined) {
      const light = new Uint8Array(capacity * 8);
      light.set(this.light);
      this.light = light;
    }
    this.capacity = capacity;
    this.face = face;
    this.id = id;
    this.origin = origin;
    this.size = size;
    this.ao = ao;
  }

  /** `ao` is four 2-bit values packed low to high, one per vertex; `light` is the quad's eight light bytes, when it carries light. */
  push(face: number, id: number, ox: number, oy: number, oz: number, w: number, h: number, ao: number, light?: Uint8Array): void {
    if (this.count === this.capacity)
      this.grow();
    const q = this.count++;
    this.face[q] = face;
    this.id[q] = id;
    const o = q * 3;
    this.origin[o] = ox;
    this.origin[o + 1] = oy;
    this.origin[o + 2] = oz;
    this.size[q * 2] = w;
    this.size[q * 2 + 1] = h;
    const a = q * 4;
    this.ao[a] = ao & 3;
    this.ao[a + 1] = (ao >> 2) & 3;
    this.ao[a + 2] = (ao >> 4) & 3;
    this.ao[a + 3] = (ao >> 6) & 3;
    if (this.light !== undefined && light !== undefined)
      this.light.set(light, q * 8);
  }
}

function requireRegion(region: VoxelRegion): { d: number; h: number; min: Vec3; w: number } {
  const min = { x: Math.floor(region.min.x), y: Math.floor(region.min.y), z: Math.floor(region.min.z) };
  if (!Number.isFinite(min.x) || !Number.isFinite(min.y) || !Number.isFinite(min.z))
    throw new RangeError('voxel mesher: region.min must be finite');
  const { x: w, y: h, z: d } = region.size;
  if (!Number.isInteger(w) || !Number.isInteger(h) || !Number.isInteger(d) || w < 0 || h < 0 || d < 0)
    throw new RangeError(`voxel mesher: region.size must be non-negative integers, got (${w}, ${h}, ${d})`);
  return { d, h, min, w };
}

function resolveVisibility(visibility: (id: number) => VoxelVisibility, id: number): number {
  const result = visibility(id);
  switch (result) {
    case 'empty': return 0;
    case 'translucent': return 1;
    case 'opaque': return 2;
    default: throw new RangeError(`voxel mesher: visibility(${id}) returned ${String(result)}, not 'empty', 'translucent' or 'opaque'`);
  }
}

/** The listed sides as a bit mask by {@link VoxelFace} value; throws on anything that is not a face. */
function emptySidesMask(sides: readonly VoxelFace[] | undefined): number {
  let mask = 0;
  if (sides === undefined)
    return mask;
  for (const side of sides) {
    if (!Number.isInteger(side) || side < 0 || side > 5)
      throw new RangeError(`voxel mesher: emptySides holds ${String(side)}, not a VoxelFace`);
    mask |= 1 << side;
  }
  return mask;
}

const defaultVisibility = (id: number): VoxelVisibility => (id === 0 ? 'empty' : 'opaque');

/** The region plus a one-cell border, read from a source: `w × h × d` is the region, x fastest. */
function readBox(source: VoxelSource, min: Vec3, w: number, h: number, d: number): ArrayLike<number> {
  const pw = w + 2;
  const ph = h + 2;
  const pd = d + 2;
  const total = pw * ph * pd;
  if (source.readRegion !== undefined) {
    const cells = source.readRegion({ x: min.x - 1, y: min.y - 1, z: min.z - 1 }, { x: pw, y: ph, z: pd });
    if (cells.length < total)
      throw new RangeError(`voxel mesher: readRegion returned ${cells.length} cells, the region needs ${total}`);
    return cells;
  }
  const filled = new Uint32Array(total);
  let i = 0;
  for (let z = 0; z < pd; z++) {
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++)
        filled[i++] = source.get(min.x + x - 1, min.y + y - 1, min.z + z - 1);
    }
  }
  return filled;
}

/**
 * The cells of the region plus a one-cell border, as ids and as 0 empty / 1
 * translucent / 2 opaque. `sourceVis` is the same reading before `emptySides`
 * cleared its slabs (the very array `vis` when nothing was cleared).
 */
function readPadded(
  source: VoxelSource,
  min: Vec3,
  w: number,
  h: number,
  d: number,
  visibility: (id: number) => VoxelVisibility,
  emptyMask: number,
): { ids: ArrayLike<number>; sourceVis: Uint8Array; vis: Uint8Array } {
  const pw = w + 2;
  const ph = h + 2;
  const pd = d + 2;
  const total = pw * ph * pd;
  const ids = readBox(source, min, w, h, d);
  const vis = new Uint8Array(total);
  // One lookup per distinct id: the table holds visibility + 1, `0` meaning "not asked yet".
  const table = new Uint8Array(UNKNOWN_CACHE);
  let large: Map<number, number> | undefined;
  for (let i = 0; i < total; i++) {
    const id = ids[i]!;
    if (id < UNKNOWN_CACHE) {
      let known = table[id]!;
      if (known === 0) {
        known = resolveVisibility(visibility, id) + 1;
        table[id] = known;
      }
      vis[i] = known - 1;
    }
    else {
      large ??= new Map();
      let known = large.get(id);
      if (known === undefined) {
        known = resolveVisibility(visibility, id);
        large.set(id, known);
      }
      vis[i] = known;
    }
  }
  const sourceVis = emptyMask === 0 ? vis : vis.slice();
  if (emptyMask !== 0)
    clearSides(vis, pw, ph, pd, emptyMask);
  return { ids, sourceVis, vis };
}

/** Marks the padded slab beyond each side of `mask` (a bit per {@link VoxelFace}) empty. */
function clearSides(vis: Uint8Array, pw: number, ph: number, pd: number, mask: number): void {
  let i = 0;
  for (let z = 0; z < pd; z++) {
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++, i++) {
        if (
          ((mask & 1) !== 0 && x === pw - 1)
          || ((mask & 2) !== 0 && x === 0)
          || ((mask & 4) !== 0 && y === ph - 1)
          || ((mask & 8) !== 0 && y === 0)
          || ((mask & 16) !== 0 && z === pd - 1)
          || ((mask & 32) !== 0 && z === 0)
        ) {
          vis[i] = 0;
        }
      }
    }
  }
}

/** One meshing run over a padded copy of the region. */
class Scan {
  private readonly ambientOcclusion: boolean;
  /** Padded index of the region's first cell. */
  private readonly base: number;
  private readonly buffer: QuadBuffer;
  private readonly dims: readonly [number, number, number];
  /** Padded index step per face, in {@link VoxelFace} order. */
  private readonly faceStep: readonly number[];
  private readonly ids: ArrayLike<number>;
  /** The padded light bytes, when the mesh carries light. */
  private readonly light: ArrayLike<number> | undefined;
  /** One quad's eight light bytes, written by `lightOf`. */
  private readonly lightScratch = new Uint8Array(8);
  private readonly min: Vec3;
  private readonly scratch = new Int32Array(3);
  private readonly smoothLight: boolean;
  /** Visibility as the source's ids make it, which `emptySides` does not override: what light averaging skips. */
  private readonly sourceVis: Uint8Array;
  private readonly stride: readonly [number, number, number];
  private readonly vis: Uint8Array;

  constructor(source: VoxelSource, region: VoxelRegion, options: VoxelMeshOptions) {
    const { d, h, min, w } = requireRegion(region);
    this.min = min;
    this.dims = [w, h, d];
    this.ambientOcclusion = options.ambientOcclusion === true;
    this.smoothLight = options.smoothLight !== false;
    const emptyMask = emptySidesMask(options.emptySides);
    const empty = w * h * d === 0;
    const { ids, sourceVis, vis } = empty
      ? { ids: [] as number[], sourceVis: new Uint8Array(0), vis: new Uint8Array(0) }
      : readPadded(source, min, w, h, d, options.visibility ?? defaultVisibility, emptyMask);
    this.ids = ids;
    this.vis = vis;
    this.sourceVis = sourceVis;
    this.light = options.light === undefined ? undefined : (empty ? [] : readBox(options.light, min, w, h, d));
    this.buffer = new QuadBuffer(1024, options.light !== undefined);
    const sy = w + 2;
    const sz = sy * (h + 2);
    this.stride = [1, sy, sz];
    this.base = 1 + sy + sz;
    this.faceStep = [1, -1, sy, -sy, sz, -sz];
  }

  /** Four 2-bit occlusion counts, in vertex order, for the face `f` of the cell at padded index `p`. */
  private aoOf(p: number, f: number): number {
    const axis = f >> 1;
    const stride = this.stride;
    const vis = this.vis;
    const su = stride[(axis + 1) % 3]!;
    const sv = stride[(axis + 2) % 3]!;
    const o = p + this.faceStep[f]!;
    const um = vis[o - su] === 2 ? 1 : 0;
    const up = vis[o + su] === 2 ? 1 : 0;
    const vm = vis[o - sv] === 2 ? 1 : 0;
    const vp = vis[o + sv] === 2 ? 1 : 0;
    const a00 = um && vm ? 3 : um + vm + (vis[o - su - sv] === 2 ? 1 : 0);
    const a10 = up && vm ? 3 : up + vm + (vis[o + su - sv] === 2 ? 1 : 0);
    const a11 = up && vp ? 3 : up + vp + (vis[o + su + sv] === 2 ? 1 : 0);
    const a01 = um && vp ? 3 : um + vp + (vis[o - su + sv] === 2 ? 1 : 0);
    return (f & 1) === 0
      ? a00 | (a10 << 2) | (a11 << 4) | (a01 << 6)
      : a00 | (a01 << 2) | (a11 << 4) | (a10 << 6);
  }

  /** Whether the face `f` of the non-empty cell at padded index `p` is drawn. */
  private drawn(p: number, f: number): boolean {
    const n = p + this.faceStep[f]!;
    const v = this.vis[n]!;
    return v === 0 || (v === 1 && this.ids[n] !== this.ids[p]);
  }

  /** Quads merged along each face plane, never across ids or differing occlusion. */
  greedy(): VoxelQuads {
    const [w, h, d] = this.dims;
    const { base, buffer, ids, scratch, stride, vis } = this;
    const ao = this.ambientOcclusion;
    const lit = this.light !== undefined;
    const lightScratch = this.lightScratch;
    const maxPlane = Math.max(w * h, h * d, d * w);
    const maskId = new Uint32Array(maxPlane);
    // Per mergeable cell: its flat occlusion count (2 bits), sky (8 bits), block (8 bits); NONE for the rest.
    const maskKey = new Int32Array(maxPlane);
    for (let f = 0; f < 6; f++) {
      const axis = f >> 1;
      const ua = (axis + 1) % 3;
      const va = (axis + 2) % 3;
      const depth = this.dims[axis]!;
      const nu = this.dims[ua]!;
      const nv = this.dims[va]!;
      const su = stride[ua]!;
      const sv = stride[va]!;
      const lift = (f & 1) === 0 ? 1 : 0;
      for (let s = 0; s < depth; s++) {
        const slice = base + s * stride[axis]!;
        let k = 0;
        for (let j = 0; j < nv; j++) {
          for (let i = 0; i < nu; i++, k++) {
            const p = slice + i * su + j * sv;
            maskKey[k] = NONE;
            if (vis[p] === 0 || !this.drawn(p, f))
              continue;
            if (!ao && !lit) {
              maskId[k] = ids[p]!;
              maskKey[k] = 0;
              continue;
            }
            const packed = ao ? this.aoOf(p, f) : 0;
            const flatAo = packed & 3;
            const flatLight = !lit || this.lightOf(p, f);
            if (packed === flatAo * 0x55 && flatLight) {
              maskId[k] = ids[p]!;
              maskKey[k] = flatAo | (lit ? (lightScratch[0]! << 2) | (lightScratch[1]! << 10) : 0);
            }
            else {
              scratch[axis] = s + lift;
              scratch[ua] = i;
              scratch[va] = j;
              buffer.push(f, ids[p]!, scratch[0]!, scratch[1]!, scratch[2]!, 1, 1, packed, lit ? lightScratch : undefined);
            }
          }
        }
        for (let j = 0; j < nv; j++) {
          for (let i = 0; i < nu; i++) {
            const at = i + nu * j;
            const key = maskKey[at]!;
            if (key === NONE)
              continue;
            const id = maskId[at]!;
            let width = 1;
            while (i + width < nu && maskKey[at + width] === key && maskId[at + width] === id)
              width++;
            let height = 1;
            while (j + height < nv) {
              const row = at + nu * height;
              let same = true;
              for (let c = 0; c < width; c++) {
                if (maskKey[row + c] !== key || maskId[row + c] !== id) {
                  same = false;
                  break;
                }
              }
              if (!same)
                break;
              height++;
            }
            for (let r = 0; r < height; r++) {
              const row = at + nu * r;
              for (let c = 0; c < width; c++)
                maskKey[row + c] = NONE;
            }
            scratch[axis] = s + lift;
            scratch[ua] = i;
            scratch[va] = j;
            if (lit) {
              const sky = (key >> 2) & 255;
              const block = key >> 10;
              for (let k = 0; k < 8; k += 2) {
                lightScratch[k] = sky;
                lightScratch[k + 1] = block;
              }
            }
            buffer.push(f, id, scratch[0]!, scratch[1]!, scratch[2]!, width, height, (key & 3) * 0x55, lit ? lightScratch : undefined);
          }
        }
      }
    }
    return buffer.finish(this.min, ao);
  }

  /**
   * Fills `lightScratch` with the light of the face `f` of the cell at padded index
   * `p`: per vertex, in vertex order, sky then block in sixteenths of a level.
   * Returns whether all four vertices share one value per channel.
   */
  private lightOf(p: number, f: number): boolean {
    const out = this.lightScratch;
    const light = this.light!;
    const o = p + this.faceStep[f]!;
    if (!this.smoothLight) {
      const v = light[o]!;
      for (let k = 0; k < 8; k += 2) {
        out[k] = (v >> 4) * 16;
        out[k + 1] = (v & 15) * 16;
      }
      return true;
    }
    const axis = f >> 1;
    const su = this.stride[(axis + 1) % 3]!;
    const sv = this.stride[(axis + 2) % 3]!;
    this.vertexLight(o, -su, -sv, 0);
    if ((f & 1) === 0) {
      this.vertexLight(o, su, -sv, 2);
      this.vertexLight(o, su, sv, 4);
      this.vertexLight(o, -su, sv, 6);
    }
    else {
      this.vertexLight(o, -su, sv, 2);
      this.vertexLight(o, su, sv, 4);
      this.vertexLight(o, su, -sv, 6);
    }
    return out[0] === out[2] && out[0] === out[4] && out[0] === out[6]
      && out[1] === out[3] && out[1] === out[5] && out[1] === out[7];
  }

  /** The averaged light of the vertex between the front cell `o` and its neighbours `o + a`, `o + b` and `o + a + b`. */
  private vertexLight(o: number, a: number, b: number, slot: number): void {
    const light = this.light!;
    const opaque = this.sourceVis;
    const sideA = opaque[o + a] === 2;
    const sideB = opaque[o + b] === 2;
    let sky = 0;
    let block = 0;
    let n = 0;
    if (opaque[o] !== 2) {
      sky += light[o]! >> 4;
      block += light[o]! & 15;
      n++;
    }
    if (!sideA) {
      sky += light[o + a]! >> 4;
      block += light[o + a]! & 15;
      n++;
    }
    if (!sideB) {
      sky += light[o + b]! >> 4;
      block += light[o + b]! & 15;
      n++;
    }
    if (!(sideA && sideB) && opaque[o + a + b] !== 2) {
      sky += light[o + a + b]! >> 4;
      block += light[o + a + b]! & 15;
      n++;
    }
    this.lightScratch[slot] = n === 0 ? 0 : Math.round(16 * sky / n);
    this.lightScratch[slot + 1] = n === 0 ? 0 : Math.round(16 * block / n);
  }

  /** One quad per drawn face. */
  visibleFaces(): VoxelQuads {
    const [w, h, d] = this.dims;
    const { buffer, ids, vis } = this;
    const ao = this.ambientOcclusion;
    const lit = this.light !== undefined;
    const sy = this.stride[1];
    const sz = this.stride[2];
    for (let z = 0; z < d; z++) {
      for (let y = 0; y < h; y++) {
        let p = this.base + y * sy + z * sz;
        for (let x = 0; x < w; x++, p++) {
          if (vis[p] === 0)
            continue;
          for (let f = 0; f < 6; f++) {
            if (!this.drawn(p, f))
              continue;
            if (lit)
              this.lightOf(p, f);
            buffer.push(
              f,
              ids[p]!,
              x + (f === 0 ? 1 : 0),
              y + (f === 2 ? 1 : 0),
              z + (f === 4 ? 1 : 0),
              1,
              1,
              ao ? this.aoOf(p, f) : 0,
              lit ? this.lightScratch : undefined,
            );
          }
        }
      }
    }
    return buffer.finish(this.min, ao);
  }
}

/**
 * Meshes a region with greedy merging: neighbouring faces of the same direction
 * and id join into one larger quad, so a flat 16 × 16 slab is six quads. It draws
 * the same faces as {@link meshVisibleFaces} (equal area per direction) and never
 * merges across ids. With `ambientOcclusion`, only cells whose four vertices share
 * one occlusion count merge, and only with cells of the same count; the others
 * stay single-cell quads so the shading does not smear; with `light` the same
 * holds for each channel's four vertex values. The region and the same
 * one-cell border are read as in {@link meshVisibleFaces}.
 *
 * @throws RangeError for a `region.size` that is not non-negative integers, a
 * non-finite `region.min`, an `emptySides` entry that is not a {@link VoxelFace},
 * or a `visibility` that returns something else than `'empty'`, `'translucent'`
 * or `'opaque'`.
 */
export function meshGreedyQuads(source: VoxelSource, region: VoxelRegion, options: VoxelMeshOptions = {}): VoxelQuads {
  return new Scan(source, region, options).greedy();
}

/**
 * Meshes a region into one quad per visible cell face. A cell's face toward a
 * neighbour is drawn when the cell is not empty and the neighbour is empty, or is
 * translucent with an id different from the cell's: so opaque blocks hide what is
 * behind them, a translucent block (water, glass) shows its outer faces and the
 * faces of what is inside, and two touching translucent blocks of one id draw
 * nothing between them. Only opaque cells occlude for ambient occlusion.
 *
 * The region and a one-cell border are read once, with `source.readRegion` when
 * the source has it and `source.get` otherwise, so a cell at the region's edge is
 * judged by its real neighbour. Quads are produced only for cells inside the
 * region; their coordinates are region-local (see {@link VoxelQuads}).
 *
 * With `emptySides`, the border beyond each listed side reads as empty instead.
 * With `light`, each quad also records its light per vertex (see {@link VoxelQuads}).
 *
 * @throws RangeError for a `region.size` that is not non-negative integers, a
 * non-finite `region.min`, an `emptySides` entry that is not a {@link VoxelFace},
 * a `visibility` that returns something else than `'empty'`, `'translucent'`
 * or `'opaque'`, or a `readRegion` that returns too few cells.
 */
export function meshVisibleFaces(source: VoxelSource, region: VoxelRegion, options: VoxelMeshOptions = {}): VoxelQuads {
  return new Scan(source, region, options).visibleFaces();
}
