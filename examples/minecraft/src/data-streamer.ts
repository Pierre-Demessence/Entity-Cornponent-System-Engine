import type { VoxelWorld } from './game';
import type { ChunkData, TerrainJobs } from './terrain-jobs';

import { ChunkStreamer } from '@pierre/ecs/modules/chunk-streaming';
import { VOXEL_MAX_CHUNK_COORD } from '@pierre/ecs/modules/voxel';

import { CHUNK, chunkKey, HEIGHT } from './voxels';

/**
 * World units, box distance from the player: data loads this far and is dropped
 * past the unload radius. A level-0 mesh node can lie up to 144 (the level-0
 * radius and its margin) plus half a level-1 node's diagonal from the player
 * while its parent is not yet merged, and reads the column beside it too.
 */
export const DATA_LOAD_RADIUS = 192;
export const DATA_UNLOAD_RADIUS = 224;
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
 * deletes them when it unloads them. A chunk is queued to be lit once its cells
 * are written (with the light a job computed with them, when it did) and to be
 * unlit when it unloads; `world.lightQueue` does that a few chunks per tick. A
 * mesh that read them stays drawn: its re-mesh waits until the data and light
 * around it are loaded again (`ready`, mesh-streamer.ts).
 * A chunk the player edited is copied out before it goes and comes back from the
 * copy instead of the job.
 * A chunk is "loaded" exactly while the streamer says so: the grid alone cannot
 * tell, since a column of air creates no grid chunk.
 */
export function makeDataStreamer(world: VoxelWorld, jobs: TerrainJobs, options: StreamOptions = {}): ChunkStreamer<ChunkData> {
  return new ChunkStreamer<ChunkData>({
    chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK },
    loadRadius: options.loadRadius ?? DATA_LOAD_RADIUS,
    maxAppliedPerUpdate: options.maxAppliedPerUpdate ?? DATA_APPLIED_PER_TICK,
    maxInFlight: options.maxInFlight ?? DATA_IN_FLIGHT,
    unloadRadius: options.unloadRadius ?? DATA_UNLOAD_RADIUS,
    bounds: {
      max: { x: VOXEL_MAX_CHUNK_COORD, y: 0, z: VOXEL_MAX_CHUNK_COORD },
      min: { x: -VOXEL_MAX_CHUNK_COORD, y: 0, z: -VOXEL_MAX_CHUNK_COORD },
    },
    load: (coord) => {
      const saved = world.savedChunks.get(chunkKey(coord.x, coord.z));
      return saved ? { cells: saved } : jobs.generate(coord.x, coord.z);
    },
    onError: (coord, error) => {
      console.error(`chunk (${coord.x}, ${coord.z}) failed to generate`, error);
    },
    onLoad: (coord, { cells, light }) => {
      world.grid.writeRegion({ x: coord.x * CHUNK, y: 0, z: coord.z * CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK }, cells);
      world.lightQueue.add(coord.x, coord.z, light);
    },
    onUnload: (coord) => {
      // Only a chunk the player edited is kept; any other regenerates the same.
      if (world.editedChunks.has(chunkKey(coord.x, coord.z))) {
        const cells = new Uint8Array(CHUNK * HEIGHT * CHUNK);
        world.grid.readRegion({ x: coord.x * CHUNK, y: 0, z: coord.z * CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK }, cells);
        world.savedChunks.set(chunkKey(coord.x, coord.z), cells);
      }
      world.grid.deleteChunk(coord.x, 0, coord.z);
      world.lightQueue.remove(coord.x, coord.z);
    },
  });
}
