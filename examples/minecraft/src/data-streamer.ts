import type { VoxelWorld } from './game';

import { ChunkStreamer } from '@pierre/ecs/modules/chunk-streaming';
import { VOXEL_MAX_CHUNK_COORD } from '@pierre/ecs/modules/voxel';

import { ChunkDef, ChunkTag, Position3DDef, ShapeAabb3DDef } from './components';
import { CHUNK, HEIGHT } from './voxels';

/** World units, box distance from the player: data loads this far (at least a mesh radius plus a chunk diagonal) and is dropped past the unload radius. */
export const DATA_LOAD_RADIUS = 168;
export const DATA_UNLOAD_RADIUS = 192;
/** Generation jobs running or waiting to be applied, and chunks applied per tick. */
export const DATA_IN_FLIGHT = 4;
export const DATA_APPLIED_PER_TICK = 4;

export interface DataStreamOptions {
  loadRadius?: number;
  maxAppliedPerUpdate?: number;
  maxInFlight?: number;
  unloadRadius?: number;
  /** One chunk column's cells, in the grid's layout; the job the streamer runs per chunk. */
  generate: (cx: number, cz: number) => Uint8Array;
}

/** The key of a chunk column in `VoxelWorld.chunkEntities`. */
export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

/**
 * The streamer of the world's data: it generates the chunk columns around the
 * player, writes them into the grid when they are applied, gives each one a
 * chunk entity for the renderer, and deletes both when it unloads them. A
 * chunk is "loaded" exactly while the streamer says so: the grid alone cannot
 * tell, since a column of air creates no grid chunk.
 */
export function makeDataStreamer(world: VoxelWorld, options: DataStreamOptions): ChunkStreamer<Uint8Array> {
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
    load: coord => options.generate(coord.x, coord.z),
    onError: (coord, error) => {
      console.error(`chunk (${coord.x}, ${coord.z}) failed to generate`, error);
    },
    onLoad: (coord, cells) => {
      world.grid.writeRegion({ x: coord.x * CHUNK, y: 0, z: coord.z * CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK }, cells);
      const key = chunkKey(coord.x, coord.z);
      if (world.chunkEntities.has(key))
        return;
      const id = world.createEntity();
      world.getStore(ChunkDef).set(id, { cx: coord.x, cz: coord.z, visible: 1 });
      world.getStore(Position3DDef).set(id, { x: coord.x * CHUNK + CHUNK / 2, y: HEIGHT / 2, z: coord.z * CHUNK + CHUNK / 2 });
      world.getStore(ShapeAabb3DDef).set(id, { d: CHUNK, h: HEIGHT, w: CHUNK });
      world.getTag(ChunkTag).add(id);
      world.chunkEntities.set(key, id);
    },
    onUnload: (coord) => {
      world.grid.deleteChunk(coord.x, 0, coord.z);
      const key = chunkKey(coord.x, coord.z);
      const id = world.chunkEntities.get(key);
      if (id !== undefined)
        world.destroyEntity(id);
      world.chunkEntities.delete(key);
    },
  });
}
