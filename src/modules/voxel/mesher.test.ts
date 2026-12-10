import type { Vec3 } from '../math';
import type { VoxelQuads, VoxelSource, VoxelVisibility } from './mesher';

import { describe, expect, it } from 'vitest';

import { meshGreedyQuads, meshVisibleFaces, VOXEL_FACE_NORMALS, VoxelFace } from './mesher';
import { VoxelGrid } from './voxel-grid';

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

function gridOf(cells: readonly (readonly [number, number, number, number])[], idType: 'uint8' | 'uint16' | 'uint32' = 'uint16'): VoxelGrid {
  const grid = new VoxelGrid({ chunkSize: { x: 4, y: 4, z: 4 }, idType });
  for (const [x, y, z, id] of cells)
    grid.set(x, y, z, id);
  return grid;
}

/** A source that only offers `get`, so the mesher takes the per-cell path. */
function getOnly(grid: VoxelGrid): VoxelSource {
  return { get: (x, y, z) => grid.get(x, y, z) };
}

const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** Every cell face a set of quads covers, as `face:x,y,z` (region-local cell) to id; a face covered twice fails. */
function paint(quads: VoxelQuads): Map<string, number> {
  const out = new Map<string, number>();
  for (let q = 0; q < quads.count; q++) {
    const f = quads.face[q]!;
    const axis = f >> 1;
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const w = quads.size[q * 2]!;
    const h = quads.size[q * 2 + 1]!;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const c = [0, 0, 0];
        c[axis] = quads.origin[q * 3 + axis]! - ((f & 1) === 0 ? 1 : 0);
        c[u] = quads.origin[q * 3 + u]! + i;
        c[v] = quads.origin[q * 3 + v]! + j;
        const key = `${f}:${c.join(',')}`;
        expect(out.has(key), `${key} covered twice`).toBe(false);
        out.set(key, quads.id[q]!);
      }
    }
  }
  return out;
}

const FACE_DELTA: readonly (readonly [number, number, number])[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/** The faces the draw rule gives, found cell by cell. */
function brute(get: (x: number, y: number, z: number) => number, vis: (id: number) => VoxelVisibility, min: Vec3, size: Vec3): Map<string, number> {
  const out = new Map<string, number>();
  for (let z = 0; z < size.z; z++) {
    for (let y = 0; y < size.y; y++) {
      for (let x = 0; x < size.x; x++) {
        const id = get(min.x + x, min.y + y, min.z + z);
        if (vis(id) === 'empty')
          continue;
        for (let f = 0; f < 6; f++) {
          const [dx, dy, dz] = FACE_DELTA[f]!;
          const nid = get(min.x + x + dx, min.y + y + dy, min.z + z + dz);
          const nv = vis(nid);
          if (nv === 'empty' || (nv === 'translucent' && nid !== id))
            out.set(`${f}:${x},${y},${z}`, id);
        }
      }
    }
  }
  return out;
}

/** Occlusion of the four vertices of a face of one cell, from the vertex positions out. */
function bruteAo(get: (x: number, y: number, z: number) => number, vis: (id: number) => VoxelVisibility, cell: Vec3, f: number): number[] {
  const axis = f >> 1;
  const positive = (f & 1) === 0;
  const u = (axis + 1) % 3;
  const v = (axis + 2) % 3;
  const corners = positive
    ? [[0, 0], [1, 0], [1, 1], [0, 1]]
    : [[0, 0], [0, 1], [1, 1], [1, 0]];
  const base = [cell.x, cell.y, cell.z];
  const opaque = (du: number, dv: number): number => {
    const c = [...base];
    c[axis]! += positive ? 1 : -1;
    c[u]! += du;
    c[v]! += dv;
    return vis(get(c[0]!, c[1]!, c[2]!)) === 'opaque' ? 1 : 0;
  };
  return corners.map(([cu, cv]) => {
    const du = cu === 1 ? 1 : -1;
    const dv = cv === 1 ? 1 : -1;
    const s1 = opaque(du, 0);
    const s2 = opaque(0, dv);
    return s1 && s2 ? 3 : s1 + s2 + opaque(du, dv);
  });
}

const visibility = (id: number): VoxelVisibility => (id === 0 ? 'empty' : id >= 8 ? 'translucent' : 'opaque');

function faceCount(quads: VoxelQuads, f: number): number {
  let n = 0;
  for (let q = 0; q < quads.count; q++) {
    if (quads.face[q] === f)
      n++;
  }
  return n;
}

describe('voxelFace', () => {
  it('has the fixed order and matching unit normals', () => {
    expect([VoxelFace.PosX, VoxelFace.NegX, VoxelFace.PosY, VoxelFace.NegY, VoxelFace.PosZ, VoxelFace.NegZ]).toEqual([0, 1, 2, 3, 4, 5]);
    expect(VOXEL_FACE_NORMALS).toEqual([v3(1, 0, 0), v3(-1, 0, 0), v3(0, 1, 0), v3(0, -1, 0), v3(0, 0, 1), v3(0, 0, -1)]);
  });
});

describe('meshVisibleFaces', () => {
  it('draws one quad per face of a lone cube, on the face plane', () => {
    const grid = gridOf([[0, 0, 0, 1]]);
    const quads = meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(1, 1, 1) });
    expect(quads.count).toBe(6);
    expect(quads.ambientOcclusion).toBe(false);
    expect(quads.min).toEqual(v3(0, 0, 0));
    const origins = new Map<number, number[]>();
    for (let q = 0; q < 6; q++) {
      origins.set(quads.face[q]!, [...quads.origin.slice(q * 3, q * 3 + 3)]);
      expect([...quads.size.slice(q * 2, q * 2 + 2)]).toEqual([1, 1]);
      expect(quads.id[q]).toBe(1);
      expect([...quads.ao.slice(q * 4, q * 4 + 4)]).toEqual([0, 0, 0, 0]);
    }
    expect(origins.get(VoxelFace.PosX)).toEqual([1, 0, 0]);
    expect(origins.get(VoxelFace.NegX)).toEqual([0, 0, 0]);
    expect(origins.get(VoxelFace.PosY)).toEqual([0, 1, 0]);
    expect(origins.get(VoxelFace.NegY)).toEqual([0, 0, 0]);
    expect(origins.get(VoxelFace.PosZ)).toEqual([0, 0, 1]);
    expect(origins.get(VoxelFace.NegZ)).toEqual([0, 0, 0]);
  });

  it('draws 10 quads for two touching cubes, none between them', () => {
    const grid = gridOf([[0, 0, 0, 1], [1, 0, 0, 1]]);
    const quads = meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(2, 1, 1) });
    expect(quads.count).toBe(10);
    const painted = paint(quads);
    expect(painted.has(`${VoxelFace.PosX}:0,0,0`)).toBe(false);
    expect(painted.has(`${VoxelFace.NegX}:1,0,0`)).toBe(false);
  });

  it('draws nothing for an empty region or a region of empty cells', () => {
    const grid = gridOf([[0, 0, 0, 1]]);
    expect(meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(0, 4, 4) }).count).toBe(0);
    expect(meshGreedyQuads(grid, { min: v3(0, 0, 0), size: v3(4, 0, 4) }).count).toBe(0);
    expect(meshVisibleFaces(grid, { min: v3(8, 8, 8), size: v3(3, 3, 3) }).count).toBe(0);
  });

  it('draws no face between two translucent cells of one id', () => {
    const grid = gridOf([[0, 0, 0, 9], [1, 0, 0, 9]]);
    const quads = meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(2, 1, 1) }, { visibility });
    expect(quads.count).toBe(10);
    const painted = paint(quads);
    expect(painted.has(`${VoxelFace.PosX}:0,0,0`)).toBe(false);
    expect(painted.has(`${VoxelFace.NegX}:1,0,0`)).toBe(false);
  });

  it('draws both faces between translucent cells of different ids', () => {
    const grid = gridOf([[0, 0, 0, 9], [1, 0, 0, 10]]);
    const quads = meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(2, 1, 1) }, { visibility });
    expect(quads.count).toBe(12);
  });

  it('draws only the opaque side between a translucent and an opaque cell', () => {
    const grid = gridOf([[0, 0, 0, 9], [1, 0, 0, 1]]);
    const painted = paint(meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(2, 1, 1) }, { visibility }));
    expect(painted.size).toBe(11);
    expect(painted.has(`${VoxelFace.PosX}:0,0,0`)).toBe(false);
    expect(painted.has(`${VoxelFace.NegX}:1,0,0`)).toBe(true);
  });

  it('draws only the translucent side between an empty and a translucent cell', () => {
    const grid = gridOf([[1, 0, 0, 9]]);
    const painted = paint(meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(2, 1, 1) }, { visibility }));
    expect(painted.size).toBe(6);
    expect(painted.has(`${VoxelFace.NegX}:1,0,0`)).toBe(true);
  });

  it('asks visibility once per distinct id, not once per cell', () => {
    const grid = gridOf([[0, 0, 0, 1], [1, 0, 0, 1], [2, 0, 0, 2], [3, 0, 0, 70000]], 'uint32');
    const asked: number[] = [];
    meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(4, 4, 4) }, {
      visibility: (id) => {
        asked.push(id);
        return id === 0 ? 'empty' : 'opaque';
      },
    });
    expect([...asked].sort((a, b) => a - b)).toEqual([0, 1, 2, 70000]);
  });

  it('rejects a visibility that answers something else, and a bad region', () => {
    const grid = gridOf([[0, 0, 0, 1]]);
    expect(() => meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(1, 1, 1) }, { visibility: () => 'solid' as VoxelVisibility })).toThrow(RangeError);
    expect(() => meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(1.5, 1, 1) })).toThrow(RangeError);
    expect(() => meshGreedyQuads(grid, { min: v3(0, 0, 0), size: v3(-1, 1, 1) })).toThrow(RangeError);
    expect(() => meshGreedyQuads(grid, { min: v3(Number.NaN, 0, 0), size: v3(1, 1, 1) })).toThrow(RangeError);
    expect(() => meshVisibleFaces({ get: () => 1, readRegion: () => [1] }, { min: v3(0, 0, 0), size: v3(1, 1, 1) })).toThrow(RangeError);
  });

  it('judges an edge cell by its real neighbour, whichever way the source reads', () => {
    // The region is x 0..3; the cell at x = 4 is outside it and decides the +x faces.
    const grid = gridOf([[3, 0, 0, 1], [4, 0, 0, 1], [3, 1, 0, 1], [3, 2, 0, 1], [3, 2, 1, 9]]);
    const region = { min: v3(0, 0, 0), size: v3(4, 3, 2) };
    const withRead = meshVisibleFaces(grid, region, { visibility });
    const withGet = meshVisibleFaces(getOnly(grid), region, { visibility });
    expect(withRead).toEqual(withGet);
    const painted = paint(withRead);
    expect(painted.has(`${VoxelFace.PosX}:3,0,0`)).toBe(false);
    expect(painted.has(`${VoxelFace.PosX}:3,1,0`)).toBe(true);
    expect(painted.has(`${VoxelFace.PosZ}:3,2,0`)).toBe(true);
    expect(painted.has(`${VoxelFace.NegZ}:3,2,1`)).toBe(false); // a translucent face toward an opaque cell is hidden
    expect(painted).toEqual(brute((x, y, z) => grid.get(x, y, z), visibility, region.min, region.size));
  });

  it('reads the region once, with readRegion alone when the source has it', () => {
    const grid = gridOf([[0, 0, 0, 1], [1, 0, 0, 1]]);
    const calls: { min: Vec3; size: Vec3 }[] = [];
    const source: VoxelSource = {
      get: () => {
        throw new Error('get must not be called');
      },
      readRegion: (min, size) => {
        calls.push({ min, size });
        return grid.readRegion(min, size);
      },
    };
    const quads = meshVisibleFaces(source, { min: v3(0, 0, 0), size: v3(2, 1, 1) });
    expect(quads.count).toBe(10);
    expect(calls).toEqual([{ min: v3(-1, -1, -1), size: v3(4, 3, 3) }]);
  });

  it('works for the three id types and keeps ids above 65,535', () => {
    for (const idType of ['uint8', 'uint16', 'uint32'] as const) {
      const id = idType === 'uint8' ? 200 : idType === 'uint16' ? 60000 : 4000000000;
      const grid = gridOf([[0, 0, 0, id]], idType);
      const quads = meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(1, 1, 1) });
      expect(quads.count).toBe(6);
      expect(new Set(quads.id)).toEqual(new Set([id]));
      expect(meshVisibleFaces(getOnly(grid), { min: v3(0, 0, 0), size: v3(1, 1, 1) })).toEqual(quads);
    }
  });

  it('applies the draw rule to uint32 ids above 65,535 through visibility', () => {
    const big = (id: number): VoxelVisibility => (id === 70001 ? 'empty' : id === 70000 ? 'translucent' : id === 0 ? 'empty' : 'opaque');
    const next = rng(99);
    const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint32' });
    const ids = [0, 1, 70000, 70001, 70002, 4000000000];
    for (let z = -1; z < 6; z++) {
      for (let y = -1; y < 6; y++) {
        for (let x = -1; x < 6; x++)
          grid.set(x, y, z, ids[Math.floor(next() * ids.length)]!);
      }
    }
    const region = { min: v3(0, 0, 0), size: v3(5, 5, 5) };
    const get = (x: number, y: number, z: number): number => grid.get(x, y, z);
    const expected = brute(get, big, region.min, region.size);
    expect(expected.size).toBeGreaterThan(0);
    for (const source of [grid, getOnly(grid)]) {
      expect(paint(meshVisibleFaces(source, region, { visibility: big }))).toEqual(expected);
      expect(paint(meshGreedyQuads(source, region, { visibility: big }))).toEqual(expected);
    }
    expect(new Set(brute(get, big, region.min, region.size).values()).has(70001)).toBe(false);
  });

  it('meshes a region at negative coordinates with region-local origins', () => {
    const grid = gridOf([[-5, -3, -2, 1]]);
    const quads = meshVisibleFaces(grid, { min: v3(-6, -4, -3), size: v3(3, 3, 3) });
    expect(quads.min).toEqual(v3(-6, -4, -3));
    expect(quads.count).toBe(6);
    const painted = paint(quads);
    expect([...painted.keys()].every(key => key.endsWith(':1,1,1'))).toBe(true);
    expect(quads.id[0]).toBe(1);
  });

  it('floors a fractional region min', () => {
    const grid = gridOf([[0, 0, 0, 1]]);
    const quads = meshVisibleFaces(grid, { min: v3(0.7, 0.2, 0.9), size: v3(1, 1, 1) });
    expect(quads.min).toEqual(v3(0, 0, 0));
    expect(quads.count).toBe(6);
  });

  it('matches a cell-by-cell check on seeded random grids', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const next = rng(seed);
      const grid = new VoxelGrid({ chunkSize: v3(3, 4, 5), idType: 'uint8' });
      const min = v3(Math.floor(next() * 9) - 6, Math.floor(next() * 9) - 6, Math.floor(next() * 9) - 6);
      const size = v3(1 + Math.floor(next() * 9), 1 + Math.floor(next() * 7), 1 + Math.floor(next() * 9));
      const density = 0.1 + next() * 0.8;
      for (let z = min.z - 2; z < min.z + size.z + 2; z++) {
        for (let y = min.y - 2; y < min.y + size.y + 2; y++) {
          for (let x = min.x - 2; x < min.x + size.x + 2; x++) {
            if (next() < density)
              grid.set(x, y, z, 1 + Math.floor(next() * 10));
          }
        }
      }
      const get = (x: number, y: number, z: number): number => grid.get(x, y, z);
      const region = { min, size };
      const expected = brute(get, visibility, min, size);
      const visible = meshVisibleFaces(grid, region, { visibility });
      expect(paint(visible)).toEqual(expected);
      expect(visible.count).toBe(expected.size);
      expect(meshVisibleFaces(getOnly(grid), region, { visibility })).toEqual(visible);
      const greedy = meshGreedyQuads(grid, region, { visibility });
      expect(paint(greedy)).toEqual(expected);
      expect(greedy.count).toBeLessThanOrEqual(visible.count);
      expect(meshGreedyQuads(getOnly(grid), region, { visibility })).toEqual(greedy);
    }
  });
});

describe('ambient occlusion', () => {
  const ground = (extra: readonly (readonly [number, number, number, number])[]): VoxelGrid => {
    const cells: [number, number, number, number][] = [];
    for (let x = 0; x < 5; x++) {
      for (let z = 0; z < 5; z++)
        cells.push([x, 0, z, 1]);
    }
    return gridOf([...cells, ...extra]);
  };
  // Only the ground layer is in the region; the blocks above it sit in the border.
  const region = { min: v3(0, 0, 0), size: v3(5, 1, 5) };

  /** Occlusion of the top face of ground cell (1, 0, 2). */
  const topAo = (grid: VoxelGrid, options = {}): number[] => {
    const quads = meshVisibleFaces(grid, region, { ambientOcclusion: true, visibility, ...options });
    for (let q = 0; q < quads.count; q++) {
      if (quads.face[q] === VoxelFace.PosY && quads.origin[q * 3] === 1 && quads.origin[q * 3 + 2] === 2)
        return [...quads.ao.slice(q * 4, q * 4 + 4)];
    }
    throw new Error('top face not found');
  };

  it('is 0 everywhere on open ground, and off by default', () => {
    expect(topAo(ground([]))).toEqual([0, 0, 0, 0]);
    const off = meshVisibleFaces(ground([[2, 1, 2, 1]]), region);
    expect(off.ambientOcclusion).toBe(false);
    expect(new Set(off.ao)).toEqual(new Set([0]));
  });

  it('counts an edge neighbour on the two vertices beside it', () => {
    // The block at +v (+x) touches the vertices on the +v side: 2 and 3.
    expect(topAo(ground([[2, 1, 2, 1]]))).toEqual([0, 0, 1, 1]);
  });

  it('counts a corner neighbour on one vertex', () => {
    expect(topAo(ground([[2, 1, 3, 1]]))).toEqual([0, 0, 1, 0]);
  });

  it('gives 3 when both sides are opaque, whatever the corner', () => {
    expect(topAo(ground([[1, 1, 3, 1], [2, 1, 2, 1]]))).toEqual([0, 1, 3, 1]);
  });

  it('lets only opaque cells occlude', () => {
    expect(topAo(ground([[2, 1, 2, 9]]))).toEqual([0, 0, 0, 0]);
    expect(topAo(ground([[2, 1, 2, 9], [1, 1, 3, 1]]))).toEqual([0, 1, 1, 0]);
  });

  it('matches a vertex-by-vertex check on every drawn face of seeded random grids', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const next = rng(seed * 7919);
      const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint8' });
      const min = v3(-3, -2, -3);
      const size = v3(5, 4, 5);
      const density = 0.15 + next() * 0.6;
      for (let z = -5; z < 4; z++) {
        for (let y = -4; y < 4; y++) {
          for (let x = -5; x < 4; x++) {
            if (next() < density)
              grid.set(x, y, z, 1 + Math.floor(next() * 9));
          }
        }
      }
      const get = (x: number, y: number, z: number): number => grid.get(x, y, z);
      const region = { min, size };
      const visible = meshVisibleFaces(grid, region, { ambientOcclusion: true, visibility });
      expect(visible.ambientOcclusion).toBe(true);
      for (let q = 0; q < visible.count; q++) {
        const f = visible.face[q]!;
        const cell = { x: min.x, y: min.y, z: min.z };
        const axis = f >> 1;
        const c = [visible.origin[q * 3]!, visible.origin[q * 3 + 1]!, visible.origin[q * 3 + 2]!];
        c[axis]! -= (f & 1) === 0 ? 1 : 0;
        cell.x += c[0]!;
        cell.y += c[1]!;
        cell.z += c[2]!;
        expect([...visible.ao.slice(q * 4, q * 4 + 4)]).toEqual(bruteAo(get, visibility, cell, f));
      }
      // Greedy quads carry one flat value and cover cells that all have it.
      const greedy = meshGreedyQuads(grid, region, { ambientOcclusion: true, visibility });
      const brutePaint = brute(get, visibility, min, size);
      expect(paint(greedy)).toEqual(brutePaint);
      for (let q = 0; q < greedy.count; q++) {
        const f = greedy.face[q]!;
        const axis = f >> 1;
        const u = (axis + 1) % 3;
        const v = (axis + 2) % 3;
        const ao = [...greedy.ao.slice(q * 4, q * 4 + 4)];
        if (greedy.size[q * 2]! * greedy.size[q * 2 + 1]! > 1)
          expect(new Set(ao).size).toBe(1);
        for (let j = 0; j < greedy.size[q * 2 + 1]!; j++) {
          for (let i = 0; i < greedy.size[q * 2]!; i++) {
            const cc = [greedy.origin[q * 3]!, greedy.origin[q * 3 + 1]!, greedy.origin[q * 3 + 2]!];
            cc[axis]! -= (f & 1) === 0 ? 1 : 0;
            cc[u]! += i;
            cc[v]! += j;
            expect(bruteAo(get, visibility, v3(min.x + cc[0]!, min.y + cc[1]!, min.z + cc[2]!), f)).toEqual(ao);
          }
        }
      }
    }
  });
});

describe('meshGreedyQuads', () => {
  it('meshes a 16 × 16 slab as six quads', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(0, 0, 0), v3(16, 1, 16), 3);
    const quads = meshGreedyQuads(grid, { min: v3(0, 0, 0), size: v3(16, 1, 16) });
    expect(quads.count).toBe(6);
    const top = [...Array.from({ length: 6 }, (_, q) => q)].find(q => quads.face[q] === VoxelFace.PosY)!;
    expect([...quads.size.slice(top * 2, top * 2 + 2)]).toEqual([16, 16]);
    const visible = meshVisibleFaces(grid, { min: v3(0, 0, 0), size: v3(16, 1, 16) });
    expect(visible.count).toBe(16 * 16 * 2 + 16 * 4);
    expect(paint(quads)).toEqual(paint(visible));
  });

  it('covers the faces of a block of cells with equal area per direction and fewer quads', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(0, 0, 0), v3(6, 3, 5), 1);
    grid.set(2, 3, 2, 1);
    const region = { min: v3(-1, -1, -1), size: v3(8, 6, 7) };
    const visible = meshVisibleFaces(grid, region);
    const greedy = meshGreedyQuads(grid, region);
    expect(paint(greedy)).toEqual(paint(visible));
    expect(greedy.count).toBeLessThan(visible.count);
    for (let f = 0; f < 6; f++)
      expect(faceCount(greedy, f)).toBeLessThanOrEqual(faceCount(visible, f));
  });

  it('never merges across ids', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(0, 0, 0), v3(4, 1, 4), 1);
    grid.fill(v3(2, 0, 0), v3(2, 1, 4), 2);
    const quads = meshGreedyQuads(grid, { min: v3(0, 0, 0), size: v3(4, 1, 4) });
    // Top and bottom: one quad per id; the four sides: ids split the long ones.
    expect(faceCount(quads, VoxelFace.PosY)).toBe(2);
    expect(faceCount(quads, VoxelFace.NegY)).toBe(2);
    const painted = paint(quads);
    for (const [key, id] of painted) {
      const [, cell] = key.split(':');
      expect(id).toBe(Number(cell!.split(',')[0]) < 2 ? 1 : 2);
    }
  });

  it('never merges across ambient occlusion, and merges freely with it off', () => {
    const grid = new VoxelGrid({ idType: 'uint8' });
    grid.fill(v3(0, 0, 0), v3(5, 1, 5), 1);
    grid.set(5, 1, 2, 1); // in the border, beside the ground's +x edge
    const region = { min: v3(0, 0, 0), size: v3(5, 1, 5) };
    expect(faceCount(meshGreedyQuads(grid, region), VoxelFace.PosY)).toBe(1);
    const shaded = meshGreedyQuads(grid, region, { ambientOcclusion: true });
    const visible = meshVisibleFaces(grid, region, { ambientOcclusion: true });
    expect(paint(shaded)).toEqual(paint(visible));
    expect(faceCount(shaded, VoxelFace.PosY)).toBeGreaterThan(1);
    expect(shaded.count).toBeLessThan(visible.count);
    /** The ao of the top-face quad covering ground cell (x, 0, z), with its size. */
    const topAt = (x: number, z: number): { ao: number[]; cells: number } => {
      for (let q = 0; q < shaded.count; q++) {
        // PosY: u = z, v = x.
        if (shaded.face[q] === VoxelFace.PosY && x >= shaded.origin[q * 3]! && x < shaded.origin[q * 3]! + shaded.size[q * 2 + 1]!
          && z >= shaded.origin[q * 3 + 2]! && z < shaded.origin[q * 3 + 2]! + shaded.size[q * 2]!) {
          return { ao: [...shaded.ao.slice(q * 4, q * 4 + 4)], cells: shaded.size[q * 2]! * shaded.size[q * 2 + 1]! };
        }
      }
      throw new Error('not found');
    };
    expect(topAt(4, 2)).toEqual({ ao: [0, 0, 1, 1], cells: 1 });
    expect(topAt(4, 3)).toEqual({ ao: [0, 0, 0, 1], cells: 1 });
    expect(topAt(4, 1)).toEqual({ ao: [0, 0, 1, 0], cells: 1 });
    expect(topAt(0, 0)).toEqual({ ao: [0, 0, 0, 0], cells: 20 });
  });

  it('judges a region edge by the real neighbour, whichever way the source reads', () => {
    const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint8' });
    grid.fill(v3(0, 0, 0), v3(4, 2, 8), 1);
    grid.fill(v3(4, 1, 0), v3(2, 2, 8), 1);
    const region = { min: v3(0, 0, 0), size: v3(4, 3, 8) };
    const a = meshGreedyQuads(grid, region, { ambientOcclusion: true });
    const b = meshGreedyQuads(getOnly(grid), region, { ambientOcclusion: true });
    expect(a).toEqual(b);
    const painted = paint(a);
    // The wall at x = 4 starts at y = 1: the +x face of (3, 0, z) is open, that of (3, 1, z) is buried.
    expect(painted.has(`${VoxelFace.PosX}:3,0,0`)).toBe(true);
    expect(painted.has(`${VoxelFace.PosX}:3,1,0`)).toBe(false);
    expect(painted.has(`${VoxelFace.PosX}:3,1,7`)).toBe(false);
  });
});

describe('emptySides', () => {
  const ALL_SIDES = [VoxelFace.PosX, VoxelFace.NegX, VoxelFace.PosY, VoxelFace.NegY, VoxelFace.PosZ, VoxelFace.NegZ];

  /** A getter that reads the one-cell slab beyond each listed side of the region as empty, edges and corners included. */
  function masked(get: (x: number, y: number, z: number) => number, min: Vec3, size: Vec3, sides: readonly number[]): (x: number, y: number, z: number) => number {
    return (x, y, z) => {
      const beyond = (face: number, hit: boolean): boolean => sides.includes(face) && hit;
      if (
        beyond(VoxelFace.PosX, x === min.x + size.x) || beyond(VoxelFace.NegX, x === min.x - 1)
        || beyond(VoxelFace.PosY, y === min.y + size.y) || beyond(VoxelFace.NegY, y === min.y - 1)
        || beyond(VoxelFace.PosZ, z === min.z + size.z) || beyond(VoxelFace.NegZ, z === min.z - 1)
      ) {
        return 0;
      }
      return get(x, y, z);
    };
  }

  /** Solid ground below y = 2 over a wide area, so every region border borders solid cells. */
  function ground(): VoxelGrid {
    const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint8' });
    grid.fill(v3(-4, -4, -4), v3(16, 6, 16), 1);
    return grid;
  }

  it('draws the faces toward a listed side that its neighbours would hide', () => {
    const grid = ground();
    const region = { min: v3(0, 0, 0), size: v3(4, 2, 4) };
    const closed = paint(meshVisibleFaces(grid, region));
    expect(closed.has(`${VoxelFace.PosX}:3,0,0`)).toBe(false);
    const open = paint(meshVisibleFaces(grid, region, { emptySides: [VoxelFace.PosX] }));
    for (let y = 0; y < 2; y++) {
      for (let z = 0; z < 4; z++)
        expect(open.has(`${VoxelFace.PosX}:3,${y},${z}`)).toBe(true);
    }
    // Only the listed side changed.
    for (const key of closed.keys())
      expect(open.has(key)).toBe(true);
    expect(open.size).toBe(closed.size + 8);
  });

  it('matches a cell-by-cell check with the slab masked, on seeded random grids and every side set', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const next = rng(seed * 7919);
      const grid = new VoxelGrid({ chunkSize: v3(3, 4, 5), idType: 'uint8' });
      const min = v3(Math.floor(next() * 7) - 4, Math.floor(next() * 7) - 4, Math.floor(next() * 7) - 4);
      const size = v3(1 + Math.floor(next() * 6), 1 + Math.floor(next() * 5), 1 + Math.floor(next() * 6));
      for (let z = min.z - 2; z < min.z + size.z + 2; z++) {
        for (let y = min.y - 2; y < min.y + size.y + 2; y++) {
          for (let x = min.x - 2; x < min.x + size.x + 2; x++) {
            if (next() < 0.65)
              grid.set(x, y, z, 1 + Math.floor(next() * 10));
          }
        }
      }
      const sides = ALL_SIDES.filter(() => next() < 0.5);
      const get = masked((x, y, z) => grid.get(x, y, z), min, size, sides);
      const region = { min, size };
      const expected = brute(get, visibility, min, size);
      const options = { emptySides: sides, visibility };
      const visible = meshVisibleFaces(grid, region, options);
      expect(paint(visible)).toEqual(expected);
      expect(meshVisibleFaces(getOnly(grid), region, options)).toEqual(visible);
      const greedy = meshGreedyQuads(grid, region, options);
      expect(paint(greedy)).toEqual(expected);
      expect(meshGreedyQuads(getOnly(grid), region, options)).toEqual(greedy);

      // Ambient occlusion reads the masked slab as open too.
      const shaded = meshVisibleFaces(grid, region, { ...options, ambientOcclusion: true });
      expect(shaded.count).toBe(visible.count);
      for (let q = 0; q < shaded.count; q++) {
        const f = shaded.face[q]!;
        const cell = v3(
          min.x + shaded.origin[q * 3]! - (f === VoxelFace.PosX ? 1 : 0),
          min.y + shaded.origin[q * 3 + 1]! - (f === VoxelFace.PosY ? 1 : 0),
          min.z + shaded.origin[q * 3 + 2]! - (f === VoxelFace.PosZ ? 1 : 0),
        );
        expect([...shaded.ao.slice(q * 4, q * 4 + 4)]).toEqual(bruteAo(get, visibility, cell, f));
      }
    }
  });

  it('reads the edge and corner cells of the slab as empty for ambient occlusion', () => {
    const grid = new VoxelGrid({ chunkSize: v3(4, 4, 4), idType: 'uint8' });
    grid.fill(v3(0, 0, 0), v3(4, 1, 4), 1);
    grid.set(4, 1, 1, 1); // beyond +x, above the region: an edge cell of the slab
    grid.set(4, 1, 4, 1); // beyond +x and +z: a corner cell
    const region = { min: v3(0, 0, 0), size: v3(4, 1, 4) };
    const topAo = (options: object, x: number, z: number): number[] => {
      const quads = meshVisibleFaces(grid, region, { ambientOcclusion: true, ...options });
      for (let q = 0; q < quads.count; q++) {
        if (quads.face[q] === VoxelFace.PosY && quads.origin[q * 3] === x && quads.origin[q * 3 + 2] === z)
          return [...quads.ao.slice(q * 4, q * 4 + 4)];
      }
      throw new Error('top face not found');
    };
    expect(topAo({}, 3, 1)).not.toEqual([0, 0, 0, 0]);
    expect(topAo({ emptySides: [VoxelFace.PosX] }, 3, 1)).toEqual([0, 0, 0, 0]);
    expect(topAo({}, 3, 3)).not.toEqual([0, 0, 0, 0]);
    // The corner cell belongs to both slabs: either side alone opens it.
    expect(topAo({ emptySides: [VoxelFace.PosZ] }, 3, 3)).toEqual([0, 0, 0, 0]);
    expect(topAo({ emptySides: [VoxelFace.PosX] }, 3, 3)).toEqual([0, 0, 0, 0]);
    // An unrelated side changes nothing.
    expect(topAo({ emptySides: [VoxelFace.NegX] }, 3, 1)).toEqual(topAo({}, 3, 1));
  });

  it('changes nothing without a listed side', () => {
    const grid = ground();
    const region = { min: v3(0, 0, 0), size: v3(4, 2, 4) };
    expect(meshVisibleFaces(grid, region, { emptySides: [] })).toEqual(meshVisibleFaces(grid, region));
    expect(meshGreedyQuads(grid, region, { emptySides: [] })).toEqual(meshGreedyQuads(grid, region));
    expect(meshGreedyQuads(grid, region, { emptySides: [VoxelFace.PosX, VoxelFace.PosX] }))
      .toEqual(meshGreedyQuads(grid, region, { emptySides: [VoxelFace.PosX] }));
  });

  it('throws a RangeError for a value that is not a face', () => {
    const grid = ground();
    const region = { min: v3(0, 0, 0), size: v3(2, 2, 2) };
    for (const bad of [6, -1, 1.5, Number.NaN]) {
      expect(() => meshVisibleFaces(grid, region, { emptySides: [bad as VoxelFace] })).toThrow(RangeError);
      expect(() => meshGreedyQuads(grid, region, { emptySides: [bad as VoxelFace] })).toThrow(RangeError);
    }
  });
});
