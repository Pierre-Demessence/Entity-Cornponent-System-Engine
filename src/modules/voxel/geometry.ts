import type { VoxelQuads } from './mesher';

/** Renderer-neutral triangle data for a set of {@link VoxelQuads}. */
export interface VoxelMesh {
  /** Per vertex, three: red, green, blue in `0…1`. Present when `color` was given. */
  colors?: Float32Array;
  /** Three per triangle, indices into the vertices; six per quad. */
  indices: Uint32Array;
  /**
   * Per vertex, two: sky light, then block light, each the level over 15 (`0…1`).
   * Present only when the quads carry light.
   */
  light?: Float32Array;
  /** Per vertex, three: the unit normal of its face. */
  normals: Float32Array;
  /**
   * Per vertex, one: the brightness multiplier `aoLevels` gives its occlusion
   * count. Present only when the quads carry ambient occlusion.
   */
  occlusion?: Float32Array;
  /** Per vertex, three: x, y, z in cells (times `scale`), relative to the region's minimum corner. */
  positions: Float32Array;
  /** Per vertex, two: `0…w` along the quad's `u` axis and `0…h` along `v`, in cells (times `scale`). */
  uvs: Float32Array;
}

/** Options for {@link voxelQuadsToMesh}. */
export interface VoxelGeometryOptions {
  /**
   * Brightness multiplier for an occlusion count of `0`, `1`, `2` and `3`. Default
   * `[1, 0.8, 0.6, 0.45]`. Needs at least four entries.
   */
  aoLevels?: readonly number[];
  /**
   * How many world cells one quad cell stands for (default `1`): positions and UVs
   * are multiplied by it, and `color` and `brightness` receive world cells, the
   * quad's first cell times `scale`. For a mesh of downsampled cells, `2^level`.
   * Must be positive and finite.
   */
  scale?: number;
  /**
   * A multiplier for the colour channels of a quad, applied in floating point
   * after the byte is divided by 255 (no rounding, no clamping): per-face shading
   * or per-block variation that a packed `0xRRGGBB` would round to bytes. Asked once
   * per quad with the same arguments as `color`, and used only when `color` is
   * given; without `color` there are no colours. It does not touch `occlusion`.
   */
  brightness?: (id: number, face: number, x: number, y: number, z: number) => number;
  /**
   * Colour of a quad as `0xRRGGBB`, asked once per quad (its four vertices share
   * it). `x`, `y` and `z` are the world cell coordinates of the quad's first cell
   * (the region's `min` plus the cell at its `origin`). Without it the mesh has no
   * `colors`.
   */
  color?: (id: number, face: number, x: number, y: number, z: number) => number;
}

const DEFAULT_AO_LEVELS: readonly number[] = [1, 0.8, 0.6, 0.45];

/** A light level of 15 in the sixteenths `VoxelQuads.light` stores. */
const LIGHT_ONE = 240;

/** The brighter channel of vertices `first` and `first + 2` of the quad at vertex index `a`, added up. */
function brightSum(light: Uint8Array, a: number, first: number): number {
  let sum = 0;
  for (let k = first; k < 4; k += 2)
    sum += Math.max(light[(a + k) * 2]!, light[(a + k) * 2 + 1]!);
  return sum;
}

/** Each vertex's offset along `u` and `v`, as 0 or 1: positive faces, then negative faces. */
const CORNERS: readonly (readonly [number, number])[][] = [
  [[0, 0], [1, 0], [1, 1], [0, 1]],
  [[0, 0], [0, 1], [1, 1], [1, 0]],
];

/**
 * Turns quads into vertex and index arrays a renderer can upload. Each quad
 * becomes four vertices (counter-clockwise seen from outside, in the order of
 * {@link VoxelQuads}) and two triangles: `0, 1, 2` and `0, 2, 3`, or `0, 1, 3`
 * and `1, 2, 3` when the occlusion of vertices 0 and 2 adds up to less than that
 * of vertices 1 and 3, so the seam between the triangles follows the darker
 * diagonal. When the occlusion ties and the quads carry light, the seam follows
 * the diagonal whose vertices' brighter channels add up to less.
 *
 * Positions are relative to the region's minimum corner: place the mesh at the
 * region's `min` times `scale`. Only the `color` and `brightness` callbacks see
 * world cell coordinates.
 *
 * @throws RangeError when `aoLevels` has fewer than four entries, or `scale` is
 * not positive and finite.
 */
export function voxelQuadsToMesh(quads: VoxelQuads, options: VoxelGeometryOptions = {}): VoxelMesh {
  const levels = options.aoLevels ?? DEFAULT_AO_LEVELS;
  if (levels.length < 4)
    throw new RangeError(`voxelQuadsToMesh: aoLevels needs 4 entries, got ${levels.length}`);
  const cellScale = options.scale ?? 1;
  if (!(cellScale > 0) || !Number.isFinite(cellScale))
    throw new RangeError(`voxelQuadsToMesh: scale must be positive and finite, got ${cellScale}`);
  const color = options.color;
  const n = quads.count;
  const positions = new Float32Array(n * 12);
  const normals = new Float32Array(n * 12);
  const uvs = new Float32Array(n * 8);
  const indices = new Uint32Array(n * 6);
  const brightness = options.brightness;
  const colors = color === undefined ? undefined : new Float32Array(n * 12);
  const occlusion = quads.ambientOcclusion ? new Float32Array(n * 4) : undefined;
  const quadLight = quads.light;
  const light = quadLight === undefined ? undefined : new Float32Array(n * 8);
  const { x: mx, y: my, z: mz } = quads.min;
  const origin = [0, 0, 0];
  for (let q = 0; q < n; q++) {
    const f = quads.face[q]!;
    const axis = f >> 1;
    const ua = (axis + 1) % 3;
    const va = (axis + 2) % 3;
    const positive = (f & 1) === 0;
    const w = quads.size[q * 2]!;
    const h = quads.size[q * 2 + 1]!;
    origin[0] = quads.origin[q * 3]!;
    origin[1] = quads.origin[q * 3 + 1]!;
    origin[2] = quads.origin[q * 3 + 2]!;
    const corners = CORNERS[positive ? 0 : 1]!;
    const nx = axis === 0 ? (positive ? 1 : -1) : 0;
    const ny = axis === 1 ? (positive ? 1 : -1) : 0;
    const nz = axis === 2 ? (positive ? 1 : -1) : 0;
    const a = q * 4;
    for (let k = 0; k < 4; k++) {
      const [cu, cv] = corners[k]!;
      const vertex = (a + k) * 3;
      for (let t = 0; t < 3; t++)
        positions[vertex + t] = (origin[t]! + (t === ua ? cu * w : 0) + (t === va ? cv * h : 0)) * cellScale;
      normals[vertex] = nx;
      normals[vertex + 1] = ny;
      normals[vertex + 2] = nz;
      uvs[(a + k) * 2] = cu * w * cellScale;
      uvs[(a + k) * 2 + 1] = cv * h * cellScale;
      if (occlusion !== undefined)
        occlusion[a + k] = levels[quads.ao[a + k]!]!;
      if (light !== undefined) {
        light[(a + k) * 2] = quadLight![(a + k) * 2]! / LIGHT_ONE;
        light[(a + k) * 2 + 1] = quadLight![(a + k) * 2 + 1]! / LIGHT_ONE;
      }
    }
    if (colors !== undefined) {
      const cx = (mx + origin[0]! - (axis === 0 && positive ? 1 : 0)) * cellScale;
      const cy = (my + origin[1]! - (axis === 1 && positive ? 1 : 0)) * cellScale;
      const cz = (mz + origin[2]! - (axis === 2 && positive ? 1 : 0)) * cellScale;
      const rgb = color!(quads.id[q]!, f, cx, cy, cz);
      const scale = brightness === undefined ? 1 : brightness(quads.id[q]!, f, cx, cy, cz);
      const r = ((rgb >> 16) & 255) / 255 * scale;
      const g = ((rgb >> 8) & 255) / 255 * scale;
      const b = (rgb & 255) / 255 * scale;
      for (let k = 0; k < 4; k++) {
        const c = (a + k) * 3;
        colors[c] = r;
        colors[c + 1] = g;
        colors[c + 2] = b;
      }
    }
    const i = q * 6;
    const diagonal02 = quads.ao[a]! + quads.ao[a + 2]!;
    const diagonal13 = quads.ao[a + 1]! + quads.ao[a + 3]!;
    // Equal occlusion: the seam follows the diagonal with less light, so the brighter pair is not stretched across it.
    if (diagonal02 < diagonal13 || (diagonal02 === diagonal13 && quadLight !== undefined && brightSum(quadLight, a, 1) < brightSum(quadLight, a, 0))) {
      indices[i] = a;
      indices[i + 1] = a + 1;
      indices[i + 2] = a + 3;
      indices[i + 3] = a + 1;
      indices[i + 4] = a + 2;
      indices[i + 5] = a + 3;
    }
    else {
      indices[i] = a;
      indices[i + 1] = a + 1;
      indices[i + 2] = a + 2;
      indices[i + 3] = a;
      indices[i + 4] = a + 2;
      indices[i + 5] = a + 3;
    }
  }
  const mesh: VoxelMesh = { indices, normals, positions, uvs };
  if (colors !== undefined)
    mesh.colors = colors;
  if (occlusion !== undefined)
    mesh.occlusion = occlusion;
  if (light !== undefined)
    mesh.light = light;
  return mesh;
}
