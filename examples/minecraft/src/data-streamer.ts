import type { VoxelWorld } from './game';
import type { TerrainJobs } from './terrain-jobs';

import { ChunkStreamer } from '@pierre/ecs/modules/chunk-streaming';
import { VOXEL_MAX_CHUNK_COORD } from '@pierre/ecs/modules/voxel';

import { CHUNK, chunkKey, HEIGHT } from './voxels';

/** World units, box distance from the player: data loads this far (at least a mesh radius plus a chunk diagonal) and is dropped past the unload radius. */
export const DATA_LOAD_RADIUS = 168;
export const DATA_UNLOAD_RADIUS = 192;
/** Generation jobs running or waiting to be applied, and chunks applied per tick. */
export const DATA_IN_FLIGHT = 4;
export const DATA_APPLIED_PER_TICK = 4;

/** The radii (world units) and per-tick budgets of one streamer; each defaults to the constants of its streamer. */
export interface StreamOptions {
  loadRadius?: number;
  maxAppliedPerUpdate?: number;
  maxInFlight?: number;
  unloadRadius?: number;
}

/**
 * The streamer of the world's data: it generates the chunk columns around the
 * player through `jobs`, writes them into the grid when they are applied, and
 * deletes them when it unloads them, together with the meshes that read them.
 * A chunk the player edited is copied out before it goes and comes back from the
 * copy instead of the job.
 * A chunk is "loaded" exactly while the streamer says so: the grid alone cannot
 * tell, since a column of air creates no grid chunk.
 */
export function makeDataStreamer(world: VoxelWorld, jobs: TerrainJobs, options: StreamOptions = {}): ChunkStreamer<Uint8Array> {
  return new ChunkStreamer<Uint8Array>({
    chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK },
    loadRadius: options.loadRadius ?? DATA_LOAD_RADIUS,
    maxAppliedPerUpdate: options.maxAppliedPerUpdate ?? DATA_APPLIED_PER_TICK,
    maxInFlight: options.maxInFlight ?? DATA_IN_FLIGHT,
    unloadRadius: options.unloadRadius ?? DATA_UNLOAD_RADIUS,
    bounds: {
      max: { x: VOXEL_MAX_CHUNK_COORD, y: 0, z: VOXEL_MAX_CHUNK_COORD },
      min: { x: -VOXEL_MAX_CHUNK_COORD, y: 0, z: -VOXEL_MAX_CHUNK_COORD },
    },
    load: coord => world.savedChunks.get(chunkKey(coord.x, coord.z)) ?? jobs.generate(coord.x, coord.z),
    onError: (coord, error) => {
      console.error(`chunk (${coord.x}, ${coord.z}) failed to generate`, error);
    },
    onLoad: (coord, cells) => {
      world.grid.writeRegion({ x: coord.x * CHUNK, y: 0, z: coord.z * CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK }, cells);
    },
    onUnload: (coord) => {
      // A mesh reads the columns around its own: it goes before the data it reads. The radii make this rare.
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++)
          world.meshStreamer.unload(coord.x + dx, 0, coord.z + dz);
      }
      // Only a chunk the player edited is kept; any other regenerates the same.
      if (world.editedChunks.has(chunkKey(coord.x, coord.z))) {
        const cells = new Uint8Array(CHUNK * HEIGHT * CHUNK);
        world.grid.readRegion({ x: coord.x * CHUNK, y: 0, z: coord.z * CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK }, cells);
        world.savedChunks.set(chunkKey(coord.x, coord.z), cells);
      }
      world.grid.deleteChunk(coord.x, 0, coord.z);
    },
  });
}
