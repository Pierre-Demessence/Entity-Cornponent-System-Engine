import type { Vec3 } from '../math';
import type { VoxelLightOptions } from './light';
import type { VoxelRegion, VoxelSource } from './mesher';

import { describe, expect, it, vi } from 'vitest';

import { computeVoxelLight, VOXEL_LIGHT_MAX, VoxelLight } from './light';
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

/** Block rules of the store tests: 1 stone, 2 leaves, 3 and 4 filters, 5 torch, 6 dim lamp, 7 lit stone. */
const UNLIT = 60000;
const STONE = 1;
const TORCH = 5;
const LAMP = 6;
const LIT_STONE = 7;
const ruleOpacity = (id: number): number => [0, 15, 1, 2, 3, 0, 0, 15][id] ?? (id === UNLIT ? 15 : 1);
const ruleEmission = (id: number): number => [0, 0, 0, 0, 0, 14, 7, 15][id] ?? 0;

const cellKey = (cx: number, cy: number, cz: number): string => `${cx},${cy},${cz}`;

/** Every lit cell of the store equals `computeVoxelLight` over the box of all lit chunks, with unlit ones solid. */
function expectMatchesReference(light: VoxelLight, grid: VoxelGrid, lit: ReadonlySet<string>, sky: number | undefined, label: string): void {
  const cs = grid.chunkSize;
  const chunks = [...lit].map(key => key.split(',').map(Number) as [number, number, number]);
  for (const [cx, cy, cz] of chunks)
    expect(light.isLit(cx, cy, cz), `${label}: lit ${cx},${cy},${cz}`).toBe(true);
  if (chunks.length === 0)
    return;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const chunk of chunks) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a]!, chunk[a]!);
      hi[a] = Math.max(hi[a]!, chunk[a]!);
    }
  }
  const min = v3(lo[0]! * cs.x, lo[1]! * cs.y, lo[2]! * cs.z);
  const size = v3((hi[0]! - lo[0]! + 1) * cs.x, (hi[1]! - lo[1]! + 1) * cs.y, (hi[2]! - lo[2]! + 1) * cs.z);
  const source: VoxelSource = {
    get: (x, y, z) => (lit.has(cellKey(Math.floor(x / cs.x), Math.floor(y / cs.y), Math.floor(z / cs.z))) ? grid.get(x, y, z) : UNLIT),
  };
  const expected = computeVoxelLight(source, { min, size }, { emission: ruleEmission, opacity: ruleOpacity, sky });
  for (const [cx, cy, cz] of chunks) {
    const data = light.getChunk(cx, cy, cz)!.data;
    for (let lz = 0; lz < cs.z; lz++) {
      for (let ly = 0; ly < cs.y; ly++) {
        for (let lx = 0; lx < cs.x; lx++) {
          const x = cx * cs.x + lx;
          const y = cy * cs.y + ly;
          const z = cz * cs.z + lz;
          const want = expected[(x - min.x) + size.x * ((y - min.y) + size.y * (z - min.z))]!;
          const got = data[lx + cs.x * (ly + cs.y * lz)]!;
          if (got !== want)
            throw new Error(`${label}: cell (${x}, ${y}, ${z}) of chunk (${cx}, ${cy}, ${cz}) is sky ${got >> 4} block ${got & 15}, expected sky ${want >> 4} block ${want & 15}`);
        }
      }
    }
  }
}

function newStore(sky?: number, chunkSize = v3(4, 4, 4)): { grid: VoxelGrid; light: VoxelLight } {
  const grid = new VoxelGrid({ chunkSize, idType: 'uint16' });
  return { grid, light: new VoxelLight(grid, { emission: ruleEmission, opacity: ruleOpacity, ...(sky === undefined ? {} : { sky }) }) };
}

describe('voxelLight: lighting chunks', () => {
  it('lights a lone chunk like computeVoxelLight over its box', () => {
    const { grid, light } = newStore(8);
    grid.fill(v3(0, 0, 0), v3(4, 1, 4), STONE);
    grid.set(1, 1, 1, TORCH);
    grid.set(2, 3, 2, STONE);
    light.addChunk(0, 0, 0);
    const expected = computeVoxelLight(grid, { min: v3(0, 0, 0), size: v3(4, 4, 4) }, { emission: ruleEmission, opacity: ruleOpacity, sky: 8 });
    expect(light.getChunk(0, 0, 0)!.data).toEqual(expected);
    expect(light.block(1, 1, 1)).toBe(14);
    expect(light.block(2, 1, 1)).toBe(13);
  });

  it('gives the same result with a precomputed own light, and throws for one of the wrong length', () => {
    const { grid, light } = newStore(8);
    const other = newStore(8);
    for (const target of [grid, other.grid]) {
      target.fill(v3(0, 0, 0), v3(8, 1, 4), STONE);
      target.set(3, 1, 1, TORCH);
    }
    const own = computeVoxelLight(grid, { min: v3(0, 0, 0), size: v3(4, 4, 4) }, { emission: ruleEmission, opacity: ruleOpacity, sky: 8 });
    const own1 = computeVoxelLight(grid, { min: v3(4, 0, 0), size: v3(4, 4, 4) }, { emission: ruleEmission, opacity: ruleOpacity, sky: 8 });
    light.addChunk(0, 0, 0, own);
    light.addChunk(1, 0, 0, own1);
    other.light.addChunk(0, 0, 0);
    other.light.addChunk(1, 0, 0);
    expect(light.getChunk(0, 0, 0)!.data).toEqual(other.light.getChunk(0, 0, 0)!.data);
    expect(light.getChunk(1, 0, 0)!.data).toEqual(other.light.getChunk(1, 0, 0)!.data);
    expect(() => light.addChunk(0, 1, 0, new Uint8Array(63))).toThrow(RangeError);
    expect(light.isLit(0, 1, 0)).toBe(false);
  });

  it('lights a chunk missing from the grid as all air', () => {
    const { light } = newStore(8);
    light.addChunk(0, 1, 0);
    light.addChunk(0, 0, 0);
    expect([...light.getChunk(0, 0, 0)!.data].every(v => v === 0xF0)).toBe(true);
    expect([...light.getChunk(0, 1, 0)!.data].every(v => v === 0xF0)).toBe(true);
  });

  it('carries light across a chunk border whichever side is lit first', () => {
    for (const first of [0, 1]) {
      const { grid, light } = newStore();
      grid.set(3, 1, 1, TORCH);
      if (first === 0) {
        light.addChunk(0, 0, 0);
        expect(light.block(4, 1, 1)).toBe(0);
        light.addChunk(1, 0, 0);
      }
      else {
        light.addChunk(1, 0, 0);
        light.addChunk(0, 0, 0);
      }
      expect(light.block(4, 1, 1)).toBe(13);
      expect(light.block(7, 1, 1)).toBe(10);
      expect(light.block(7, 1, 1)).toBe(light.getChunk(1, 0, 0)!.data[3 + 4 * (1 + 4 * 1)]! & 15);
    }
  });

  it('takes back what a removed chunk lent its neighbours', () => {
    const { grid, light } = newStore();
    grid.set(3, 1, 1, TORCH);
    light.addChunk(0, 0, 0);
    light.addChunk(1, 0, 0);
    light.addChunk(2, 0, 0);
    expect(light.block(9, 1, 1)).toBe(8);
    expect(light.removeChunk(0, 0, 0)).toBe(true);
    expect(light.removeChunk(0, 0, 0)).toBe(false);
    expect(light.block(4, 1, 1)).toBe(0);
    expect(light.block(9, 1, 1)).toBe(0);
    expect(light.isLit(0, 0, 0)).toBe(false);
    expect(light.getChunk(0, 0, 0)).toBeUndefined();
  });

  it('relights a lit chunk from the grid, and ignores updates in unlit chunks', () => {
    const { grid, light } = newStore();
    light.addChunk(0, 0, 0);
    grid.set(1, 1, 1, TORCH);
    expect(light.block(1, 1, 1)).toBe(0);
    light.addChunk(0, 0, 0);
    expect(light.block(1, 1, 1)).toBe(14);
    grid.set(9, 1, 1, TORCH);
    light.updateCell(9, 1, 1);
    light.updateRegion(v3(8, 0, 0), v3(4, 4, 4));
    expect(light.get(9, 1, 1)).toBe(0);
    expect(light.isLit(2, 0, 0)).toBe(false);
  });

  it('throws a RangeError for chunk coordinates out of range, and for a bad sky or region', () => {
    const { grid, light } = newStore();
    expect(() => light.addChunk(70000, 0, 0)).toThrow(RangeError);
    expect(() => light.addChunk(0.5, 0, 0)).toThrow(RangeError);
    expect(light.removeChunk(70000, 0, 0)).toBe(false);
    expect(() => new VoxelLight(grid, { sky: 2.5 })).toThrow(RangeError);
    expect(() => light.updateRegion(v3(0, 0, 0), v3(-1, 1, 1))).toThrow(RangeError);
  });

  it('asks each rule once per distinct id for its whole life', () => {
    const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint16' });
    const opacity = vi.fn(ruleOpacity);
    const emission = vi.fn(ruleEmission);
    const light = new VoxelLight(grid, { emission, opacity, sky: 8 });
    grid.set(1, 1, 1, TORCH);
    grid.set(2, 1, 1, STONE);
    light.addChunk(0, 0, 0);
    light.addChunk(1, 0, 0);
    grid.set(3, 1, 1, TORCH);
    light.updateCell(3, 1, 1, 0);
    light.removeChunk(1, 0, 0);
    expect(opacity.mock.calls.map(c => c[0]).sort()).toEqual([0, STONE, TORCH]);
    expect(emission.mock.calls.map(c => c[0]).sort()).toEqual([0, STONE, TORCH]);
  });

  it('throws a RangeError for a rule that answers outside 0 to 15', () => {
    const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint16' });
    const light = new VoxelLight(grid, { emission: () => 16 });
    grid.set(1, 1, 1, 1);
    expect(() => light.addChunk(0, 0, 0)).toThrow(RangeError);
    const again = new VoxelLight(grid, { opacity: () => 1.5 });
    expect(() => again.addChunk(0, 0, 0)).toThrow(RangeError);
  });

  it('leaves the light as it was when an update meets a rule that answers badly for a new id', () => {
    const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint16' });
    const light = new VoxelLight(grid, { opacity: ruleOpacity, emission: id => (id === 9 ? 99 : ruleEmission(id)) });
    grid.set(1, 1, 1, TORCH);
    light.addChunk(0, 0, 0);
    const before = [...light.getChunk(0, 0, 0)!.data];
    grid.set(1, 1, 1, 9);
    expect(() => light.updateCell(1, 1, 1)).toThrow(RangeError);
    expect([...light.getChunk(0, 0, 0)!.data]).toEqual(before);
    expect(() => light.updateRegion(v3(0, 0, 0), v3(2, 2, 2))).toThrow(RangeError);
    expect([...light.getChunk(0, 0, 0)!.data]).toEqual(before);
  });

  it('clears every chunk and keeps counting versions', () => {
    const { light } = newStore();
    light.addChunk(0, 0, 0);
    const before = light.getChunk(0, 0, 0)!.version;
    light.clear();
    expect(light.isLit(0, 0, 0)).toBe(false);
    light.addChunk(0, 0, 0);
    expect(light.getChunk(0, 0, 0)!.version).toBeGreaterThan(before);
  });
});

describe('voxelLight: edits', () => {
  it('lights a placed torch and darkens its surroundings when it is broken', () => {
    const { grid, light } = newStore();
    light.addChunk(0, 0, 0);
    grid.set(2, 2, 2, TORCH);
    light.updateCell(2, 2, 2, 0);
    expect(light.block(2, 2, 2)).toBe(14);
    expect(light.block(0, 2, 2)).toBe(12);
    grid.set(2, 2, 2, 0);
    light.updateCell(2, 2, 2, TORCH);
    expect([...light.getChunk(0, 0, 0)!.data].every(v => v === 0)).toBe(true);
  });

  it('keeps the light an emitter beside a removal wave still gives', () => {
    const { grid, light } = newStore();
    light.addChunk(0, 0, 0);
    grid.set(0, 1, 1, TORCH);
    light.updateCell(0, 1, 1);
    grid.set(3, 1, 1, TORCH);
    light.updateCell(3, 1, 1);
    grid.set(0, 1, 1, 0);
    light.updateCell(0, 1, 1, TORCH);
    expect(light.block(3, 1, 1)).toBe(14);
    expect(light.block(0, 1, 1)).toBe(11);
  });

  it('darkens the cells below a roof that closes a shaft, and brightens them when it opens', () => {
    const { grid, light } = newStore(8);
    for (const cy of [0, 1])
      light.addChunk(0, cy, 0);
    expect(light.sky(1, 0, 1)).toBe(15);
    grid.set(1, 6, 1, STONE);
    light.updateCell(1, 6, 1, 0);
    expect(light.sky(1, 6, 1)).toBe(0);
    expect(light.sky(1, 5, 1)).toBe(14);
    expect(light.sky(1, 0, 1)).toBe(14);
    grid.set(1, 6, 1, 0);
    light.updateCell(1, 6, 1, STONE);
    expect(light.sky(1, 5, 1)).toBe(15);
    expect(light.sky(1, 0, 1)).toBe(15);
  });

  it('stops the undimmed fall at leaves and goes on dimmed', () => {
    const { grid, light } = newStore(8);
    for (const cy of [0, 1])
      light.addChunk(0, cy, 0);
    grid.set(1, 5, 1, 2);
    light.updateCell(1, 5, 1, 0);
    expect(light.sky(1, 5, 1)).toBe(14);
    expect(light.sky(1, 4, 1)).toBe(14);
  });

  it('ignores a cell at or above sky', () => {
    const { grid, light } = newStore(8);
    light.addChunk(0, 1, 0);
    grid.set(1, 8, 1, STONE);
    light.updateCell(1, 8, 1, 0);
    const version = light.getChunk(0, 1, 0)!.version;
    light.updateCell(1, 9, 1);
    expect(light.getChunk(0, 1, 0)!.version).toBe(version);
    expect(light.sky(1, 8, 1)).toBe(15);
  });

  it('trusts previousId: the sky is not worked out again when opacity is the same, nor block light when emission is too', () => {
    const { grid, light } = newStore(8);
    for (const cy of [0, 1])
      light.addChunk(0, cy, 0);
    grid.set(1, 6, 1, LIT_STONE);
    // Claims the cell was a stone: same opacity, but the emission differs.
    light.updateCell(1, 6, 1, STONE);
    expect(light.block(1, 6, 1)).toBe(15);
    expect(light.sky(1, 5, 1)).toBe(15);
    const before = light.block(2, 2, 2);
    grid.set(2, 2, 2, TORCH);
    light.updateCell(2, 2, 2, TORCH);
    expect(light.block(2, 2, 2)).toBe(before);
  });

  it('updates a region at once, partly outside the lit chunks', () => {
    const { grid, light } = newStore(8);
    light.addChunk(0, 0, 0);
    light.addChunk(0, 1, 0);
    grid.fill(v3(0, 5, 0), v3(6, 1, 6), STONE);
    light.updateRegion(v3(0, 5, 0), v3(6, 1, 6));
    expect(light.sky(1, 5, 1)).toBe(0);
    expect(light.sky(1, 4, 1)).toBe(0);
    expect(light.sky(3, 4, 3)).toBe(0);
    expect(light.sky(3, 6, 3)).toBe(15);
  });
});

describe('voxelLight: reading', () => {
  it('reads unlit cells as 0 and the open sky as 240', () => {
    const { grid, light } = newStore(8);
    grid.set(1, 1, 1, TORCH);
    expect(light.get(1, 1, 1)).toBe(0);
    expect(light.get(1, 8, 1)).toBe(0xF0);
    expect(light.get(1, 100, 1)).toBe(0xF0);
    expect(light.sky(1, 100, 1)).toBe(15);
    expect(light.block(1, 100, 1)).toBe(0);
    light.addChunk(0, 0, 0);
    expect(light.get(1, 1, 1)).toBe(0x0E | (light.sky(1, 1, 1) << 4));
    expect(light.get(1.9, 1.2, 1.5)).toBe(light.get(1, 1, 1));
    expect(light.get(-5, 1, 1)).toBe(0);
    expect(light.get(Number.NaN, 1, 1)).toBe(0);
  });

  it('reads a region like get does cell by cell, across chunks and the sky', () => {
    const { grid, light } = newStore(6);
    grid.set(3, 1, 1, TORCH);
    grid.set(5, 4, 2, STONE);
    light.addChunk(0, 0, 0);
    light.addChunk(1, 0, 0);
    light.addChunk(0, 1, 0);
    const min = v3(-2, -1, 0);
    const size = v3(11, 9, 4);
    const region = light.readRegion(min, size);
    for (let z = 0; z < size.z; z++) {
      for (let y = 0; y < size.y; y++) {
        for (let x = 0; x < size.x; x++)
          expect(region[x + size.x * (y + size.y * z)]).toBe(light.get(min.x + x, min.y + y, min.z + z));
      }
    }
  });

  it('writes into out when given, and throws for a short out or a bad size', () => {
    const { light } = newStore(8);
    light.addChunk(0, 0, 0);
    const out = new Uint8Array(10).fill(0xAB);
    expect(light.readRegion(v3(0, 0, 0), v3(2, 2, 2), out)).toBe(out);
    expect(out[8]).toBe(0xAB);
    expect(() => light.readRegion(v3(0, 0, 0), v3(2, 2, 2), new Uint8Array(7))).toThrow(RangeError);
    expect(() => light.readRegion(v3(0, 0, 0), v3(2, -1, 2))).toThrow(RangeError);
    expect(light.readRegion(v3(0, 0, 0), v3(0, 2, 2))).toHaveLength(0);
  });

  it('is a source for computeVoxelLight-style readers: get and readRegion agree', () => {
    const { grid, light } = newStore(8);
    grid.set(2, 2, 2, TORCH);
    light.addChunk(0, 0, 0);
    const source: VoxelSource = light;
    expect(source.readRegion!(v3(0, 0, 0), v3(4, 4, 4))[2 + 4 * (2 + 4 * 2)]).toBe(source.get(2, 2, 2));
  });
});

describe('voxelLight: versions', () => {
  it('gives each lit chunk a version, never repeated for a chunk added again', () => {
    const { light } = newStore();
    light.addChunk(0, 0, 0);
    light.addChunk(1, 0, 0);
    const a = light.getChunk(0, 0, 0)!.version;
    const b = light.getChunk(1, 0, 0)!.version;
    expect(a).not.toBe(b);
    light.removeChunk(0, 0, 0);
    light.addChunk(0, 0, 0);
    const again = light.getChunk(0, 0, 0)!.version;
    expect([a, b]).not.toContain(again);
  });

  it('versions nothing for a pass that changes nothing', () => {
    const { grid, light } = newStore(8);
    light.addChunk(0, 0, 0);
    light.addChunk(1, 0, 0);
    const versions = [light.getChunk(0, 0, 0)!.version, light.getChunk(1, 0, 0)!.version];
    grid.set(1, 1, 1, STONE);
    light.updateCell(1, 1, 1, 0);
    grid.set(1, 1, 1, 0);
    light.updateCell(1, 1, 1, STONE);
    light.updateRegion(v3(0, 0, 0), v3(8, 4, 4));
    light.updateCell(40, 1, 1);
    expect([light.getChunk(0, 0, 0)!.version, light.getChunk(1, 0, 0)!.version]).toEqual(versions);
  });

  it('versions a changed cell\'s chunk and the lit neighbours whose grown box holds it, once', () => {
    const { grid, light } = newStore(undefined, v3(16, 16, 16));
    const around = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1]] as const;
    for (const [cx, cy, cz] of around)
      light.addChunk(cx, cy, cz);
    const before = around.map(([cx, cy, cz]) => light.getChunk(cx, cy, cz)!.version);
    // Light 7 from x = 13 reaches x = 15, the border cell the chunk at x = 16 reads.
    grid.set(13, 8, 8, LAMP);
    light.updateCell(13, 8, 8, 0);
    const after = around.map(([cx, cy, cz]) => light.getChunk(cx, cy, cz)!.version);
    expect(after[0]).toBeGreaterThan(before[0]!);
    expect(after[1]).toBeGreaterThan(before[1]!);
    expect(after[2]).toBe(before[2]);
    expect(after[3]).toBe(before[3]);
    expect(after[0]).not.toBe(after[1]);
  });

  it('versions the lit neighbours of a removed chunk that held light, and only those', () => {
    const { grid, light } = newStore(undefined, v3(16, 16, 16));
    grid.set(14, 8, 8, LAMP);
    for (const cx of [-1, 0, 1, 2])
      light.addChunk(cx, 0, 0);
    const before = [-1, 0, 1, 2].map(cx => light.getChunk(cx, 0, 0)!.version);
    light.removeChunk(0, 0, 0);
    const after = [-1, 1, 2].map(cx => light.getChunk(cx, 0, 0)!.version);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBeGreaterThan(before[2]!);
    expect(after[2]).toBe(before[3]);
  });

  it('versions the neighbours of an added chunk only where its border light differs from dark', () => {
    const { light } = newStore(undefined, v3(16, 16, 16));
    light.addChunk(0, 0, 0);
    const v = light.getChunk(0, 0, 0)!.version;
    light.addChunk(1, 0, 0);
    expect(light.getChunk(0, 0, 0)!.version).toBe(v);
  });

  it('versions the lit neighbour that sees the border light of an added chunk, though its own cells do not change', () => {
    const { grid, light } = newStore(undefined, v3(16, 16, 16));
    const neighbours = [[1, 0, 0], [2, 0, 0], [1, 1, 0]] as const;
    for (const [cx, cy, cz] of neighbours)
      light.addChunk(cx, cy, cz);
    const before = neighbours.map(([cx, cy, cz]) => light.getChunk(cx, cy, cz)!.version);
    // Light 7 from x = 9 gives 1 at x = 15, the border cell, and nothing in the neighbour.
    grid.set(9, 8, 8, LAMP);
    light.addChunk(0, 0, 0);
    expect(light.block(15, 8, 8)).toBe(1);
    expect(light.block(16, 8, 8)).toBe(0);
    const after = neighbours.map(([cx, cy, cz]) => light.getChunk(cx, cy, cz)!.version);
    expect(after[0]).toBeGreaterThan(before[0]!);
    expect(after[1]).toBe(before[1]);
    expect(after[2]).toBe(before[2]);
  });
});

describe('voxelLight: random operations equal the reference', () => {
  it('matches computeVoxelLight over all lit chunks after every operation of seeded random sequences', () => {
    const chunkSizes = [v3(4, 4, 4), v3(3, 4, 5), v3(2, 3, 2), v3(5, 5, 5), v3(1, 4, 3), v3(8, 4, 8)];
    for (let seed = 1; seed <= 48; seed++) {
      const random = rng(seed * 7919);
      const pick = (n: number): number => Math.floor(random() * n);
      const cs = chunkSizes[seed % chunkSizes.length]!;
      const sky = seed % 6 === 0 ? undefined : 1 + pick(3 * cs.y);
      const yLimit = sky ?? 3 * cs.y;
      const { grid, light } = newStore(sky, cs);
      const lit = new Set<string>();
      const randomId = (): number => (random() < 0.4 ? 0 : 1 + pick(7));
      const randomY = (): number => (sky !== undefined && random() < 0.3 ? Math.max(0, sky - 1 - pick(2)) : pick(yLimit));
      const randomCell = (): Vec3 => v3(pick(3 * cs.x) - cs.x, randomY(), pick(3 * cs.z) - cs.z);
      const rules = { emission: ruleEmission, opacity: ruleOpacity, ...(sky === undefined ? {} : { sky }) };

      for (let step = 0; step < 40; step++) {
        const r = random();
        const c = v3(pick(3) - 1, pick(3), pick(3) - 1);
        const key = cellKey(c.x, c.y, c.z);
        let what: string;
        if (r < 0.3) {
          const density = random();
          const origin = grid.chunkOrigin(c.x, c.y, c.z);
          for (let z = 0; z < cs.z; z++) {
            for (let y = 0; y < cs.y; y++) {
              for (let x = 0; x < cs.x; x++) {
                if (origin.y + y < yLimit)
                  grid.set(origin.x + x, origin.y + y, origin.z + z, random() < density ? randomId() : 0);
              }
            }
          }
          const own = random() < 0.4 ? computeVoxelLight(grid, { min: origin, size: cs }, rules) : undefined;
          light.addChunk(c.x, c.y, c.z, own);
          lit.add(key);
          what = `addChunk ${key}${own === undefined ? '' : ' with own'}`;
        }
        else if (r < 0.42) {
          const before = random() < 0.3;
          if (before)
            grid.deleteChunk(c.x, c.y, c.z);
          light.removeChunk(c.x, c.y, c.z);
          if (!before && random() < 0.3)
            grid.deleteChunk(c.x, c.y, c.z);
          lit.delete(key);
          what = `removeChunk ${key}`;
        }
        else if (r < 0.82) {
          const cell = randomCell();
          const previous = grid.get(cell.x, cell.y, cell.z);
          grid.set(cell.x, cell.y, cell.z, randomId());
          const withPrevious = random() < 0.5;
          light.updateCell(cell.x, cell.y, cell.z, withPrevious ? previous : undefined);
          what = `updateCell ${cell.x},${cell.y},${cell.z} from ${previous}${withPrevious ? ' known' : ''}`;
        }
        else {
          const min = randomCell();
          const size = v3(1 + pick(3), 1 + pick(3), 1 + pick(3));
          for (let z = 0; z < size.z; z++) {
            for (let y = 0; y < size.y; y++) {
              for (let x = 0; x < size.x; x++) {
                if (min.y + y < yLimit)
                  grid.set(min.x + x, min.y + y, min.z + z, randomId());
              }
            }
          }
          light.updateRegion(min, size);
          what = `updateRegion ${min.x},${min.y},${min.z}`;
        }
        expectMatchesReference(light, grid, lit, sky, `seed ${seed} step ${step} (${what})`);
      }
    }
  });
});
