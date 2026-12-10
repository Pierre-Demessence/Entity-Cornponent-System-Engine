import { VoxelGrid } from '@pierre/ecs/modules/voxel';
import { describe, expect, it } from 'vitest';

import { Block } from './blocks';
import { CHUNK, chunkOf, collidesAt, HEIGHT, inMap, pickableAt, surfaceY } from './voxels';

/** Chunk columns `0..3` on both axes hold data. */
const hasData = (cx: number, cz: number): boolean => cx >= 0 && cx < 4 && cz >= 0 && cz < 4;
const SIDE = 4 * CHUNK;

/** A world whose floor is one layer of stone over the columns that hold data. */
function flatWorld(): VoxelGrid {
  const grid = new VoxelGrid({ chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK }, idType: 'uint8' });
  grid.fill({ x: 0, y: 0, z: 0 }, { x: SIDE, y: 1, z: SIDE }, Block.Stone);
  return grid;
}

describe('chunkOf', () => {
  it('floors a world coordinate to its chunk, negatives included', () => {
    expect(chunkOf(0)).toBe(0);
    expect(chunkOf(CHUNK - 1)).toBe(0);
    expect(chunkOf(CHUNK)).toBe(1);
    expect(chunkOf(-1)).toBe(-1);
    expect(chunkOf(-CHUNK)).toBe(-1);
    expect(chunkOf(-CHUNK - 1)).toBe(-2);
  });
});

describe('inMap', () => {
  it('covers the cells of a loaded chunk within the height and nothing else', () => {
    expect(inMap(hasData, 0, 0, 0)).toBe(true);
    expect(inMap(hasData, SIDE - 1, HEIGHT - 1, SIDE - 1)).toBe(true);
    expect(inMap(hasData, 0, -1, 0)).toBe(false);
    expect(inMap(hasData, 0, HEIGHT, 0)).toBe(false);
    expect(inMap(hasData, -1, 0, 0)).toBe(false);
    expect(inMap(hasData, 0, 0, -1)).toBe(false);
    expect(inMap(hasData, SIDE, 0, 0)).toBe(false);
    expect(inMap(hasData, 0, 0, SIDE)).toBe(false);
  });
});

describe('collidesAt', () => {
  it('is solid in a chunk without loaded data, whatever the grid holds there', () => {
    const grid = flatWorld();
    expect(collidesAt(grid, hasData, -1, 3, 3)).toBe(true);
    expect(collidesAt(grid, hasData, SIDE, 3, 3)).toBe(true);
    expect(collidesAt(grid, hasData, 3, 3, -1)).toBe(true);
    expect(collidesAt(grid, hasData, 3, 3, SIDE)).toBe(true);
    expect(grid.get(SIDE + 1, 3, 3)).toBe(Block.Air);
    expect(collidesAt(grid, hasData, SIDE + 1, 3, 3)).toBe(true);
  });

  it('is solid below the floor and open above the top, loaded or not', () => {
    const grid = flatWorld();
    expect(collidesAt(grid, hasData, 3, -1, 3)).toBe(true);
    expect(collidesAt(grid, hasData, -50, -1, 3)).toBe(true);
    expect(collidesAt(grid, hasData, 3, HEIGHT, 3)).toBe(false);
    expect(collidesAt(grid, hasData, -50, HEIGHT, 3)).toBe(false);
    expect(collidesAt(grid, hasData, 3, 20, 3)).toBe(false);
  });

  it('follows the blocks of a loaded chunk', () => {
    const grid = flatWorld();
    expect(collidesAt(grid, hasData, 3, 0, 3)).toBe(true);
    expect(collidesAt(grid, hasData, 3, 1, 3)).toBe(false);
    grid.set(3, 1, 3, Block.Dirt);
    expect(collidesAt(grid, hasData, 3, 1, 3)).toBe(true);
  });
});

describe('pickableAt', () => {
  it('picks solid blocks of a loaded chunk and treats everything else as air', () => {
    const grid = flatWorld();
    expect(pickableAt(grid, hasData, 3, 0, 3)).toBe(true);
    expect(pickableAt(grid, hasData, 3, 1, 3)).toBe(false);
    expect(pickableAt(grid, hasData, -1, 0, 3)).toBe(false);
    expect(pickableAt(grid, hasData, 3, -1, 3)).toBe(false);
    expect(pickableAt(grid, hasData, SIDE, 0, 3)).toBe(false);
    expect(pickableAt(grid, hasData, 3, HEIGHT, 3)).toBe(false);
  });

  it('is air in a chunk without loaded data even where the grid holds a block', () => {
    const grid = flatWorld();
    grid.set(SIDE + 1, 0, 3, Block.Stone);
    expect(pickableAt(grid, hasData, SIDE + 1, 0, 3)).toBe(false);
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
    expect(surfaceY(flatWorld(), SIDE + CHUNK, 0)).toBe(0);
  });
});
