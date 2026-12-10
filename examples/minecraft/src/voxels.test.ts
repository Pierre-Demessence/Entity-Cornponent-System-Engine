import { VoxelGrid } from '@pierre/ecs/modules/voxel';
import { describe, expect, it } from 'vitest';

import { Block } from './blocks';
import { CHUNK, collidesAt, HEIGHT, inMap, pickableAt, surfaceY, WORLD_SIZE } from './voxels';

/** A map whose floor is one layer of stone. */
function flatWorld(): VoxelGrid {
  const grid = new VoxelGrid({ chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK }, idType: 'uint8' });
  grid.fill({ x: 0, y: 0, z: 0 }, { x: WORLD_SIZE, y: 1, z: WORLD_SIZE }, Block.Stone);
  return grid;
}

describe('inMap', () => {
  it('covers the map and nothing beyond its sides, floor or ceiling', () => {
    expect(inMap(0, 0, 0)).toBe(true);
    expect(inMap(WORLD_SIZE - 1, HEIGHT - 1, WORLD_SIZE - 1)).toBe(true);
    expect(inMap(-1, 0, 0)).toBe(false);
    expect(inMap(0, -1, 0)).toBe(false);
    expect(inMap(0, 0, -1)).toBe(false);
    expect(inMap(WORLD_SIZE, 0, 0)).toBe(false);
    expect(inMap(0, HEIGHT, 0)).toBe(false);
    expect(inMap(0, 0, WORLD_SIZE)).toBe(false);
  });
});

describe('collidesAt', () => {
  it('collides with the side walls and floor but not the sky above', () => {
    const grid = flatWorld();
    expect(collidesAt(grid, -1, 3, 3)).toBe(true);
    expect(collidesAt(grid, WORLD_SIZE, 3, 3)).toBe(true);
    expect(collidesAt(grid, 3, 3, -1)).toBe(true);
    expect(collidesAt(grid, 3, 3, WORLD_SIZE)).toBe(true);
    expect(collidesAt(grid, 3, -1, 3)).toBe(true);
    expect(collidesAt(grid, 3, HEIGHT, 3)).toBe(false);
    expect(collidesAt(grid, 3, 20, 3)).toBe(false);
  });

  it('follows the blocks inside the map', () => {
    const grid = flatWorld();
    expect(collidesAt(grid, 3, 0, 3)).toBe(true);
    expect(collidesAt(grid, 3, 1, 3)).toBe(false);
    grid.set(3, 1, 3, Block.Dirt);
    expect(collidesAt(grid, 3, 1, 3)).toBe(true);
  });
});

describe('pickableAt', () => {
  it('picks solid blocks inside the map and treats everything outside as air', () => {
    const grid = flatWorld();
    expect(pickableAt(grid, 3, 0, 3)).toBe(true);
    expect(pickableAt(grid, 3, 1, 3)).toBe(false);
    expect(pickableAt(grid, -1, 0, 3)).toBe(false);
    expect(pickableAt(grid, 3, -1, 3)).toBe(false);
    expect(pickableAt(grid, WORLD_SIZE, 0, 3)).toBe(false);
    expect(pickableAt(grid, 3, HEIGHT, 3)).toBe(false);
  });
});

describe('surfaceY', () => {
  it('finds the surface of a column', () => {
    const grid = flatWorld();
    grid.set(2, 1, 2, Block.Dirt);
    expect(surfaceY(grid, 1, 1)).toBe(1);
    expect(surfaceY(grid, 2, 2)).toBe(2);
  });

  it('reads an empty column as 0', () => {
    expect(surfaceY(flatWorld(), WORLD_SIZE + CHUNK, 0)).toBe(0);
  });
});
