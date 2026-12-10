import type { VoxelRegion, VoxelSource } from '@pierre/ecs/modules/voxel';

import { meshVisibleFaces, VoxelFace, voxelQuadsToMesh } from '@pierre/ecs/modules/voxel';

import { BLOCK_COLOR } from './blocks';
import { CHUNK, HEIGHT } from './voxels';

/** The triangles of one meshed chunk column, chunk-local: place it at the column's origin. */
export interface MeshData {
  /** Per vertex, three: red, green, blue in `0…1`. */
  colors: Float32Array;
  indices: Uint32Array;
  /** Per vertex, three: x, y, z in cells from the column's minimum corner. */
  positions: Float32Array;
}

/**
 * The two jobs the world streams: generating a chunk column's cells and meshing
 * one. Either may answer later (a Web Worker), so the streamers accept both a
 * value and a promise of it.
 */
export interface TerrainJobs {
  /** The `CHUNK` × `HEIGHT` × `CHUNK` cells of chunk column (`cx`, `cz`), in the grid's layout. */
  generate: (cx: number, cz: number) => PromiseLike<Uint8Array> | Uint8Array;
  /** The mesh of chunk column (`cx`, `cz`) from `padded`, the cells of {@link paddedBox} read from the grid. */
  mesh: (cx: number, cz: number, padded: Uint8Array) => MeshData | PromiseLike<MeshData>;
}

/** What the main thread asks a terrain worker for; `padded` is moved to the worker, not copied. */
export type TerrainRequest
  = | { type: 'generate'; cx: number; cz: number; seed: number }
    | { type: 'mesh'; cx: number; cz: number; padded: Uint8Array };

/** What a terrain worker answers; the arrays' buffers are moved back, not copied. */
export type TerrainResponse
  = | { type: 'generate'; cells: Uint8Array }
    | { type: 'mesh'; mesh: MeshData };

/** Cells a mesh job reads per axis: the column and one cell of its neighbours on each side. */
export const PADDED_SIZE = { x: CHUNK + 2, y: HEIGHT + 2, z: CHUNK + 2 } as const;

/** The box of grid cells `mesh` needs for chunk column (`cx`, `cz`): the column plus a one-cell border, which the faces on its edge are judged by. */
export function paddedBox(cx: number, cz: number): VoxelRegion {
  return { min: { x: cx * CHUNK - 1, y: -1, z: cz * CHUNK - 1 }, size: { ...PADDED_SIZE } };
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
 * The mesh job: one quad per visible cell face of chunk column (`cx`, `cz`),
 * coloured and shaded per face. `padded` holds the cells of {@link paddedBox}, so
 * a face on the column's edge is hidden by a solid cell of the neighbouring
 * column and drawn against air.
 */
export function meshChunk(cx: number, cz: number, padded: Uint8Array): MeshData {
  const { min } = paddedBox(cx, cz);
  const source: VoxelSource = {
    get: (x, y, z) => padded[(x - min.x) + PADDED_SIZE.x * ((y - min.y) + PADDED_SIZE.y * (z - min.z))] ?? 0,
    readRegion: () => padded,
  };
  const quads = meshVisibleFaces(source, { min: { x: cx * CHUNK, y: 0, z: cz * CHUNK }, size: { x: CHUNK, y: HEIGHT, z: CHUNK } });
  const mesh = voxelQuadsToMesh(quads, {
    brightness: (_id, face, x, y, z) => FACE_SHADE[face]! * jitter(x, y, z),
    color: id => BLOCK_COLOR[id] ?? 0xFF00FF,
  });
  return { colors: mesh.colors!, indices: mesh.indices, positions: mesh.positions };
}
