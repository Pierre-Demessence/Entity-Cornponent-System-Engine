import type { VoxelGrid } from '@pierre/ecs/modules/voxel';

import { isSolid } from './blocks';

// World layout: a square of CHUNKS × CHUNKS chunks, each CHUNK × HEIGHT × CHUNK blocks.
// They live here, not in `game.ts`, so the terrain generator can reach `surfaceY` without a cycle.
export const CHUNK = 16;
export const CHUNKS = 6;
export const HEIGHT = 48;
export const WORLD_SIZE = CHUNK * CHUNKS;

/** Whether a cell lies inside the map: the only place blocks are stored. */
export function inMap(x: number, y: number, z: number): boolean {
  return x >= 0 && x < WORLD_SIZE && y >= 0 && y < HEIGHT && z >= 0 && z < WORLD_SIZE;
}

/**
 * Solidity for collision: the map's side walls and floor are solid so a body
 * cannot leave it, while the sky above stays open.
 */
export function collidesAt(grid: VoxelGrid, x: number, y: number, z: number): boolean {
  if (x < 0 || x >= WORLD_SIZE || z < 0 || z >= WORLD_SIZE || y < 0)
    return true;
  if (y >= HEIGHT)
    return false;
  return isSolid(grid.get(x, y, z));
}

/** Solidity for picking: a ray passes through everything outside the map as if it were air. */
export function pickableAt(grid: VoxelGrid, x: number, y: number, z: number): boolean {
  return inMap(x, y, z) && isSolid(grid.get(x, y, z));
}

/** Y of the first air cell above the highest solid block in the column. */
export function surfaceY(grid: VoxelGrid, x: number, z: number): number {
  for (let y = HEIGHT - 1; y >= 0; y--) {
    if (isSolid(grid.get(x, y, z)))
      return y + 1;
  }
  return 0;
}
