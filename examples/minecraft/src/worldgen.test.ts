import type { VoxelData } from '@pierre/ecs/modules/voxel';

import { VoxelGrid } from '@pierre/ecs/modules/voxel';
import { describe, expect, it } from 'vitest';

import { Block } from './blocks';
import { CHUNK, HEIGHT, surfaceY, WORLD_SIZE } from './voxels';
import { generateTerrain, heightAt, SEA_LEVEL } from './worldgen';

const SMALL = 48;

function makeGrid(): VoxelGrid {
  return new VoxelGrid({ chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK }, idType: 'uint8' });
}

function generate(seed: number, size = SMALL): VoxelGrid {
  const grid = makeGrid();
  generateTerrain(grid, seed, { x: size, y: HEIGHT, z: size });
  return grid;
}

/** Every cell of the `size` × `HEIGHT` × `size` map, x fastest, then y, then z. */
function cells(grid: VoxelGrid, size: number): VoxelData {
  return grid.readRegion({ x: 0, y: 0, z: 0 }, { x: size, y: HEIGHT, z: size });
}

/** FNV-1a over the map in x, then z, then y order: the order of the hash recorded before the grid moved to the voxel module. */
function fnv1a(grid: VoxelGrid, size: number): string {
  const data = cells(grid, size);
  let h = 0x811C9DC5;
  for (let x = 0; x < size; x++) {
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < HEIGHT; y++) {
        h ^= data[x + size * (y + HEIGHT * z)]!;
        h = Math.imul(h, 0x01000193) >>> 0;
      }
    }
  }
  return h.toString(16);
}

describe('heightAt', () => {
  it('is deterministic per seed and differs across seeds', () => {
    expect(heightAt(10, 20, 5)).toBe(heightAt(10, 20, 5));
    expect(heightAt(10, 20, 5)).not.toBe(heightAt(10, 20, 6));
  });

  it('stays within a playable band around sea level', () => {
    for (let x = 0; x < 200; x += 7) {
      for (let z = 0; z < 200; z += 7) {
        const h = heightAt(x, z, 1337);
        expect(h).toBeGreaterThan(SEA_LEVEL - 20);
        expect(h).toBeLessThan(46);
      }
    }
  });
});

describe('generateTerrain', () => {
  it('fills every cell of the 96 x 48 x 96 map for seed 1337 exactly as before the voxel module', () => {
    expect(fnv1a(generate(1337, WORLD_SIZE), WORLD_SIZE)).toBe('4c9cab91');
  });

  it('is deterministic for a seed', () => {
    expect(cells(generate(3), SMALL)).toEqual(cells(generate(3), SMALL));
    expect(cells(generate(3), SMALL)).not.toEqual(cells(generate(4), SMALL));
  });

  it('writes nothing outside the map size it is given', () => {
    const grid = generate(1337);
    const east = grid.readRegion({ x: SMALL, y: 0, z: 0 }, { x: 4, y: HEIGHT, z: SMALL });
    const south = grid.readRegion({ x: 0, y: 0, z: SMALL }, { x: SMALL, y: HEIGHT, z: 4 });
    expect(east.every(id => id === Block.Air)).toBe(true);
    expect(south.every(id => id === Block.Air)).toBe(true);
  });

  it('fills the floor and leaves the top open', () => {
    const grid = generate(1337);
    for (let x = 0; x < SMALL; x += 6) {
      for (let z = 0; z < SMALL; z += 6) {
        expect(grid.get(x, 0, z)).not.toBe(Block.Air);
        expect(grid.get(x, HEIGHT - 1, z)).toBe(Block.Air);
      }
    }
  });

  it('dresses the surface with grass, dirt and stone, and plants trees', () => {
    const counts = new Map<number, number>();
    for (const id of cells(generate(1337), SMALL))
      counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const id of [Block.Grass, Block.Dirt, Block.Stone, Block.Wood, Block.Leaves])
      expect(counts.get(id) ?? 0).toBeGreaterThan(0);
  });

  it('carves caves: some air sits below a solid cell', () => {
    const grid = generate(1337);
    let buried = 0;
    for (let x = 0; x < SMALL; x++) {
      for (let z = 0; z < SMALL; z++) {
        for (let y = 3; y < surfaceY(grid, x, z) - 2; y++) {
          if (grid.get(x, y, z) === Block.Air)
            buried += 1;
        }
      }
    }
    expect(buried).toBeGreaterThan(0);
  });
});
