import type { VoxelQuads, VoxelRegion, VoxelSource } from '@pierre/ecs/modules/voxel';

import { computeVoxelLight, downsampleVoxels, meshGreedyQuads, meshVisibleFaces, voxelArraySource, VoxelFace, voxelQuadsToMesh } from '@pierre/ecs/modules/voxel';

import { BLOCK_COLOR, BLOCK_EMISSION } from './blocks';
import { CHUNK, chunkKey, HEIGHT, LIGHT_RULES } from './voxels';

/** The triangles of one meshed chunk column or coarse node, relative to its minimum corner: place it there. */
export interface MeshData {
  /** Per vertex, three: red, green, blue in `0…1`. */
  colors: Float32Array;
  indices: Uint32Array;
  /** Per vertex, three: x, y, z in world cells from the mesh's minimum corner. */
  positions: Float32Array;
}

/** The cells of a chunk column the player edited, which a coarse job uses in place of the generated ones. */
export interface CoarseEdit {
  /** `CHUNK` × `HEIGHT` × `CHUNK` cells in the grid's layout. A worker job moves the buffer: do not read it afterwards. */
  cells: Uint8Array;
  cx: number;
  cz: number;
}

/** A generated chunk column: its cells and, when a job computed it, its own light (see {@link ownLight}). */
export interface ChunkData {
  cells: Uint8Array;
  /** `CHUNK` × `HEIGHT` × `CHUNK` packed light bytes, `sky << 4 | block`, in the cells' layout; omitted, the world computes it. */
  light?: Uint8Array;
}

/**
 * The jobs the world streams: generating a chunk column's cells, meshing one, and
 * meshing a coarse node of several columns. Any may answer later (a Web Worker),
 * so the streamers accept both a value and a promise of it.
 */
export interface TerrainJobs {
  /**
   * The mesh of the level-`level` node (`x`, `z`), which covers `2^level` chunk
   * columns per side from column (`x * 2^level`, `z * 2^level`): each column comes
   * from `edits` or is generated, the cells are downsampled by `level`, and the
   * result is meshed with every side open, so a node needs no neighbour. Positions
   * are in world cells from the node's minimum corner.
   */
  coarse: (x: number, z: number, level: number, edits: readonly CoarseEdit[]) => MeshData | PromiseLike<MeshData>;
  /** The `CHUNK` × `HEIGHT` × `CHUNK` cells of chunk column (`cx`, `cz`), in the grid's layout, with their own light. */
  generate: (cx: number, cz: number) => ChunkData | PromiseLike<ChunkData>;
  /**
   * The mesh of chunk column (`cx`, `cz`) from `padded`, the cells of {@link paddedBox} read from the grid.
   * `openSides` lists the sides whose border cells read as empty, where a coarser node lies beside the column; default none.
   * `light` is the packed light of the same box; without it the mesh carries none.
   */
  mesh: (cx: number, cz: number, padded: Uint8Array, openSides?: readonly VoxelFace[], light?: Uint8Array) => MeshData | PromiseLike<MeshData>;
}

/** What the main thread asks a terrain worker for; `padded` and the edits' cells are moved to the worker, not copied. */
export type TerrainRequest
  = | { type: 'coarse'; x: number; z: number; level: number; seed: number; edits: CoarseEdit[] }
    | { type: 'generate'; cx: number; cz: number; seed: number }
    | { type: 'mesh'; cx: number; cz: number; padded: Uint8Array; sides: readonly VoxelFace[]; light?: Uint8Array };

/** What a terrain worker answers; the arrays' buffers are moved back, not copied. */
export type TerrainResponse
  = | { type: 'coarse'; mesh: MeshData }
    | { type: 'generate'; cells: Uint8Array; light: Uint8Array }
    | { type: 'mesh'; mesh: MeshData };

/** Cells a mesh job reads per axis: the column and one cell of its neighbours on each side. */
export const PADDED_SIZE = { x: CHUNK + 2, y: HEIGHT + 2, z: CHUNK + 2 } as const;

/** The box of grid cells `mesh` needs for chunk column (`cx`, `cz`): the column plus a one-cell border, which the faces on its edge are judged by. */
export function paddedBox(cx: number, cz: number): VoxelRegion {
  return { min: { x: cx * CHUNK - 1, y: -1, z: cz * CHUNK - 1 }, size: { ...PADDED_SIZE } };
}

/** The chunk-sized box `ownLight` reads: the column alone, at the origin, since light does not depend on where a chunk lies. */
const COLUMN_BOX: VoxelRegion = { min: { x: 0, y: 0, z: 0 }, size: { x: CHUNK, y: HEIGHT, z: CHUNK } };

/**
 * The light of a chunk column's `cells` taken alone, as `VoxelLight.addChunk`
 * takes it for `own`: the cells outside the column pass no light.
 */
export function ownLight(cells: Uint8Array): Uint8Array {
  return computeVoxelLight(voxelArraySource(cells, COLUMN_BOX.min, COLUMN_BOX.size), COLUMN_BOX, LIGHT_RULES);
}

/** The cells with their own light: what a generate job answers. */
export function litChunk(cells: Uint8Array): ChunkData {
  return { cells, light: ownLight(cells) };
}

/** Fixed brightness per face direction: ±X 0.8, +Y 1, −Y 0.5, ±Z 0.65. */
const FACE_SHADE: Record<number, number> = {
  [VoxelFace.NegX]: 0.8,
  [VoxelFace.NegY]: 0.5,
  [VoxelFace.NegZ]: 0.65,
  [VoxelFace.PosX]: 0.8,
  [VoxelFace.PosY]: 1,
  [VoxelFace.PosZ]: 0.65,
};

/** A stable ±6% brightness jitter per cell, so flat surfaces read as textured blocks. */
function jitter(x: number, y: number, z: number): number {
  const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return 0.94 + (h - Math.floor(h)) * 0.12;
}

/**
 * The brightness a vertex of light level `level` (`0…1`, the brighter of sky and
 * block light) shows: a curve close to Minecraft's, where half the light reads as
 * about a fifth, with a floor of 3 % so no cave is pure black.
 */
function lightBrightness(level: number): number {
  return 0.03 + 0.97 * level / (4 - 3 * level);
}

/** The quads as triangles, coloured and shaded per face and, when the quads carry light, per vertex; `scale` is how many world cells one quad cell stands for. */
function shadedMesh(quads: VoxelQuads, scale: number): MeshData {
  const mesh = voxelQuadsToMesh(quads, {
    scale,
    brightness: (_id, face, x, y, z) => FACE_SHADE[face]! * jitter(x, y, z),
    color: id => BLOCK_COLOR[id] ?? 0xFF00FF,
  });
  const colors = mesh.colors!;
  const { light } = mesh;
  if (light) {
    for (let q = 0; q < quads.count; q++) {
      // A block that gives off light shows its own colour whatever lies around it.
      if (BLOCK_EMISSION[quads.id[q]!])
        continue;
      for (let k = q * 4; k < q * 4 + 4; k++) {
        const bright = lightBrightness(Math.max(light[k * 2]!, light[k * 2 + 1]!));
        for (let c = k * 3; c < k * 3 + 3; c++)
          colors[c] = colors[c]! * bright;
      }
    }
  }
  return { colors, indices: mesh.indices, positions: mesh.positions };
}

/**
 * The mesh job: one quad per visible cell face of chunk column (`cx`, `cz`),
 * coloured and shaded per face. With `light` (laid out like `padded`), each vertex
 * is also dimmed by its light, and blocks that give off light keep their own
 * colour. `padded` holds the cells of {@link paddedBox}, so
 * a face on the column's edge is hidden by a solid cell of the neighbouring
 * column and drawn against air. A side in `openSides` reads its border as air
 * whatever `padded` holds, so the faces along it are drawn: the walls that hide
 * the crack to a coarser node.
 */
export function meshChunk(cx: number, cz: number, padded: Uint8Array, openSides: readonly VoxelFace[] = [], light?: Uint8Array): MeshData {
  const { min } = paddedBox(cx, cz);
  const paddedSource = (values: Uint8Array): VoxelSource => ({
    get: (x, y, z) => values[(x - min.x) + PADDED_SIZE.x * ((y - min.y) + PADDED_SIZE.y * (z - min.z))] ?? 0,
    readRegion: () => values,
  });
  const quads = meshVisibleFaces(
    paddedSource(padded),
    { min: { x: cx * CHUNK, y: 0, z: cz * CHUNK }, size: { x: CHUNK, y: HEIGHT, z: CHUNK } },
    { emptySides: openSides, ...(light ? { light: paddedSource(light) } : {}) },
  );
  return shadedMesh(quads, 1);
}

/** The coarsest level a coarse job takes: a coarse cell is then one cell wide per chunk column, the last width `CHUNK` divides. */
export const MAX_COARSE_LEVEL = Math.log2(CHUNK);

const ALL_FACES: readonly VoxelFace[] = [VoxelFace.NegX, VoxelFace.NegY, VoxelFace.NegZ, VoxelFace.PosX, VoxelFace.PosY, VoxelFace.PosZ];

/**
 * The coarse job: the mesh of the level-`level` node (`x`, `z`), `2^level` chunk
 * columns per side from column (`x * 2^level`, `z * 2^level`). Each column is its
 * entry of `edits` or `generate`'s cells, downsampled alone (a column is a whole
 * number of coarse cells, so this equals downsampling the node), and the node's
 * `CHUNK` × `HEIGHT >> level` × `CHUNK` coarse cells are meshed greedily with
 * every side open, bottom included: the node reads nothing around it. Positions
 * are in world cells (`2^level` per coarse cell) from the node's minimum corner.
 *
 * @throws RangeError for a `level` that is not an integer from 1 to {@link MAX_COARSE_LEVEL}.
 */
export function meshCoarse(
  x: number,
  z: number,
  level: number,
  edits: readonly CoarseEdit[],
  generate: (cx: number, cz: number) => Uint8Array,
): MeshData {
  if (!Number.isInteger(level) || level < 1 || level > MAX_COARSE_LEVEL)
    throw new RangeError(`meshCoarse: level must be an integer from 1 to ${MAX_COARSE_LEVEL}, got ${level}`);
  const columns = 1 << level;
  const width = CHUNK >> level;
  const rows = Math.ceil(HEIGHT / columns);
  const columnBox: VoxelRegion = { min: { x: 0, y: 0, z: 0 }, size: { x: CHUNK, y: HEIGHT, z: CHUNK } };
  const edited = new Map(edits.map(edit => [chunkKey(edit.cx, edit.cz), edit.cells]));
  const cells = new Uint8Array(CHUNK * rows * CHUNK);
  const column = new Uint8Array(width * rows * width);
  for (let j = 0; j < columns; j++) {
    for (let i = 0; i < columns; i++) {
      const cx = x * columns + i;
      const cz = z * columns + j;
      const fine = edited.get(chunkKey(cx, cz)) ?? generate(cx, cz);
      downsampleVoxels(voxelArraySource(fine, columnBox.min, columnBox.size), columnBox, level, { out: column });
      for (let dz = 0; dz < width; dz++) {
        for (let y = 0; y < rows; y++)
          cells.set(column.subarray(width * (y + rows * dz), width * (y + rows * dz + 1)), i * width + CHUNK * (y + rows * (j * width + dz)));
      }
    }
  }
  const region: VoxelRegion = { min: { x: x * CHUNK, y: 0, z: z * CHUNK }, size: { x: CHUNK, y: rows, z: CHUNK } };
  const quads = meshGreedyQuads(voxelArraySource(cells, region.min, region.size), region, { emptySides: ALL_FACES });
  return shadedMesh(quads, columns);
}
