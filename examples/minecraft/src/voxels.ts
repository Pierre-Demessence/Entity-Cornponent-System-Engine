import type { VoxelGrid, VoxelLightOptions } from '@pierre/ecs/modules/voxel';

import { BLOCK_EMISSION, BLOCK_OPACITY, isSolid } from './blocks';

// World layout: an endless plane of chunks, each CHUNK × HEIGHT × CHUNK blocks and one chunk tall.
// They live here, not in `game.ts`, so the terrain generator can reach `surfaceY` without a cycle.
export const CHUNK = 16;
export const HEIGHT = 48;

/** The block rules of the world's light: the tables of `blocks.ts`, and open sky from the top of the world. */
export const LIGHT_RULES: VoxelLightOptions = {
  sky: HEIGHT,
  emission: id => BLOCK_EMISSION[id] ?? 0,
  opacity: id => BLOCK_OPACITY[id] ?? 15,
};

/** The key of a chunk column in the maps keyed by chunk (`VoxelWorld.meshVersions`, the edits). */
export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

/** The key of a mesh node in `VoxelWorld.chunkEntities`: a level-0 node is the chunk column, so its key is `chunkKey`'s. */
export function nodeKey(x: number, z: number, level: number): string {
  return level === 0 ? chunkKey(x, z) : `${level}:${x},${z}`;
}

/** Whether the data of the chunk column `(cx, cz)` is loaded; the streamer answers it, the rules below take it as a callback. */
export type HasData = (cx: number, cz: number) => boolean;

/** The chunk coordinate holding the world coordinate `v`. */
export function chunkOf(v: number): number {
  return Math.floor(v / CHUNK);
}

/** Whether a cell can hold a block: inside the vertical range, in a chunk whose data is loaded. */
export function inMap(hasData: HasData, x: number, y: number, z: number): boolean {
  return y >= 0 && y < HEIGHT && hasData(chunkOf(x), chunkOf(z));
}

/**
 * Solidity for collision: below `y = 0` and in a chunk without loaded data it is
 * solid, so a body cannot leave the world or fall into one still loading, while
 * the sky above `HEIGHT` stays open.
 */
export function collidesAt(grid: VoxelGrid, hasData: HasData, x: number, y: number, z: number): boolean {
  if (y < 0)
    return true;
  if (y >= HEIGHT)
    return false;
  if (!hasData(chunkOf(x), chunkOf(z)))
    return true;
  return isSolid(grid.get(x, y, z));
}

/** Solidity for picking: a ray passes through everything that holds no block, a chunk without loaded data included, as if it were air. */
export function pickableAt(grid: VoxelGrid, hasData: HasData, x: number, y: number, z: number): boolean {
  return inMap(hasData, x, y, z) && isSolid(grid.get(x, y, z));
}

/** Y of the first air cell above the highest solid block in the column. */
export function surfaceY(grid: VoxelGrid, x: number, z: number): number {
  for (let y = HEIGHT - 1; y >= 0; y--) {
    if (isSolid(grid.get(x, y, z)))
      return y + 1;
  }
  return 0;
}
