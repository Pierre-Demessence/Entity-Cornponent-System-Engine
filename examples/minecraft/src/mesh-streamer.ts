import type { StreamOptions } from './data-streamer';
import type { VoxelWorld } from './game';
import type { MeshData, TerrainJobs } from './terrain-jobs';

import { ChunkStreamer } from '@pierre/ecs/modules/chunk-streaming';
import { VOXEL_MAX_CHUNK_COORD } from '@pierre/ecs/modules/voxel';

import { ChunkDef, ChunkTag, Position3DDef, ShapeAabb3DDef } from './components';
import { paddedBox } from './terrain-jobs';
import { CHUNK, chunkKey, HEIGHT } from './voxels';

/** World units, box distance from the player: chunks are meshed this far and dropped past the unload radius. */
export const MESH_LOAD_RADIUS = 128;
export const MESH_UNLOAD_RADIUS = 144;
/** Meshing jobs running or waiting to be applied, and meshes applied per tick. */
export const MESH_IN_FLIGHT = 2;
export const MESH_APPLIED_PER_TICK = 2;

/** A chunk's mesh with the grid version of the cells it was built from. */
export interface MeshEntry {
  mesh: MeshData;
  version: number;
}

function isThenable<T>(value: PromiseLike<T> | T): value is PromiseLike<T> {
  return typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function';
}

/**
 * The streamer of the world's meshes: it meshes the chunk columns around the
 * player once the data of the column and its eight neighbours is loaded, and
 * keeps one chunk entity per meshed column for the renderer, bumping its `mesh`
 * counter each time a new mesh is applied. The old mesh stays until the new one
 * arrives. Mesh arrays stay in the streamer; the renderer reads them from it.
 */
export function makeMeshStreamer(world: VoxelWorld, jobs: TerrainJobs, options: StreamOptions = {}): ChunkStreamer<MeshEntry> {
  return new ChunkStreamer<MeshEntry>({
    chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK },
    loadRadius: options.loadRadius ?? MESH_LOAD_RADIUS,
    maxAppliedPerUpdate: options.maxAppliedPerUpdate ?? MESH_APPLIED_PER_TICK,
    maxInFlight: options.maxInFlight ?? MESH_IN_FLIGHT,
    unloadRadius: options.unloadRadius ?? MESH_UNLOAD_RADIUS,
    bounds: {
      max: { x: VOXEL_MAX_CHUNK_COORD, y: 0, z: VOXEL_MAX_CHUNK_COORD },
      min: { x: -VOXEL_MAX_CHUNK_COORD, y: 0, z: -VOXEL_MAX_CHUNK_COORD },
    },
    ready: coord => hasNineData(world, coord.x, coord.z),
    load: (coord) => {
      const { x: cx, z: cz } = coord;
      const version = world.grid.getChunk(cx, 0, cz)?.version ?? 0;
      world.meshVersions.set(chunkKey(cx, cz), { cx, cz, version });
      const box = paddedBox(cx, cz);
      const padded = new Uint8Array(box.size.x * box.size.y * box.size.z);
      world.grid.readRegion(box.min, box.size, padded);
      const result = jobs.mesh(cx, cz, padded);
      return isThenable(result) ? result.then(mesh => ({ mesh, version })) : { mesh: result, version };
    },
    onError: (coord, error) => {
      console.error(`chunk (${coord.x}, ${coord.z}) failed to mesh`, error);
    },
    onLoad: (coord) => {
      const key = chunkKey(coord.x, coord.z);
      let id = world.chunkEntities.get(key);
      if (id === undefined) {
        id = world.createEntity();
        world.getStore(ChunkDef).set(id, { cx: coord.x, cz: coord.z, mesh: 0, visible: 1 });
        world.getStore(Position3DDef).set(id, { x: coord.x * CHUNK + CHUNK / 2, y: HEIGHT / 2, z: coord.z * CHUNK + CHUNK / 2 });
        world.getStore(ShapeAabb3DDef).set(id, { d: CHUNK, h: HEIGHT, w: CHUNK });
        world.getTag(ChunkTag).add(id);
        world.chunkEntities.set(key, id);
      }
      const chunk = world.getStore(ChunkDef).get(id);
      if (chunk)
        chunk.mesh += 1;
    },
    onUnload: (coord) => {
      const key = chunkKey(coord.x, coord.z);
      const id = world.chunkEntities.get(key);
      if (id !== undefined)
        world.destroyEntity(id);
      world.chunkEntities.delete(key);
    },
  });
}

/** Whether the data of column (`cx`, `cz`) and of the eight around it is loaded: what a mesh job reads. */
function hasNineData(world: VoxelWorld, cx: number, cz: number): boolean {
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (world.dataStreamer.status(cx + dx, 0, cz + dz) !== 'loaded')
        return false;
    }
  }
  return true;
}

/**
 * Asks for a new mesh of every chunk whose grid version is no longer the one its
 * running or applied mesh was built from, which is how an edit of a block in it
 * or beside it reaches the mesh. A chunk whose job is running gets one more run
 * after it; one meshed keeps its mesh until the new one is applied.
 */
export function reloadStaleMeshes(world: VoxelWorld): void {
  for (const [key, { cx, cz, version }] of world.meshVersions) {
    if (world.meshStreamer.status(cx, 0, cz) === 'unloaded') {
      world.meshVersions.delete(key);
      continue;
    }
    if ((world.grid.getChunk(cx, 0, cz)?.version ?? 0) !== version)
      world.meshStreamer.reload(cx, 0, cz);
  }
}
