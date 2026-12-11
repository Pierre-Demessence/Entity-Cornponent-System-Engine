import type { Vec3 } from '../math';
import type { VoxelLightOptions } from './light';
import type { VoxelRegion, VoxelSource } from './mesher';

import { describe, expect, it, vi } from 'vitest';

import { computeVoxelLight, VOXEL_LIGHT_MAX } from './light';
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

/** A source over a `w × h × d` array of ids at the origin; everything outside reads `0`. */
function arraySource(size: Vec3, cells: readonly (readonly [number, number, number, number])[]): VoxelSource {
  const data = new Uint8Array(size.x * size.y * size.z);
  for (const [x, y, z, id] of cells)
    data[x + size.x * (y + size.y * z)] = id;
  return {
    get: (x, y, z) => (x >= 0 && y >= 0 && z >= 0 && x < size.x && y < size.y && z < size.z ? data[x + size.x * (y + size.y * z)]! : 0),
  };
}

function lightOf(source: VoxelSource, size: Vec3, options?: VoxelLightOptions, min = v3(0, 0, 0)): { at: (x: number, y: number, z: number) => [sky: number, block: number]; data: Uint8Array } {
  const data = computeVoxelLight(source, { min, size }, options);
  return {
    data,
    at: (x, y, z) => {
      const v = data[x + size.x * (y + size.y * z)]!;
      return [v >> 4, v & 15];
    },
  };
}

/**
 * The rules read cell by cell and repeated until nothing changes: the independent
 * check of the flood fill.
 */
function bruteForce(
  ids: ArrayLike<number>,
  region: VoxelRegion,
  sky: number | undefined,
  opacity: (id: number) => number,
  emission: (id: number) => number,
): Uint8Array {
  const { x: w, y: h, z: d } = region.size;
  const at = (x: number, y: number, z: number): number => x + w * (y + h * z);
  const inside = (x: number, y: number, z: number): boolean => x >= 0 && y >= 0 && z >= 0 && x < w && y < h && z < d;
  const isOpen = (y: number): boolean => sky !== undefined && region.min.y + y >= sky;
  const skyLight = new Int32Array(w * h * d);
  const blockLight = new Int32Array(w * h * d);
  for (let z = 0; z < d; z++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (isOpen(y))
          skyLight[at(x, y, z)] = 15;
        else
          blockLight[at(x, y, z)] = emission(ids[at(x, y, z)]!);
      }
    }
  }
  const dirs: readonly (readonly [number, number, number])[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (let changed = true; changed;) {
    changed = false;
    for (let z = 0; z < d; z++) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (isOpen(y))
            continue;
          const i = at(x, y, z);
          const op = opacity(ids[i]!);
          let nextSky = skyLight[i]!;
          let nextBlock = blockLight[i]!;
          for (const [dx, dy, dz] of dirs) {
            const nx = x + dx;
            const ny = y + dy;
            const nz = z + dz;
            // The row above the region's top may itself be open sky.
            let neighbourSky = 0;
            let neighbourBlock = 0;
            if (inside(nx, ny, nz)) {
              neighbourSky = skyLight[at(nx, ny, nz)]!;
              neighbourBlock = blockLight[at(nx, ny, nz)]!;
            }
            else if (sky !== undefined && region.min.y + ny >= sky && nx >= 0 && nx < w && nz >= 0 && nz < d) {
              neighbourSky = 15;
            }
            const undimmed = dy === 1 && neighbourSky === 15 && op === 0;
            nextSky = Math.max(nextSky, undimmed ? 15 : neighbourSky - Math.max(1, op));
            nextBlock = Math.max(nextBlock, neighbourBlock - Math.max(1, op));
          }
          if (nextSky !== skyLight[i] || nextBlock !== blockLight[i]) {
            skyLight[i] = nextSky;
            blockLight[i] = nextBlock;
            changed = true;
          }
        }
      }
    }
  }
  const out = new Uint8Array(w * h * d);
  for (let i = 0; i < out.length; i++)
    out[i] = (skyLight[i]! << 4) | blockLight[i]!;
  return out;
}

describe('computeVoxelLight: block light', () => {
  const size = v3(9, 3, 9);
  const air = arraySource(size, []);

  it('is dark without emitters or sky', () => {
    expect([...computeVoxelLight(air, { min: v3(0, 0, 0), size })].every(v => v === 0)).toBe(true);
  });

  it('falls off by one per step from an emitter, in the face-neighbour metric', () => {
    const torch = arraySource(size, [[4, 1, 4, 7]]);
    const { at } = lightOf(torch, size, { emission: id => (id === 7 ? 6 : 0), opacity: id => (id === 0 || id === 7 ? 0 : 15) });
    expect(at(4, 1, 4)).toEqual([0, 6]);
    expect(at(5, 1, 4)).toEqual([0, 5]);
    expect(at(5, 1, 5)).toEqual([0, 4]);
    expect(at(4, 0, 4)).toEqual([0, 5]);
    expect(at(6, 2, 6)).toEqual([0, 1]);
    expect(at(7, 2, 6)).toEqual([0, 0]);
  });

  it('keeps an emitter lit when it is opaque, and still lights beyond it', () => {
    const lamp = arraySource(size, [[4, 1, 4, 7]]);
    const { at } = lightOf(lamp, size, { emission: id => (id === 7 ? 10 : 0) });
    expect(at(4, 1, 4)).toEqual([0, 10]);
    expect(at(3, 1, 4)).toEqual([0, 9]);
  });

  it('does not enter a cell of opacity 15', () => {
    const wall = arraySource(size, [[4, 1, 4, 7], [5, 0, 4, 1], [5, 1, 4, 1], [5, 2, 4, 1]]);
    const { at } = lightOf(wall, size, { emission: id => (id === 7 ? 12 : 0), opacity: id => (id === 7 ? 0 : id === 0 ? 0 : 15) });
    expect(at(5, 1, 4)[1]).toBe(0);
    // Around the wall: back to the torch, over it, and out the far side.
    expect(at(6, 1, 4)[1]).toBe(12 - 4);
  });

  it('charges an opacity of 3 as 3 and an opacity of 1 as 1', () => {
    const fog = arraySource(v3(6, 1, 1), [[2, 0, 0, 2], [4, 0, 0, 3], [0, 0, 0, 7]]);
    const { at } = lightOf(fog, v3(6, 1, 1), { emission: id => (id === 7 ? 14 : 0), opacity: id => [0, 15, 3, 1, 0, 0, 0, 0][id]! });
    expect(at(1, 0, 0)[1]).toBe(13);
    expect(at(2, 0, 0)[1]).toBe(10);
    expect(at(3, 0, 0)[1]).toBe(9);
    expect(at(4, 0, 0)[1]).toBe(8);
    expect(at(5, 0, 0)[1]).toBe(7);
  });

  it('takes the larger of an own emission and the light coming in', () => {
    const two = arraySource(v3(5, 1, 1), [[0, 0, 0, 1], [3, 0, 0, 2]]);
    const { at } = lightOf(two, v3(5, 1, 1), { emission: id => [0, 15, 5][id]!, opacity: () => 0 });
    expect(at(3, 0, 0)[1]).toBe(12);
    expect(at(4, 0, 0)[1]).toBe(11);
  });

  it('lets no light in from outside the region', () => {
    const torch = arraySource(size, [[0, 1, 4, 7]]);
    const options = { emission: (id: number) => (id === 7 ? 14 : 0), opacity: (id: number) => (id === 0 || id === 7 ? 0 : 15) };
    const cut = lightOf(torch, v3(4, 3, 9), options, v3(3, 0, 0));
    expect([...cut.data].every(v => v === 0)).toBe(true);
  });

  it('does not light the rows at and above sky', () => {
    const torch = arraySource(size, [[4, 1, 4, 7]]);
    const { at } = lightOf(torch, size, { sky: 2, emission: id => (id === 7 ? 14 : 0), opacity: id => (id === 0 || id === 7 ? 0 : 15) });
    expect(at(4, 1, 4)[1]).toBe(14);
    expect(at(4, 2, 4)).toEqual([15, 0]);
  });
});

describe('computeVoxelLight: sky light', () => {
  const opacity = (id: number): number => [0, 15, 1, 3][id]!;

  it('is zero without a sky', () => {
    const { data } = lightOf(arraySource(v3(3, 3, 3), []), v3(3, 3, 3), { opacity });
    expect([...data].every(v => v === 0)).toBe(true);
  });

  it('gives open air under the sky 15, straight down through air', () => {
    const size = v3(3, 6, 3);
    const { at } = lightOf(arraySource(size, []), size, { opacity, sky: 6 });
    for (let y = 0; y < 6; y++)
      expect(at(1, y, 1)).toEqual([15, 0]);
  });

  it('shades a roof to its sides by one per step', () => {
    const size = v3(9, 4, 3);
    const cells: [number, number, number, number][] = [];
    for (let x = 0; x < 7; x++) {
      for (let z = 0; z < 3; z++)
        cells.push([x, 3, z, 1]);
    }
    const { at } = lightOf(arraySource(size, cells), size, { opacity, sky: 4 });
    expect(at(0, 3, 1)[0]).toBe(0);
    expect(at(7, 3, 1)).toEqual([15, 0]);
    expect(at(7, 2, 1)[0]).toBe(15);
    expect(at(6, 2, 1)[0]).toBe(14);
    expect(at(3, 2, 1)[0]).toBe(11);
    expect(at(3, 0, 1)[0]).toBe(11);
  });

  it('stops the undimmed 15 at a filter of opacity 1 and goes on dimmed', () => {
    const size = v3(1, 5, 1);
    const { at } = lightOf(arraySource(size, [[0, 3, 0, 2]]), size, { opacity, sky: 5 });
    expect(at(0, 4, 0)[0]).toBe(15);
    expect(at(0, 3, 0)[0]).toBe(14);
    expect(at(0, 2, 0)[0]).toBe(13);
    expect(at(0, 0, 0)[0]).toBe(11);
  });

  it('charges a filter of opacity 3 as 3, and an opaque block under the sky as nothing', () => {
    const size = v3(2, 3, 1);
    const { at } = lightOf(arraySource(size, [[0, 2, 0, 3], [1, 2, 0, 1]]), size, { opacity, sky: 3 });
    expect(at(0, 2, 0)[0]).toBe(12);
    expect(at(1, 2, 0)[0]).toBe(0);
    expect(at(0, 1, 0)[0]).toBe(11);
  });

  it('reads every cell as open sky when sky is at or below the region', () => {
    const size = v3(2, 2, 2);
    const { data } = lightOf(arraySource(size, [[0, 0, 0, 1]]), size, { opacity, sky: 4 }, v3(0, 4, 0));
    expect([...data].every(v => v === 0xF0)).toBe(true);
  });

  it('leaves the region dark when its top is below sky', () => {
    const size = v3(3, 2, 3);
    const { data } = lightOf(arraySource(size, []), size, { opacity, sky: 5 });
    expect([...data].every(v => v === 0)).toBe(true);
  });

  it('puts the open rows of a region that crosses the sky at (15, 0)', () => {
    const size = v3(2, 4, 2);
    const { at } = lightOf(arraySource(size, [[0, 2, 0, 1]]), size, { opacity, sky: 2 });
    expect(at(0, 3, 0)).toEqual([15, 0]);
    expect(at(0, 2, 0)).toEqual([15, 0]);
    expect(at(0, 1, 0)).toEqual([15, 0]);
  });

  it('darkens the cell under a block in the top lit row, and lights its neighbour from the side', () => {
    const size = v3(3, 2, 1);
    // Row y = 1 is the top lit row (sky 2); a block there is opaque, so under it only side light arrives.
    const { at } = lightOf(arraySource(size, [[1, 1, 0, 1]]), size, { opacity, sky: 2 });
    expect(at(1, 1, 0)[0]).toBe(0);
    expect(at(0, 0, 0)[0]).toBe(15);
    expect(at(1, 0, 0)[0]).toBe(14);
  });

  it('works at negative coordinates', () => {
    const size = v3(2, 3, 2);
    const source: VoxelSource = { get: (x, y, z) => (x === -4 && y === -2 && z === -3 ? 1 : 0) };
    const { at } = lightOf(source, size, { opacity, sky: 0 }, v3(-4, -3, -3));
    expect(at(0, 2, 0)).toEqual([15, 0]);
    expect(at(0, 1, 0)[0]).toBe(0);
    expect(at(0, 0, 0)[0]).toBe(14);
    expect(at(1, 2, 1)).toEqual([15, 0]);
  });
});

describe('computeVoxelLight: rules and reading', () => {
  const size = v3(3, 2, 2);

  it('defaults: id 0 is open, any other id is opaque, nothing emits', () => {
    const source = arraySource(size, [[1, 0, 0, 5]]);
    const { at } = lightOf(source, size, { sky: 2 });
    expect(at(0, 0, 0)).toEqual([15, 0]);
    expect(at(1, 0, 0)).toEqual([0, 0]);
    expect(at(2, 0, 0)).toEqual([15, 0]);
  });

  it('asks each rule once per distinct id', () => {
    const source = arraySource(size, [[0, 0, 0, 2], [1, 0, 0, 2], [2, 1, 1, 3]]);
    const opacity = vi.fn((id: number) => (id === 0 ? 0 : 15));
    const emission = vi.fn((_id: number) => 0);
    computeVoxelLight(source, { min: v3(0, 0, 0), size }, { emission, opacity, sky: 2 });
    expect(opacity.mock.calls.map(c => c[0]).sort()).toEqual([0, 2, 3]);
    expect(emission.mock.calls.map(c => c[0]).sort()).toEqual([0, 2, 3]);
  });

  it.each([
    ['opacity', 16],
    ['opacity', -1],
    ['opacity', 1.5],
    ['opacity', Number.NaN],
    ['emission', 16],
    ['emission', 0.5],
    ['emission', Number.POSITIVE_INFINITY],
  ] as const)('throws a RangeError for an %s of %s', (rule, answer) => {
    const source = arraySource(size, [[0, 0, 0, 1]]);
    const options: VoxelLightOptions = { [rule]: () => answer };
    expect(() => computeVoxelLight(source, { min: v3(0, 0, 0), size }, options)).toThrow(RangeError);
  });

  it('throws a RangeError for a bad size, min, sky, out or readRegion', () => {
    const source = arraySource(size, []);
    expect(() => computeVoxelLight(source, { min: v3(0, 0, 0), size: v3(-1, 1, 1) })).toThrow(RangeError);
    expect(() => computeVoxelLight(source, { min: v3(0, 0, 0), size: v3(1.5, 1, 1) })).toThrow(RangeError);
    expect(() => computeVoxelLight(source, { min: v3(Number.NaN, 0, 0), size })).toThrow(RangeError);
    expect(() => computeVoxelLight(source, { min: v3(0, 0, 0), size }, { sky: 1.5 })).toThrow(RangeError);
    expect(() => computeVoxelLight(source, { min: v3(0, 0, 0), size }, {}, new Uint8Array(11))).toThrow(RangeError);
    const short: VoxelSource = { get: () => 0, readRegion: () => new Uint8Array(3) };
    expect(() => computeVoxelLight(short, { min: v3(0, 0, 0), size })).toThrow(RangeError);
  });

  it('returns an empty array for an empty region', () => {
    expect(computeVoxelLight(arraySource(size, []), { min: v3(0, 0, 0), size: v3(0, 3, 3) }, { sky: 1 })).toHaveLength(0);
  });

  it('writes into `out` and returns it, overwriting stale values', () => {
    const out = new Uint8Array(20).fill(0xAB);
    const result = computeVoxelLight(arraySource(size, []), { min: v3(0, 0, 0), size }, {}, out);
    expect(result).toBe(out);
    expect([...out.subarray(0, 12)].every(v => v === 0)).toBe(true);
    expect(out[12]).toBe(0xAB);
  });

  it('gives one result from a get-only source and from a source with readRegion', () => {
    const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint8' });
    grid.fill(v3(-3, 0, -3), v3(8, 1, 8), 1);
    grid.set(0, 1, 0, 2);
    grid.set(2, 2, 1, 1);
    const region = { min: v3(-3, 0, -3), size: v3(8, 5, 8) };
    const options: VoxelLightOptions = { sky: 5, emission: id => (id === 2 ? 12 : 0), opacity: id => [0, 15, 0][id]! };
    const viaGrid = computeVoxelLight(grid, region, options);
    const viaGet = computeVoxelLight({ get: (x, y, z) => grid.get(x, y, z) }, region, options);
    expect(viaGet).toEqual(viaGrid);
  });

  it('exports the maximum level', () => {
    expect(VOXEL_LIGHT_MAX).toBe(15);
  });
});

describe('computeVoxelLight: random grids equal a brute-force relaxation', () => {
  it('matches on seeded random grids', () => {
    const opacities = [0, 15, 1, 2, 3, 0];
    const emissions = [0, 0, 0, 0, 0, 14, 7, 15];
    const opacity = (id: number): number => (id < opacities.length ? opacities[id]! : id === 6 ? 0 : id === 7 ? 15 : 1);
    const emission = (id: number): number => emissions[id] ?? 0;
    for (let seed = 1; seed <= 120; seed++) {
      const random = rng(seed);
      const size = v3(1 + Math.floor(random() * 8), 1 + Math.floor(random() * 10), 1 + Math.floor(random() * 8));
      const min = v3(Math.floor(random() * 9) - 4, Math.floor(random() * 9) - 4, Math.floor(random() * 9) - 4);
      const density = random();
      const ids = new Uint8Array(size.x * size.y * size.z);
      for (let i = 0; i < ids.length; i++)
        ids[i] = random() < density ? 1 + Math.floor(random() * 7) : 0;
      // Sky from below the region, through it, to above it (or none).
      const sky = seed % 7 === 0 ? undefined : min.y + Math.floor(random() * (size.y + 4)) - 1;
      const source: VoxelSource = seed % 2 === 0
        ? { get: (x, y, z) => ids[(x - min.x) + size.x * ((y - min.y) + size.y * (z - min.z))]! }
        : {
            get: (x, y, z) => ids[(x - min.x) + size.x * ((y - min.y) + size.y * (z - min.z))]!,
            readRegion: () => ids,
          };
      const region = { min, size };
      const expected = bruteForce(ids, region, sky, opacity, emission);
      const actual = computeVoxelLight(source, region, { emission, opacity, sky });
      expect(actual, `seed ${seed}`).toEqual(expected);
    }
  });
});
