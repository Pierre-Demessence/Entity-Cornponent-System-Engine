import type { Vec3 } from '../math';
import type { VoxelSource, VoxelVisibility } from './mesher';

import { describe, expect, it } from 'vitest';

import { downsampleVoxels, voxelArraySource } from './downsample';
import { VoxelGrid } from './voxel-grid';

const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A `w × h × d` array filled from `cells` (`[x, y, z, id]`), the rest empty. */
function arrayOf(size: Vec3, cells: readonly (readonly [number, number, number, number])[]): Uint32Array {
  const data = new Uint32Array(size.x * size.y * size.z);
  for (const [x, y, z, id] of cells)
    data[x + size.x * (y + size.y * z)] = id;
  return data;
}

function shrink(size: Vec3, cells: readonly (readonly [number, number, number, number])[], level = 1, visibility?: (id: number) => VoxelVisibility): number[] {
  const source = voxelArraySource(arrayOf(size, cells), v3(0, 0, 0), size);
  return [...downsampleVoxels(source, { min: v3(0, 0, 0), size }, level, { visibility })];
}

/** The same result as one halving of a plain per-cell reading of the rule, for the random test. */
function reference(data: ArrayLike<number>, w: number, h: number, d: number): { data: number[]; h: number; w: number; d: number } {
  const nw = Math.ceil(w / 2);
  const nh = Math.ceil(h / 2);
  const nd = Math.ceil(d / 2);
  const out: number[] = [];
  for (let z = 0; z < nd; z++) {
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        const layers: number[][] = [[], []];
        let total = 0;
        let filled = 0;
        for (let dz = 0; dz < 2; dz++) {
          for (let dy = 0; dy < 2; dy++) {
            for (let dx = 0; dx < 2; dx++) {
              const cx = 2 * x + dx;
              const cy = 2 * y + dy;
              const cz = 2 * z + dz;
              if (cx >= w || cy >= h || cz >= d)
                continue;
              total++;
              const id = data[cx + w * (cy + h * cz)]!;
              if (id !== 0) {
                filled++;
                layers[dy]!.push(id);
              }
            }
          }
        }
        const pool = layers[1]!.length > 0 ? layers[1]! : layers[0]!;
        const tally = new Map<number, number>();
        for (const id of pool)
          tally.set(id, (tally.get(id) ?? 0) + 1);
        const ranked = [...tally].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
        out.push(filled * 2 < total ? 0 : ranked[0]![0]);
      }
    }
  }
  return { d: nd, data: out, h: nh, w: nw };
}

describe('downsampleVoxels', () => {
  it('copies at level 0, from a get-only source too', () => {
    const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint8' });
    grid.set(1, 0, 2, 7);
    grid.set(3, 1, 0, 9);
    const getOnly: VoxelSource = { get: (x, y, z) => grid.get(x, y, z) };
    const region = { min: v3(0, 0, 0), size: v3(4, 2, 3) };
    const expected = [...grid.readRegion(region.min, region.size)];
    expect([...downsampleVoxels(grid, region, 0)]).toEqual(expected);
    expect([...downsampleVoxels(getOnly, region, 0)]).toEqual(expected);
  });

  it('sizes the result ceil(size / 2^level) per axis, x fastest', () => {
    const size = v3(5, 3, 9);
    const source = voxelArraySource(new Uint32Array(5 * 3 * 9), v3(0, 0, 0), size);
    const region = { min: v3(0, 0, 0), size };
    expect(downsampleVoxels(source, region, 1)).toHaveLength(3 * 2 * 5);
    expect(downsampleVoxels(source, region, 2)).toHaveLength(2 * 1 * 3);
    expect(downsampleVoxels(source, region, 3)).toHaveLength(2);
    expect(downsampleVoxels(source, region, 16)).toHaveLength(1);
    const x = shrink(v3(4, 2, 2), [[2, 0, 0, 5], [2, 1, 0, 5], [3, 0, 0, 5], [3, 1, 0, 5], [2, 0, 1, 5], [2, 1, 1, 5], [3, 0, 1, 5], [3, 1, 1, 5]]);
    expect(x).toEqual([0, 5]);
  });

  it('keeps a group that is at least half full and drops one below', () => {
    const group = (n: number): number[] => shrink(v3(2, 2, 2), Array.from({ length: n }, (_, i) => [i & 1, (i >> 1) & 1, i >> 2, 3] as const));
    expect(group(3)).toEqual([0]);
    expect(group(4)).toEqual([3]);
    expect(group(8)).toEqual([3]);
    expect(group(0)).toEqual([0]);
  });

  it('judges a group cut by an odd edge against the cells it has', () => {
    // 3 wide: the second group holds one column of cells (x = 2) only.
    const size = v3(3, 1, 1);
    expect(shrink(size, [[2, 0, 0, 4]])).toEqual([0, 4]);
    // 3 × 3 × 1: the corner group has a single cell.
    expect(shrink(v3(3, 3, 1), [[2, 2, 0, 6]])).toEqual([0, 0, 0, 6]);
    // 3 wide, 2 cells filled of 4 in the full group: half is enough.
    expect(shrink(v3(3, 2, 1), [[0, 0, 0, 1], [1, 0, 0, 1]])).toEqual([1, 0]);
  });

  it('takes the most common id of the upper layer, else of the lower layer', () => {
    const size = v3(2, 2, 2);
    // Upper layer (y = 1) is grass over a dirt lower layer.
    expect(shrink(size, [[0, 0, 0, 2], [1, 0, 0, 2], [0, 0, 1, 2], [1, 0, 1, 2], [0, 1, 0, 1], [1, 1, 0, 1]])).toEqual([1]);
    // Upper layer empty: the lower one speaks.
    expect(shrink(size, [[0, 0, 0, 2], [1, 0, 0, 2], [0, 0, 1, 3], [1, 0, 1, 2]])).toEqual([2]);
    // A lone upper cell outvotes a full lower layer.
    expect(shrink(size, [[0, 0, 0, 2], [1, 0, 0, 2], [0, 0, 1, 2], [1, 0, 1, 2], [1, 1, 1, 8]])).toEqual([8]);
  });

  it('gives a tie to the smaller id', () => {
    expect(shrink(v3(2, 2, 2), [[0, 1, 0, 9], [1, 1, 0, 4], [0, 0, 0, 1], [1, 0, 0, 1]])).toEqual([4]);
    expect(shrink(v3(2, 2, 2), [[0, 1, 0, 4], [1, 1, 0, 9], [0, 0, 0, 1], [1, 0, 0, 1]])).toEqual([4]);
    expect(shrink(v3(2, 2, 2), [[0, 0, 0, 5], [1, 0, 0, 3], [0, 0, 1, 5], [1, 0, 1, 3]])).toEqual([3]);
  });

  it('builds a level by halvings, so a coarse cell reads the halved ids', () => {
    // A slab two cells thick, id 1 under id 2: level 2 reads the cells level 1 produced.
    const size = v3(4, 4, 4);
    const cells: [number, number, number, number][] = [];
    for (let z = 0; z < 4; z++) {
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          if (y < 2)
            cells.push([x, y, z, y < 1 ? 1 : 2]);
        }
      }
    }
    expect(shrink(size, cells, 1)).toEqual([2, 2, 0, 0, 2, 2, 0, 0]);
    // The four filled coarse cells are the lower layer of the one group; its upper layer is empty.
    expect(shrink(size, cells, 2)).toEqual([2]);
  });

  it('counts a translucent id as non-empty, and a custom empty id as empty', () => {
    const visibility = (id: number): VoxelVisibility => (id === 5 ? 'empty' : id === 2 ? 'translucent' : 'opaque');
    const size = v3(2, 2, 2);
    expect(shrink(size, [[0, 0, 0, 2], [1, 0, 0, 2], [0, 0, 1, 2], [1, 0, 1, 2]], 1, visibility)).toEqual([2]);
    expect(shrink(size, [[0, 0, 0, 5], [1, 0, 0, 5], [0, 0, 1, 5], [1, 0, 1, 5], [0, 1, 0, 5], [1, 1, 0, 5]], 1, visibility)).toEqual([0]);
  });

  it('asks visibility once per distinct id', () => {
    const asked: number[] = [];
    const visibility = (id: number): VoxelVisibility => {
      asked.push(id);
      return 'opaque';
    };
    shrink(v3(4, 4, 4), Array.from({ length: 64 }, (_, i) => [i & 3, (i >> 2) & 3, i >> 4, 1 + (i % 3)] as const), 2, visibility);
    expect(asked.toSorted()).toEqual([1, 2, 3]);
  });

  it('reads a region from a grid across chunks, with min offset and a readRegion-less source alike', () => {
    const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint8' });
    const random = rng(11);
    for (let i = 0; i < 300; i++)
      grid.set(Math.floor(random() * 12) - 4, Math.floor(random() * 8), Math.floor(random() * 12) - 4, 1 + Math.floor(random() * 4));
    const region = { min: v3(-3, 1, -2), size: v3(7, 6, 5) };
    const viaGrid = downsampleVoxels(grid, region, 2);
    const viaGet = downsampleVoxels({ get: (x, y, z) => grid.get(x, y, z) }, region, 2);
    expect([...viaGet]).toEqual([...viaGrid]);
    expect(viaGrid).toHaveLength(2 * 2 * 2);
  });

  it('matches a per-cell reading of the rule on random data, level by level', () => {
    const random = rng(42);
    for (let round = 0; round < 40; round++) {
      const w = 1 + Math.floor(random() * 9);
      const h = 1 + Math.floor(random() * 9);
      const d = 1 + Math.floor(random() * 9);
      const data = new Uint32Array(w * h * d);
      const density = random();
      for (let i = 0; i < data.length; i++)
        data[i] = random() < density ? 1 + Math.floor(random() * 3) : 0;
      let expected: { d: number; data: number[]; h: number; w: number } = { d, data: [...data], h, w };
      for (let level = 1; level <= 4; level++) {
        expected = reference(expected.data, expected.w, expected.h, expected.d);
        const source = voxelArraySource(data, v3(0, 0, 0), v3(w, h, d));
        const actual = downsampleVoxels(source, { min: v3(0, 0, 0), size: v3(w, h, d) }, level);
        expect([...actual]).toEqual(expected.data);
      }
    }
  });

  it('writes into out when given, leaving the cells beyond the result alone', () => {
    const size = v3(4, 2, 2);
    const source = voxelArraySource(arrayOf(size, [[0, 0, 0, 1], [1, 0, 0, 1], [0, 0, 1, 1], [1, 0, 1, 1]]), v3(0, 0, 0), size);
    const out = new Uint8Array(5).fill(99);
    const result = downsampleVoxels(source, { min: v3(0, 0, 0), size }, 1, { out });
    expect(result).toBe(out);
    expect([...out]).toEqual([1, 0, 99, 99, 99]);
    expect(() => downsampleVoxels(source, { min: v3(0, 0, 0), size }, 1, { out: new Uint8Array(1) })).toThrow(RangeError);
  });

  it('writes into out after intermediate halvings at level 2', () => {
    const size = v3(4, 4, 4);
    const data = new Uint32Array(64);
    for (let i = 0; i < data.length; i++)
      data[i] = i % 3 === 0 ? 0 : 1 + (i % 5);
    const source = voxelArraySource(data, v3(0, 0, 0), size);
    const region = { min: v3(0, 0, 0), size };
    const expected = downsampleVoxels(source, region, 2);
    const out = new Uint8Array(3).fill(99);
    const result = downsampleVoxels(source, region, 2, { out });
    expect(result).toBe(out);
    expect(expected).toHaveLength(1);
    expect(out[0]).toBe(expected[0]);
    expect([...out.subarray(1)]).toEqual([99, 99]);
  });

  it('returns an empty array for an empty region', () => {
    const source = voxelArraySource(new Uint32Array(0), v3(0, 0, 0), v3(0, 0, 0));
    expect(downsampleVoxels(source, { min: v3(0, 0, 0), size: v3(0, 3, 3) }, 2)).toHaveLength(0);
  });

  it('throws RangeError for a bad level, size, min or visibility answer', () => {
    const source = voxelArraySource(new Uint32Array(8), v3(0, 0, 0), v3(2, 2, 2));
    const region = { min: v3(0, 0, 0), size: v3(2, 2, 2) };
    for (const level of [-1, 1.5, 17, Number.NaN, Infinity])
      expect(() => downsampleVoxels(source, region, level)).toThrow(RangeError);
    for (const size of [v3(-1, 2, 2), v3(2, 1.5, 2), v3(2, 2, Number.NaN)])
      expect(() => downsampleVoxels(source, { min: v3(0, 0, 0), size }, 1)).toThrow(RangeError);
    expect(() => downsampleVoxels(source, { min: v3(Number.NaN, 0, 0), size: v3(2, 2, 2) }, 1)).toThrow(RangeError);
    const bad = voxelArraySource(new Uint32Array(8).fill(1), v3(0, 0, 0), v3(2, 2, 2));
    expect(() => downsampleVoxels(bad, region, 1, { visibility: () => 'solid' as unknown as VoxelVisibility })).toThrow(RangeError);
    expect(() => downsampleVoxels({ get: () => 0, readRegion: () => new Uint32Array(3) }, region, 1)).toThrow(RangeError);
  });
});

describe('voxelArraySource', () => {
  it('reads the box and returns 0 outside it', () => {
    const data = Uint8Array.from({ length: 2 * 3 * 2 }, (_, i) => i + 1);
    const source = voxelArraySource(data, v3(-1, 5, 2), v3(2, 3, 2));
    expect(source.get(-1, 5, 2)).toBe(1);
    expect(source.get(0, 5, 2)).toBe(2);
    expect(source.get(-1, 6, 2)).toBe(3);
    expect(source.get(0, 7, 3)).toBe(12);
    expect(source.get(1, 5, 2)).toBe(0);
    expect(source.get(-2, 5, 2)).toBe(0);
    expect(source.get(-1, 8, 2)).toBe(0);
    expect(source.get(-1, 5, 4)).toBe(0);
    expect(source.get(-0.5, 5.9, 2.1)).toBe(source.get(-1, 5, 2));
    expect(source.get(Number.NaN, 5, 2)).toBe(0);
  });

  it('copies a region that overlaps the box, with zeros where it does not', () => {
    const data = Uint8Array.from({ length: 2 * 2 * 2 }, (_, i) => i + 1);
    const source = voxelArraySource(data, v3(0, 0, 0), v3(2, 2, 2));
    const region = v3(-1, -1, 0);
    const size = v3(4, 3, 2);
    const copied = source.readRegion!(region, size);
    const expected: number[] = [];
    for (let z = 0; z < 2; z++) {
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 4; x++)
          expected.push(source.get(region.x + x, region.y + y, region.z + z));
      }
    }
    expect(Array.from(copied)).toEqual(expected);
    expect(source.readRegion!(v3(10, 10, 10), v3(2, 2, 2))).toEqual(new Uint32Array(8));
  });

  it('floors a fractional min and throws RangeError for bad input', () => {
    const source = voxelArraySource(Uint8Array.of(7), v3(2.9, 0, 0), v3(1, 1, 1));
    expect(source.get(2, 0, 0)).toBe(7);
    expect(() => voxelArraySource(new Uint8Array(8), v3(0, 0, 0), v3(2, 2, 3))).toThrow(RangeError);
    expect(() => voxelArraySource(new Uint8Array(8), v3(0, 0, 0), v3(-1, 2, 2))).toThrow(RangeError);
    expect(() => voxelArraySource(new Uint8Array(8), v3(0, 0, 0), v3(1.5, 2, 2))).toThrow(RangeError);
    expect(() => voxelArraySource(new Uint8Array(8), v3(Infinity, 0, 0), v3(2, 2, 2))).toThrow(RangeError);
  });
});
