import type { VoxelData } from '@pierre/ecs/modules/voxel';

import { VoxelGrid } from '@pierre/ecs/modules/voxel';
import { describe, expect, it } from 'vitest';

import { Block } from './blocks';
import { CHUNK, HEIGHT } from './voxels';
import { generateChunk, generateRegion, heightAt, SEA_LEVEL } from './worldgen';

/** The 6 × 6-chunk square the ground hash was recorded over. */
const WORLD_SIZE = 6 * CHUNK;

const SMALL = 48;
const SEED = 1337;

/**
 * Mean sharpness of the window-maximum columns of the hills-and-bump terrain
 * this replaced, over the same 96 × 96 area. It had no column above
 * `SEA_LEVEL + 12`, so its peaks are those above `SEA_LEVEL + 2` (10 of them).
 */
const BEFORE_SHARPNESS = 0.353;

/** The block at a cell of a region that starts at its own origin, laid out x fastest, then y, then z. */
function at(data: ArrayLike<number>, width: number, x: number, y: number, z: number): number {
  return data[x + width * (y + HEIGHT * z)]!;
}

/** Generate the `chunksX` × `chunksZ` chunks from (`cx0`, `cz0`) one by one into a grid, as the game does. */
function assemble(cx0: number, cz0: number, chunksX: number, chunksZ: number, seed: number): VoxelGrid {
  const grid = new VoxelGrid({ chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK }, idType: 'uint8' });
  for (let cz = cz0; cz < cz0 + chunksZ; cz++) {
    for (let cx = cx0; cx < cx0 + chunksX; cx++)
      grid.writeRegion({ x: cx * CHUNK, y: 0, z: cz * CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK }, generateChunk(cx, cz, seed));
  }
  return grid;
}

function readAll(grid: VoxelGrid, x0: number, z0: number, width: number, depth: number): VoxelData {
  return grid.readRegion({ x: x0, y: 0, z: z0 }, { x: width, y: HEIGHT, z: depth });
}

/**
 * FNV-1a over a `size` × `HEIGHT` × `size` region in x, then z, then y order,
 * with trees read as air: the order and loop of the hash recorded from the
 * ground the map had before trees were drawn per chunk.
 */
function groundHash(data: ArrayLike<number>, size: number): string {
  let h = 0x811C9DC5;
  for (let x = 0; x < size; x++) {
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < HEIGHT; y++) {
        const id = at(data, size, x, y, z);
        h ^= id === Block.Wood || id === Block.Leaves ? Block.Air : id;
        h = Math.imul(h, 0x01000193) >>> 0;
      }
    }
  }
  return h.toString(16);
}

/** Columns where a trunk starts on grass: [x, z] of every tree root of a region. */
function treeRoots(data: ArrayLike<number>, width: number, depth: number): [number, number][] {
  const roots: [number, number][] = [];
  for (let x = 0; x < width; x++) {
    for (let z = 0; z < depth; z++) {
      for (let y = 1; y < HEIGHT; y++) {
        if (at(data, width, x, y, z) === Block.Wood && at(data, width, x, y - 1, z) === Block.Grass)
          roots.push([x, z]);
      }
    }
  }
  return roots;
}

describe('heightAt', () => {
  it('is deterministic per seed and differs across seeds', () => {
    expect(heightAt(10, 20, 5)).toBe(heightAt(10, 20, 5));
    expect(heightAt(10, 20, 5)).not.toBe(heightAt(10, 20, 6));
  });

  it('stays within a playable band around sea level', () => {
    for (let x = 0; x < 200; x += 7) {
      for (let z = 0; z < 200; z += 7) {
        const h = heightAt(x, z, SEED);
        expect(h).toBeGreaterThan(SEA_LEVEL - 20);
        expect(h).toBeLessThan(46);
      }
    }
  });

  it('raises sharp ridged peaks over the 96 x 96 area at the origin', () => {
    const area = 96;
    const reach = 4;
    const ring = [[reach, 0], [-reach, 0], [0, reach], [0, -reach], [reach, reach], [reach, -reach], [-reach, reach], [-reach, -reach]] as const;
    const sharpness: number[] = [];
    for (let x = 0; x < area; x++) {
      for (let z = 0; z < area; z++) {
        const peak = heightAt(x, z, SEED);
        if (peak <= SEA_LEVEL + 12)
          continue;
        let isWindowMax = true;
        for (let dx = -reach; dx <= reach && isWindowMax; dx++) {
          for (let dz = -reach; dz <= reach; dz++) {
            if (heightAt(x + dx, z + dz, SEED) > peak) {
              isWindowMax = false;
              break;
            }
          }
        }
        if (!isWindowMax)
          continue;
        const around = ring.reduce((sum, [dx, dz]) => sum + heightAt(x + dx, z + dz, SEED), 0) / ring.length;
        sharpness.push((peak - around) / (peak - SEA_LEVEL));
      }
    }
    expect(sharpness.length).toBeGreaterThanOrEqual(3);
    const mean = sharpness.reduce((sum, s) => sum + s, 0) / sharpness.length;
    expect(mean).toBeGreaterThanOrEqual(1.5 * BEFORE_SHARPNESS);
  });
});

describe('generateChunk', () => {
  it('fills the ground of the 96 x 48 x 96 map for seed 1337 as recorded, ridged mountains included', () => {
    const map = readAll(assemble(0, 0, WORLD_SIZE / CHUNK, WORLD_SIZE / CHUNK, SEED), 0, 0, WORLD_SIZE, WORLD_SIZE);
    expect(groundHash(map, WORLD_SIZE)).toBe('5d9bfe65');
  });

  it('leaves the top cell open under the tallest spires, overhang included', () => {
    // Columns of seeds 3 and 99 where the spire reached the world's ceiling with a 31-cell crest height.
    for (const [x, z, seed] of [[-736, 467, 3], [461, -763, 99]] as const) {
      const column = generateRegion(x, z, 1, 1, seed);
      expect(at(column, 1, 0, HEIGHT - 1, 0)).toBe(Block.Air);
      expect(at(column, 1, 0, HEIGHT - 2, 0)).toBe(Block.Air);
    }
  });

  it('returns one column in the layout of the grid, deterministic for a chunk and a seed', () => {
    const chunk = generateChunk(2, -3, 3);
    expect(chunk).toHaveLength(CHUNK * HEIGHT * CHUNK);
    expect(chunk).toEqual(generateChunk(2, -3, 3));
    expect(chunk).not.toEqual(generateChunk(2, -3, 4));
    expect(chunk).not.toEqual(generateChunk(3, -3, 3));
  });

  it('assembles chunks generated one by one into the region generated in one pass, trees across borders included', () => {
    const reference = generateRegion(-2 * CHUNK, -2 * CHUNK, 5 * CHUNK, 5 * CHUNK, SEED);
    const assembled = readAll(assemble(-2, -2, 5, 5, SEED), -2 * CHUNK, -2 * CHUNK, 5 * CHUNK, 5 * CHUNK);
    expect(assembled).toEqual(reference);
  });

  it('has trees rooted 1 or 2 cells from a chunk border whose canopy the chunk beyond holds, generated alone', () => {
    const size = 5 * CHUNK;
    const region = generateRegion(0, 0, size, size, SEED);
    // Each side: the local coordinate of the root, how far its canopy reaches over the border, the step to the chunk beyond.
    const sides = [
      { axis: 'x', local: CHUNK - 1, over: 1, step: 1 },
      { axis: 'x', local: CHUNK - 2, over: 2, step: 1 },
      { axis: 'x', local: 0, over: 1, step: -1 },
      { axis: 'x', local: 1, over: 2, step: -1 },
      { axis: 'z', local: CHUNK - 1, over: 1, step: 1 },
      { axis: 'z', local: CHUNK - 2, over: 2, step: 1 },
      { axis: 'z', local: 0, over: 1, step: -1 },
      { axis: 'z', local: 1, over: 2, step: -1 },
    ] as const;
    const crossings = { 1: 0, 2: 0 };
    for (const [x, z] of treeRoots(region, size, size)) {
      for (const side of sides) {
        if ((side.axis === 'x' ? x : z) % CHUNK !== side.local)
          continue;
        const ncx = Math.floor(x / CHUNK) + (side.axis === 'x' ? side.step : 0);
        const ncz = Math.floor(z / CHUNK) + (side.axis === 'z' ? side.step : 0);
        if (ncx < 0 || ncz < 0 || ncx >= 5 || ncz >= 5)
          continue;
        const beyond = generateChunk(ncx, ncz, SEED);
        let leaves = 0;
        for (let lx = 0; lx < CHUNK; lx++) {
          for (let lz = 0; lz < CHUNK; lz++) {
            for (let y = 0; y < HEIGHT; y++) {
              const expected = at(region, size, ncx * CHUNK + lx, y, ncz * CHUNK + lz);
              expect(at(beyond, CHUNK, lx, y, lz)).toBe(expected);
              // The canopy's farthest cells on the root's row or column, in the first `over` cells beyond the border.
              const depthBeyond = side.step === 1 ? (side.axis === 'x' ? lx : lz) : CHUNK - 1 - (side.axis === 'x' ? lx : lz);
              const along = side.axis === 'x' ? lz : lx;
              const rootAlong = side.axis === 'x' ? z % CHUNK : x % CHUNK;
              if (depthBeyond < side.over && along === rootAlong && expected === Block.Leaves)
                leaves += 1;
            }
          }
        }
        if (leaves > 0)
          crossings[side.over] += 1;
      }
    }
    expect(crossings[1]).toBeGreaterThan(0);
    expect(crossings[2]).toBeGreaterThan(0);
  });

  it('is the same cell by cell whichever way the world is cut into regions', () => {
    const whole = generateRegion(-40, 10, 80, 60, SEED);
    const left = generateRegion(-40, 10, 33, 60, SEED);
    const right = generateRegion(-7, 10, 47, 60, SEED);
    for (let x = 0; x < 80; x++) {
      for (let z = 0; z < 60; z++) {
        for (let y = 0; y < HEIGHT; y++) {
          const part = x < 33 ? at(left, 33, x, y, z) : at(right, 47, x - 33, y, z);
          expect(part).toBe(at(whole, 80, x, y, z));
        }
      }
    }
  });

  it('differs across seeds', () => {
    expect(generateRegion(0, 0, SMALL, SMALL, 3)).not.toEqual(generateRegion(0, 0, SMALL, SMALL, 4));
  });

  it('fills the floor and leaves the top open', () => {
    const region = generateRegion(0, 0, SMALL, SMALL, SEED);
    for (let x = 0; x < SMALL; x += 6) {
      for (let z = 0; z < SMALL; z += 6) {
        expect(at(region, SMALL, x, 0, z)).not.toBe(Block.Air);
        expect(at(region, SMALL, x, HEIGHT - 1, z)).toBe(Block.Air);
      }
    }
  });

  it('dresses the surface with grass, dirt and stone, and plants trees', () => {
    const counts = new Map<number, number>();
    for (const id of generateRegion(0, 0, SMALL, SMALL, SEED))
      counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const id of [Block.Grass, Block.Dirt, Block.Stone, Block.Wood, Block.Leaves])
      expect(counts.get(id) ?? 0).toBeGreaterThan(0);
  });

  it('roots every tree on grass with a trunk of 4 or 5 cells topped by leaves', () => {
    const size = 3 * CHUNK;
    const region = generateRegion(0, 0, size, size, SEED);
    const roots = treeRoots(region, size, size);
    expect(roots.length).toBeGreaterThan(0);
    for (const [x, z] of roots) {
      let y = 1;
      while (at(region, size, x, y, z) !== Block.Wood)
        y += 1;
      let height = 0;
      while (at(region, size, x, y + height, z) === Block.Wood)
        height += 1;
      expect([4, 5]).toContain(height);
      expect(at(region, size, x, y + height, z)).toBe(Block.Leaves);
    }
  });

  it('carves caves: some air sits below a solid cell', () => {
    const region = generateRegion(0, 0, SMALL, SMALL, SEED);
    let buried = 0;
    for (let x = 0; x < SMALL; x++) {
      for (let z = 0; z < SMALL; z++) {
        let top = HEIGHT - 1;
        while (top > 0 && at(region, SMALL, x, top, z) === Block.Air)
          top -= 1;
        for (let y = 3; y < top - 2; y++) {
          if (at(region, SMALL, x, y, z) === Block.Air)
            buried += 1;
        }
      }
    }
    expect(buried).toBeGreaterThan(0);
  });
});
