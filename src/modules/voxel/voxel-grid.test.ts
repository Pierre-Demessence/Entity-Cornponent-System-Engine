import type { Vec3 } from '../math';
import type { VoxelIdType } from './voxel-grid';

import { describe, expect, it } from 'vitest';

import { VOXEL_MAX_CHUNK_COORD, VoxelGrid } from './voxel-grid';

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

function versions(grid: VoxelGrid): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of grid.chunks())
    out.set(`${c.cx},${c.cy},${c.cz}`, c.version);
  return out;
}

/** The keys of chunks whose version differs between two snapshots (new chunks included). */
function changedKeys(before: Map<string, number>, after: Map<string, number>): string[] {
  return [...after].filter(([k, v]) => before.get(k) !== v).map(([k]) => k).sort();
}

const SIZES: Vec3[] = [
  { x: 16, y: 16, z: 16 },
  { x: 4, y: 4, z: 4 },
  { x: 3, y: 5, z: 2 },
  { x: 1, y: 1, z: 1 },
  { x: 16, y: 48, z: 16 },
];
const ID_TYPES: VoxelIdType[] = ['uint8', 'uint16', 'uint32'];

describe('voxelGrid construction', () => {
  it('defaults to 16 cubed chunks of uint16 ids', () => {
    const grid = new VoxelGrid();
    expect(grid.chunkSize).toEqual({ x: 16, y: 16, z: 16 });
    expect(grid.idType).toBe('uint16');
    expect(grid.maxId).toBe(65535);
    expect(grid.ensureChunk(0, 0, 0).data).toBeInstanceOf(Uint16Array);
    expect(grid.ensureChunk(0, 0, 0).data.length).toBe(4096);
  });

  it.each(ID_TYPES)('stores %s chunks in the matching typed array', (idType) => {
    const grid = new VoxelGrid({ chunkSize: { x: 2, y: 3, z: 4 }, idType });
    const data = grid.ensureChunk(1, -1, 2).data;
    expect(data.length).toBe(24);
    expect(data.constructor).toBe({ uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array }[idType]);
    expect(grid.maxId).toBe({ uint8: 255, uint16: 65535, uint32: 4294967295 }[idType]);
  });

  it('rejects a chunk size that is not a positive integer and an unknown id type', () => {
    expect(() => new VoxelGrid({ chunkSize: { x: 0, y: 16, z: 16 } })).toThrow(RangeError);
    expect(() => new VoxelGrid({ chunkSize: { x: 16, y: 1.5, z: 16 } })).toThrow(RangeError);
    expect(() => new VoxelGrid({ chunkSize: { x: 16, y: 16, z: -4 } })).toThrow(RangeError);
    expect(() => new VoxelGrid({ idType: 'float32' as VoxelIdType })).toThrow(RangeError);
  });

  it('copies the chunk size so a caller cannot resize a live grid', () => {
    const size = { x: 4, y: 4, z: 4 };
    const grid = new VoxelGrid({ chunkSize: size });
    size.x = 99;
    expect(grid.chunkSize.x).toBe(4);
  });
});

describe('voxelGrid get and set', () => {
  it('reads 0 for every unwritten cell, out-of-range chunk keys included', () => {
    const grid = new VoxelGrid();
    expect(grid.get(0, 0, 0)).toBe(0);
    expect(grid.get(-1, -1, -1)).toBe(0);
    expect(grid.get(1e9, 0, 0)).toBe(0);
    expect(grid.get(0, -1e12, 0)).toBe(0);
    expect(grid.get(Infinity, 0, 0)).toBe(0);
    expect(grid.get(0, 0, Number.NaN)).toBe(0);
    expect(grid.chunkCount).toBe(0);
  });

  it('does not create a chunk when 0 is written into a missing one', () => {
    const grid = new VoxelGrid();
    grid.set(5, 5, 5, 0);
    grid.set(-100, 7, 33, 0);
    expect(grid.chunkCount).toBe(0);
    expect(grid.hasChunk(0, 0, 0)).toBe(false);
  });

  it('creates the chunk for a non-zero write', () => {
    const grid = new VoxelGrid();
    grid.set(5, 5, 5, 3);
    expect(grid.hasChunk(0, 0, 0)).toBe(true);
    expect(grid.get(5, 5, 5)).toBe(3);
    expect(grid.get(4, 5, 5)).toBe(0);
  });

  it.each(ID_TYPES)('round-trips cells across negative coordinates for %s ids', (idType) => {
    for (const chunkSize of SIZES) {
      const grid = new VoxelGrid({ chunkSize, idType });
      const random = rng(7);
      const model = new Map<string, number>();
      for (let i = 0; i < 400; i++) {
        const x = Math.floor(random() * 80) - 40;
        const y = Math.floor(random() * 80) - 40;
        const z = Math.floor(random() * 80) - 40;
        const id = Math.floor(random() * 4) === 0 ? 0 : 1 + Math.floor(random() * Math.min(grid.maxId, 250));
        grid.set(x, y, z, id);
        model.set(`${x},${y},${z}`, id);
      }
      for (const [key, id] of model) {
        const [x, y, z] = key.split(',').map(Number) as [number, number, number];
        expect(grid.get(x, y, z)).toBe(id);
      }
    }
  });

  it('stores the largest id of each width', () => {
    for (const idType of ID_TYPES) {
      const grid = new VoxelGrid({ idType });
      grid.set(-3, 2, -9, grid.maxId);
      expect(grid.get(-3, 2, -9)).toBe(grid.maxId);
    }
  });

  it('rejects ids that do not fit', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    expect(() => grid.set(0, 0, 0, 256)).toThrow(RangeError);
    expect(() => grid.set(0, 0, 0, -1)).toThrow(RangeError);
    expect(() => grid.set(0, 0, 0, 1.5)).toThrow(RangeError);
    expect(() => grid.set(0, 0, 0, Number.NaN)).toThrow(RangeError);
    expect(() => grid.fill({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, 300)).toThrow(RangeError);
    expect(grid.chunkCount).toBe(0);
  });

  it('addresses the cell containing a fractional coordinate', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    grid.set(-0.5, 3.9, 4.2, 7);
    expect(grid.get(-1, 3, 4)).toBe(7);
    expect(grid.get(-0.1, 3.5, 4.99)).toBe(7);
  });

  it('keeps reading correctly when the cached chunk is swapped and deleted', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    grid.set(0, 0, 0, 1);
    grid.set(4, 0, 0, 2);
    expect(grid.get(0, 0, 0)).toBe(1);
    expect(grid.get(4, 0, 0)).toBe(2);
    expect(grid.get(0, 0, 0)).toBe(1);
    grid.deleteChunk(0, 0, 0);
    expect(grid.get(0, 0, 0)).toBe(0);
    grid.set(0, 0, 0, 5);
    expect(grid.get(0, 0, 0)).toBe(5);
    grid.clear();
    expect(grid.get(0, 0, 0)).toBe(0);
    expect(grid.get(4, 0, 0)).toBe(0);
  });

  it('lays a chunk out x fastest, then y, then z', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 3, y: 4, z: 5 } });
    grid.set(2, 1, 3, 9);
    expect(grid.getChunk(0, 0, 0)!.data[2 + 3 * (1 + 4 * 3)]).toBe(9);
  });

  it('accepts the outermost chunks and throws beyond them', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 16, y: 16, z: 16 } });
    const edge = VOXEL_MAX_CHUNK_COORD;
    expect(edge).toBe(65536);
    grid.set(edge * 16 + 15, 0, 0, 1);
    grid.set(-edge * 16, -edge * 16, edge * 16, 2);
    expect(grid.get(edge * 16 + 15, 0, 0)).toBe(1);
    expect(grid.get(-edge * 16, -edge * 16, edge * 16)).toBe(2);
    expect(() => grid.set((edge + 1) * 16, 0, 0, 1)).toThrow(RangeError);
    expect(() => grid.set(0, -(edge + 1) * 16 + 15, 0, 1)).toThrow(RangeError);
    expect(() => grid.set(0, 0, -(edge + 1) * 16, 1)).toThrow(RangeError);
    expect(() => grid.set(Infinity, 0, 0, 1)).toThrow(RangeError);
    expect(() => grid.set(Number.NaN, 0, 0, 1)).toThrow(RangeError);
    expect(() => grid.set((edge + 1) * 16, 0, 0, 0)).toThrow(RangeError);
    expect(grid.get((edge + 1) * 16, 0, 0)).toBe(0);
    expect(grid.chunkCount).toBe(2);
  });

  it('keeps distinct chunks distinct at the extremes of the key range', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 1, y: 1, z: 1 } });
    const e = VOXEL_MAX_CHUNK_COORD;
    const coords: [number, number, number][] = [[e, e, e], [-e, -e, -e], [e, -e, e], [-e, e, -e], [0, 0, 0], [e, 0, 0], [0, e, 0], [0, 0, e]];
    coords.forEach(([x, y, z], i) => grid.set(x, y, z, i + 1));
    expect(grid.chunkCount).toBe(coords.length);
    coords.forEach(([x, y, z], i) => expect(grid.get(x, y, z)).toBe(i + 1));
  });
});

describe('voxelGrid chunk coordinates', () => {
  it('maps cells to chunks and back, with floor semantics for negatives', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 8, z: 2 } });
    expect(grid.chunkCoordOf(0, 0, 0)).toEqual({ x: 0, y: 0, z: 0 });
    expect(grid.chunkCoordOf(3, 7, 1)).toEqual({ x: 0, y: 0, z: 0 });
    expect(grid.chunkCoordOf(4, 8, 2)).toEqual({ x: 1, y: 1, z: 1 });
    expect(grid.chunkCoordOf(-1, -1, -1)).toEqual({ x: -1, y: -1, z: -1 });
    expect(grid.chunkCoordOf(-4, -8, -2)).toEqual({ x: -1, y: -1, z: -1 });
    expect(grid.chunkCoordOf(-5, -9, -3)).toEqual({ x: -2, y: -2, z: -2 });
    expect(grid.chunkOrigin(-2, 1, 3)).toEqual({ x: -8, y: 8, z: 6 });
    expect(grid.chunkOrigin(0, 0, 0)).toEqual({ x: 0, y: 0, z: 0 });
    const c = grid.chunkCoordOf(-5, 9, -3);
    const o = grid.chunkOrigin(c.x, c.y, c.z);
    expect([-5 - o.x, 9 - o.y, -3 - o.z].every((n, i) => n >= 0 && n < [4, 8, 2][i]!)).toBe(true);
  });

  it('finds, lists and deletes chunks', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    expect(grid.getChunk(0, 0, 0)).toBeUndefined();
    expect(grid.getChunk(0.5, 0, 0)).toBeUndefined();
    expect(grid.hasChunk(1e9, 0, 0)).toBe(false);
    grid.set(0, 0, 0, 1);
    grid.set(-1, 0, 0, 1);
    const chunk = grid.getChunk(-1, 0, 0)!;
    expect(chunk).toMatchObject({ cx: -1, cy: 0, cz: 0 });
    expect(grid.ensureChunk(-1, 0, 0)).toBe(chunk);
    expect([...grid.chunks()].map(c => c.cx)).toEqual([0, -1]);
    expect(grid.deleteChunk(-1, 0, 0)).toBe(true);
    expect(grid.deleteChunk(-1, 0, 0)).toBe(false);
    expect(grid.deleteChunk(1e9, 0, 0)).toBe(false);
    expect(grid.get(-1, 0, 0)).toBe(0);
    expect(grid.chunkCount).toBe(1);
  });

  it('ensureChunk creates an empty chunk, throws out of range, and versions nothing else', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    grid.set(0, 0, 0, 1);
    const before = grid.getChunk(0, 0, 0)!.version;
    const fresh = grid.ensureChunk(1, 0, 0);
    expect(fresh.data.every(v => v === 0)).toBe(true);
    expect(grid.getChunk(0, 0, 0)!.version).toBe(before);
    expect(() => grid.ensureChunk(VOXEL_MAX_CHUNK_COORD + 1, 0, 0)).toThrow(RangeError);
    expect(() => grid.ensureChunk(0.5, 0, 0)).toThrow(RangeError);
  });

  it('clear removes every chunk', () => {
    const grid = new VoxelGrid();
    grid.set(0, 0, 0, 1);
    grid.set(100, 100, 100, 1);
    grid.clear();
    expect(grid.chunkCount).toBe(0);
    expect([...grid.chunks()]).toEqual([]);
  });
});

describe('voxelGrid versions', () => {
  /** A 3x3x3 block of chunks, each with one marker cell, chunk size 4. */
  function surrounded(): VoxelGrid {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    for (let cz = -1; cz <= 1; cz++) {
      for (let cy = -1; cy <= 1; cy++) {
        for (let cx = -1; cx <= 1; cx++)
          grid.set(cx * 4 + 1, cy * 4 + 1, cz * 4 + 1, 1);
      }
    }
    return grid;
  }

  function bumpedBy(grid: VoxelGrid, action: () => void): string[] {
    const before = versions(grid);
    action();
    return changedKeys(before, versions(grid));
  }

  it('a change in a chunk interior bumps only that chunk', () => {
    const grid = surrounded();
    expect(bumpedBy(grid, () => grid.set(1, 1, 1, 9))).toEqual(['0,0,0']);
  });

  it('a change on a face bumps the chunk and that face neighbour', () => {
    const grid = surrounded();
    expect(bumpedBy(grid, () => grid.set(3, 1, 1, 9))).toEqual(['0,0,0', '1,0,0']);
    expect(bumpedBy(grid, () => grid.set(0, 1, 1, 9))).toEqual(['-1,0,0', '0,0,0']);
    expect(bumpedBy(grid, () => grid.set(1, 1, 3, 9))).toEqual(['0,0,0', '0,0,1']);
  });

  it('a change on an edge bumps the chunk, two face neighbours and the edge neighbour', () => {
    const grid = surrounded();
    expect(bumpedBy(grid, () => grid.set(3, 3, 1, 9))).toEqual(['0,0,0', '0,1,0', '1,0,0', '1,1,0']);
  });

  it('a change on a corner bumps the chunk and all 7 neighbours that touch it', () => {
    const grid = surrounded();
    const keys = bumpedBy(grid, () => grid.set(0, 0, 0, 9));
    expect(keys).toEqual(['-1,-1,-1', '-1,-1,0', '-1,0,-1', '-1,0,0', '0,-1,-1', '0,-1,0', '0,0,-1', '0,0,0']);
    expect(bumpedBy(grid, () => grid.set(3, 3, 3, 9))).toHaveLength(8);
  });

  it('with 1-cell chunks every change bumps all 27 around it', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 1, y: 1, z: 1 } });
    for (let z = -1; z <= 1; z++) {
      for (let y = -1; y <= 1; y++) {
        for (let x = -1; x <= 1; x++)
          grid.set(x, y, z, 1);
      }
    }
    expect(bumpedBy(grid, () => grid.set(0, 0, 0, 2))).toHaveLength(27);
    expect(bumpedBy(grid, () => grid.set(1, 1, 1, 2))).toHaveLength(8);
  });

  it('a non-cubic chunk size bumps on each axis at its own border', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 2, y: 5, z: 3 } });
    for (const [cx, cy, cz] of [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1], [-1, 0, 0]] as const)
      grid.ensureChunk(cx, cy, cz);
    expect(bumpedBy(grid, () => grid.set(1, 2, 1, 4))).toEqual(['0,0,0', '1,0,0']);
    expect(bumpedBy(grid, () => grid.set(0, 2, 1, 5))).toEqual(['-1,0,0', '0,0,0']);
    expect(bumpedBy(grid, () => grid.set(0, 4, 1, 6))).toEqual(['-1,0,0', '0,0,0', '0,1,0']);
    expect(bumpedBy(grid, () => grid.set(1, 4, 2, 7))).toEqual(['0,0,0', '0,0,1', '0,1,0', '1,0,0', '1,1,1']);
  });

  it('does not create or bump a missing neighbour', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    grid.set(1, 1, 1, 1);
    grid.set(3, 3, 3, 2);
    expect(grid.chunkCount).toBe(1);
  });

  it('writing the value a cell already holds bumps nothing', () => {
    const grid = surrounded();
    grid.set(3, 3, 3, 9);
    expect(bumpedBy(grid, () => grid.set(3, 3, 3, 9))).toEqual([]);
    expect(bumpedBy(grid, () => grid.set(2, 2, 2, 0))).toEqual([]);
    expect(bumpedBy(grid, () => grid.fill({ x: 3, y: 3, z: 3 }, { x: 1, y: 1, z: 1 }, 9))).toEqual([]);
  });

  it('assigns each bump a number from one grid-wide counter', () => {
    const grid = surrounded();
    const seen = new Set<number>();
    for (const c of grid.chunks())
      seen.add(c.version);
    expect(seen.size).toBe(27);
    const before = Math.max(...seen);
    grid.set(0, 0, 0, 9);
    for (const c of grid.chunks()) {
      if (!seen.has(c.version))
        expect(c.version).toBeGreaterThan(before);
    }
    const after = [...grid.chunks()].map(c => c.version);
    expect(new Set(after).size).toBe(27);
  });

  it('a recreated chunk never repeats an old version', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    const used = new Set<number>();
    for (let i = 0; i < 5; i++) {
      grid.set(1, 1, 1, i + 1);
      used.add(grid.getChunk(0, 0, 0)!.version);
      grid.deleteChunk(0, 0, 0);
    }
    expect(used.size).toBe(5);
    grid.set(1, 1, 1, 1);
    const reborn = grid.getChunk(0, 0, 0)!.version;
    expect(used.has(reborn)).toBe(false);
    expect(reborn).toBeGreaterThan(Math.max(...used));
    grid.clear();
    grid.set(1, 1, 1, 1);
    expect(grid.getChunk(0, 0, 0)!.version).toBeGreaterThan(reborn);
  });

  it('deleteChunk bumps its existing neighbours of every kind, not the missing ones nor chunks beyond', () => {
    const grid = surrounded();
    grid.set(9, 9, 9, 1);
    const keys = bumpedBy(grid, () => grid.deleteChunk(0, 0, 0));
    expect(keys).toHaveLength(26);
    expect(keys).not.toContain('0,0,0');
    expect(keys).not.toContain('2,2,2');
    expect(bumpedBy(grid, () => grid.deleteChunk(0, 0, 0))).toEqual([]);
    // Around (1,1,1) only (0..1)^3 and the far chunk (2,2,2) exist; (0,0,0) is already gone.
    expect(bumpedBy(grid, () => grid.deleteChunk(1, 1, 1))).toEqual(
      ['0,0,1', '0,1,0', '0,1,1', '1,0,0', '1,0,1', '1,1,0', '2,2,2'],
    );
  });

  it('touchChunk bumps the chunk and its existing neighbours, and reports a missing chunk', () => {
    const grid = surrounded();
    const keys = bumpedBy(grid, () => {
      grid.getChunk(0, 0, 0)!.data[0] = 5;
    });
    expect(keys).toEqual([]);
    expect(bumpedBy(grid, () => grid.touchChunk(0, 0, 0))).toHaveLength(27);
    expect(grid.touchChunk(9, 9, 9)).toBe(false);
    expect(grid.touchChunk(0.5, 0, 0)).toBe(false);
  });
});

describe('voxelGrid regions', () => {
  function randomBox(random: () => number, span: number): { min: Vec3; size: Vec3 } {
    return {
      min: { x: Math.floor(random() * span) - span / 2, y: Math.floor(random() * span) - span / 2, z: Math.floor(random() * span) - span / 2 },
      size: { x: Math.floor(random() * 12), y: Math.floor(random() * 12), z: Math.floor(random() * 12) },
    };
  }

  it('readRegion matches cell-by-cell get across chunk borders and negative coordinates', () => {
    for (const idType of ID_TYPES) {
      for (const chunkSize of SIZES) {
        const grid = new VoxelGrid({ chunkSize, idType });
        const random = rng(11);
        for (let i = 0; i < 300; i++)
          grid.set(Math.floor(random() * 40) - 20, Math.floor(random() * 40) - 20, Math.floor(random() * 40) - 20, 1 + Math.floor(random() * 200));
        for (let i = 0; i < 20; i++) {
          const { min, size } = randomBox(random, 40);
          const out = grid.readRegion(min, size);
          expect(out.constructor).toBe({ uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array }[idType]);
          expect(out.length).toBe(size.x * size.y * size.z);
          for (let z = 0; z < size.z; z++) {
            for (let y = 0; y < size.y; y++) {
              for (let x = 0; x < size.x; x++)
                expect(out[x + size.x * (y + size.y * z)]).toBe(grid.get(min.x + x, min.y + y, min.z + z));
            }
          }
        }
      }
    }
  });

  it('readRegion reuses and clears a given array and checks its length', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    grid.set(1, 1, 1, 7);
    const out = new Uint16Array(64).fill(99);
    const got = grid.readRegion({ x: 0, y: 0, z: 0 }, { x: 2, y: 2, z: 2 }, out);
    expect(got).toBe(out);
    expect([...out.subarray(0, 8)]).toEqual([0, 0, 0, 0, 0, 0, 0, 7]);
    expect(out[8]).toBe(99);
    expect(() => grid.readRegion({ x: 0, y: 0, z: 0 }, { x: 5, y: 5, z: 5 }, out)).toThrow(RangeError);
  });

  it('readRegion handles empty, out-of-range and huge-coordinate boxes without writing', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    grid.set(0, 0, 0, 1);
    expect(grid.readRegion({ x: 0, y: 0, z: 0 }, { x: 0, y: 5, z: 5 }).length).toBe(0);
    expect([...grid.readRegion({ x: 1e300, y: 0, z: 0 }, { x: 2, y: 2, z: 2 })]).toEqual(Array.from({ length: 8 }).fill(0));
    expect([...grid.readRegion({ x: -Infinity, y: 0, z: 0 }, { x: 2, y: 2, z: 2 })]).toEqual(Array.from({ length: 8 }).fill(0));
    expect([...grid.readRegion({ x: Number.NaN, y: 0, z: 0 }, { x: 1, y: 1, z: 1 })]).toEqual([0]);
    expect([...grid.readRegion({ x: -1, y: -1, z: -1 }, { x: 2, y: 2, z: 2 })][7]).toBe(1);
    expect(grid.chunkCount).toBe(1);
    expect(() => grid.readRegion({ x: 0, y: 0, z: 0 }, { x: -1, y: 1, z: 1 })).toThrow(RangeError);
    expect(() => grid.readRegion({ x: 0, y: 0, z: 0 }, { x: 1.5, y: 1, z: 1 })).toThrow(RangeError);
  });

  it('fill and writeRegion equal per-cell sets, and bump exactly the chunks per-cell sets bump', () => {
    for (const idType of ID_TYPES) {
      for (const chunkSize of SIZES) {
        const random = rng(21);
        const regional = new VoxelGrid({ chunkSize, idType });
        const model = new VoxelGrid({ chunkSize, idType });
        for (let step = 0; step < 30; step++) {
          const { min, size } = randomBox(random, 36);
          const before = versions(regional);
          const modelBefore = versions(model);
          if (random() < 0.5) {
            const id = Math.floor(random() * 3) === 0 ? 0 : 1 + Math.floor(random() * 100);
            regional.fill(min, size, id);
            for (let z = 0; z < size.z; z++) {
              for (let y = 0; y < size.y; y++) {
                for (let x = 0; x < size.x; x++)
                  model.set(min.x + x, min.y + y, min.z + z, id);
              }
            }
          }
          else {
            const data = new Uint32Array(size.x * size.y * size.z).map(() => (random() < 0.4 ? 0 : 1 + Math.floor(random() * 100)));
            regional.writeRegion(min, size, data);
            for (let z = 0; z < size.z; z++) {
              for (let y = 0; y < size.y; y++) {
                for (let x = 0; x < size.x; x++)
                  model.set(min.x + x, min.y + y, min.z + z, data[x + size.x * (y + size.y * z)]!);
              }
            }
          }
          expect(changedKeys(before, versions(regional))).toEqual(changedKeys(modelBefore, versions(model)));
          expect([...versions(regional).keys()].sort()).toEqual([...versions(model).keys()].sort());
        }
        for (const chunk of model.chunks())
          expect([...regional.getChunk(chunk.cx, chunk.cy, chunk.cz)!.data]).toEqual([...chunk.data]);
      }
    }
  });

  it('versions each chunk of a region once, from the shared counter', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    grid.fill({ x: -2, y: -2, z: -2 }, { x: 4, y: 4, z: 4 }, 1);
    const all = [...grid.chunks()].map(c => c.version);
    expect(all).toHaveLength(8);
    expect(new Set(all).size).toBe(8);
    const before = Math.max(...all);
    grid.fill({ x: -2, y: -2, z: -2 }, { x: 4, y: 4, z: 4 }, 2);
    for (const c of grid.chunks())
      expect(c.version).toBeGreaterThan(before);
    expect(new Set([...grid.chunks()].map(c => c.version)).size).toBe(8);
  });

  it('a region corner write bumps the neighbours that see the changed cell', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    for (let cz = -1; cz <= 1; cz++) {
      for (let cy = -1; cy <= 1; cy++) {
        for (let cx = -1; cx <= 1; cx++)
          grid.ensureChunk(cx, cy, cz);
      }
    }
    const before = versions(grid);
    grid.fill({ x: 3, y: 3, z: 3 }, { x: 1, y: 1, z: 1 }, 5);
    expect(changedKeys(before, versions(grid))).toEqual(['0,0,0', '0,0,1', '0,1,0', '0,1,1', '1,0,0', '1,0,1', '1,1,0', '1,1,1']);
  });

  it('fill and writeRegion of 0 create nothing in missing chunks and clear existing ones', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    grid.fill({ x: -10, y: -10, z: -10 }, { x: 20, y: 20, z: 20 }, 0);
    grid.writeRegion({ x: -10, y: -10, z: -10 }, { x: 2, y: 2, z: 2 }, new Uint8Array(8));
    expect(grid.chunkCount).toBe(0);
    grid.set(1, 1, 1, 3);
    grid.fill({ x: 0, y: 0, z: 0 }, { x: 4, y: 4, z: 4 }, 0);
    expect(grid.get(1, 1, 1)).toBe(0);
    expect(grid.chunkCount).toBe(1);
  });

  it('writeRegion creates only the chunks that receive a non-zero value', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    const data = new Uint8Array(8 * 2 * 2);
    data[0] = 1;
    grid.writeRegion({ x: 0, y: 0, z: 0 }, { x: 8, y: 2, z: 2 }, data);
    expect(grid.hasChunk(0, 0, 0)).toBe(true);
    expect(grid.hasChunk(1, 0, 0)).toBe(false);
    expect(grid.get(0, 0, 0)).toBe(1);
  });

  it('fills and writes whole chunk-aligned boxes, edge to edge', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 2, z: 3 } });
    grid.fill({ x: -4, y: -2, z: -3 }, { x: 8, y: 4, z: 6 }, 6);
    expect(grid.chunkCount).toBe(8);
    expect(grid.get(-4, -2, -3)).toBe(6);
    expect(grid.get(3, 1, 2)).toBe(6);
    expect(grid.get(4, 1, 2)).toBe(0);
    expect(grid.get(3, 2, 2)).toBe(0);
    expect(grid.get(3, 1, 3)).toBe(0);
    expect(grid.get(-5, 0, 0)).toBe(0);
  });

  it('throws before writing anything when a region reaches beyond the addressable range', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    const far = (VOXEL_MAX_CHUNK_COORD + 1) * 4;
    expect(() => grid.fill({ x: far - 2, y: 0, z: 0 }, { x: 4, y: 1, z: 1 }, 1)).toThrow(RangeError);
    expect(() => grid.writeRegion({ x: -far - 1, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, [1])).toThrow(RangeError);
    expect(() => grid.fill({ x: Infinity, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, 1)).toThrow(RangeError);
    expect(() => grid.fill({ x: 0, y: 0, z: 0 }, { x: -1, y: 1, z: 1 }, 1)).toThrow(RangeError);
    expect(() => grid.writeRegion({ x: 0, y: 0, z: 0 }, { x: 2, y: 2, z: 2 }, [1, 2, 3])).toThrow(RangeError);
    expect(grid.chunkCount).toBe(0);
    grid.fill({ x: far - 4, y: 0, z: 0 }, { x: 4, y: 1, z: 1 }, 1);
    expect(grid.get(far - 1, 0, 0)).toBe(1);
  });

  it('writeRegion rejects values the grid cannot store, writing nothing', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    const box = { x: 3, y: 1, z: 1 };
    for (const bad of [[1, 300, 2], [1, -1, 2], [1, 0.5, 2], [1, Number.NaN, 2], [1, undefined, 2]])
      expect(() => grid.writeRegion({ x: 0, y: 0, z: 0 }, box, bad as number[])).toThrow(RangeError);
    expect(grid.chunkCount).toBe(0);
    expect(grid.get(0, 0, 0)).toBe(0);
  });

  it('reads and writes boxes that straddle the addressable limit', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 } });
    const end = (VOXEL_MAX_CHUNK_COORD + 1) * 4;
    grid.set(end - 1, 0, 0, 7);
    grid.set(4 - end, 0, 0, 9);
    expect([...grid.readRegion({ x: end - 2, y: 0, z: 0 }, { x: 4, y: 1, z: 1 })]).toEqual([0, 7, 0, 0]);
    expect([...grid.readRegion({ x: 2 - end, y: 0, z: 0 }, { x: 4, y: 1, z: 1 })]).toEqual([0, 0, 9, 0]);
  });

  it('an empty region does nothing', () => {
    const grid = new VoxelGrid();
    grid.fill({ x: 0, y: 0, z: 0 }, { x: 0, y: 4, z: 4 }, 3);
    grid.writeRegion({ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 4 }, []);
    expect(grid.chunkCount).toBe(0);
  });

  it('round-trips a region through writeRegion and readRegion at negative coordinates', () => {
    const grid = new VoxelGrid({ chunkSize: { x: 3, y: 5, z: 2 }, idType: 'uint8' });
    const min = { x: -7, y: -11, z: -3 };
    const size = { x: 9, y: 12, z: 7 };
    const data = Uint8Array.from({ length: 9 * 12 * 7 }, (_, i) => (i * 37) % 251);
    grid.writeRegion(min, size, data);
    expect([...grid.readRegion(min, size)]).toEqual([...data]);
  });
});
