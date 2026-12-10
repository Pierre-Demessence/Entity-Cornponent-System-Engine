import type { Vec3 } from '../math';

import { describe, expect, it } from 'vitest';

import { rayVsAabb3 } from '../collision-3d';
import { voxelCellBox } from './sweep';
import { raycastVoxels, traverseVoxels } from './traversal';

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

interface Visit { n: Vec3; t: number; x: number; y: number; z: number }

function walk(origin: Vec3, dir: Vec3, maxDistance: number): Visit[] {
  const visits: Visit[] = [];
  traverseVoxels(origin, dir, maxDistance, (x, y, z, n, t) => {
    visits.push({ n: { ...n }, t, x, y, z });
    return false;
  });
  return visits;
}

describe('traverseVoxels', () => {
  it('visits the starting cell first, with a zero normal and t = 0', () => {
    const [first] = walk({ x: 2.5, y: -0.5, z: 0.1 }, { x: 1, y: 0, z: 0 }, 3);
    expect(first).toEqual({ n: { x: 0, y: 0, z: 0 }, t: 0, x: 2, y: -1, z: 0 });
  });

  it('walks along an axis with the entered face as the normal', () => {
    const visits = walk({ x: 0.5, y: 0.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, 2.4);
    expect(visits.map(v => [v.x, v.y, v.z])).toEqual([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
    expect(visits.map(v => v.t)).toEqual([0, 0.5, 1.5]);
    expect(visits[1]!.n).toEqual({ x: -1, y: 0, z: 0 });
    const back = walk({ x: 0.5, y: 0.5, z: 0.5 }, { x: 0, y: -1, z: 0 }, 1);
    expect(back.map(v => [v.x, v.y, v.z])).toEqual([[0, 0, 0], [0, -1, 0]]);
    expect(back[1]!.n).toEqual({ x: 0, y: 1, z: 0 });
    expect(back[1]!.t).toBe(0.5);
  });

  it('visits the cells of a diagonal in the order the ray crosses them', () => {
    const visits = walk({ x: 0.25, y: 0.5, z: 0.5 }, { x: 1, y: 0.5, z: 0 }, 4);
    expect(visits.map(v => [v.x, v.y])).toEqual([[0, 0], [1, 0], [1, 1], [2, 1], [3, 1], [3, 2]]);
    for (let i = 1; i < visits.length; i++)
      expect(visits[i]!.t).toBeGreaterThanOrEqual(visits[i - 1]!.t);
  });

  it('measures t in world units along the normalised direction', () => {
    const unit = walk({ x: 0.5, y: 0.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, 5);
    const long = walk({ x: 0.5, y: 0.5, z: 0.5 }, { x: 40, y: 0, z: 0 }, 5);
    expect(long).toEqual(unit);
    const diagonal = walk({ x: 0.5, y: 0.5, z: 0.5 }, { x: 3, y: 4, z: 0 }, 10);
    const crossing = diagonal.find(v => v.x === 1 && v.y === 1);
    expect(crossing!.t).toBeCloseTo(0.5 / 0.6, 12);
  });

  it('stops when the visitor returns true, and stops at maxDistance', () => {
    const seen: number[] = [];
    traverseVoxels({ x: 0.5, y: 0.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, 100, (x) => {
      seen.push(x);
      return x === 3;
    });
    expect(seen).toEqual([0, 1, 2, 3]);
    expect(walk({ x: 0.5, y: 0.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, 0)).toHaveLength(1);
    expect(walk({ x: 0.5, y: 0.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, 1.5)).toHaveLength(3);
    expect(walk({ x: 0.5, y: 0.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, 1.4999)).toHaveLength(2);
  });

  it('visits nothing for a zero or non-finite direction or origin, or a negative distance', () => {
    const o = { x: 0.5, y: 0.5, z: 0.5 };
    expect(walk(o, { x: 0, y: 0, z: 0 }, 5)).toEqual([]);
    expect(walk(o, { x: Number.NaN, y: 0, z: 1 }, 5)).toEqual([]);
    expect(walk(o, { x: Infinity, y: 0, z: 0 }, 5)).toEqual([]);
    expect(walk({ x: Number.NaN, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 5)).toEqual([]);
    expect(walk(o, { x: 1, y: 0, z: 0 }, -1)).toEqual([]);
  });

  it('throws for a non-finite maxDistance', () => {
    const o = { x: 0, y: 0, z: 0 };
    const d = { x: 1, y: 0, z: 0 };
    expect(() => traverseVoxels(o, d, Infinity, () => true)).toThrow(RangeError);
    expect(() => traverseVoxels(o, d, Number.NaN, () => true)).toThrow(RangeError);
  });

  it('crosses each boundary exactly once when the ray starts on a grid line', () => {
    const forward = walk({ x: 2, y: 0.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, 2);
    expect(forward.map(v => v.x)).toEqual([2, 3, 4]);
    const backward = walk({ x: 2, y: 0.5, z: 0.5 }, { x: -1, y: 0, z: 0 }, 2);
    expect(backward.map(v => v.x)).toEqual([2, 1, 0, -1]);
  });
});

describe('raycastVoxels', () => {
  const wall = (x: number): boolean => x === 3;

  it('returns the cell, previous cell, face normal, distance and point', () => {
    const hit = raycastVoxels(wall, { x: 0.5, y: 0.5, z: 0.5 }, { x: 2, y: 0, z: 0 }, 10);
    expect(hit).toEqual({
      cell: { x: 3, y: 0, z: 0 },
      distance: 2.5,
      normal: { x: -1, y: 0, z: 0 },
      point: { x: 3, y: 0.5, z: 0.5 },
      previous: { x: 2, y: 0, z: 0 },
    });
  });

  it('reports the face on the other side of a block for a ray going the other way', () => {
    const hit = raycastVoxels(wall, { x: 8.5, y: 0.5, z: 0.5 }, { x: -1, y: 0, z: 0 }, 10);
    expect(hit?.cell).toEqual({ x: 3, y: 0, z: 0 });
    expect(hit?.normal).toEqual({ x: 1, y: 0, z: 0 });
    expect(hit?.previous).toEqual({ x: 4, y: 0, z: 0 });
    expect(hit?.distance).toBe(4.5);
  });

  it('hits a block it starts inside at distance 0, with a zero normal and previous === cell', () => {
    const hit = raycastVoxels(wall, { x: 3.4, y: 0.2, z: 0.7 }, { x: 1, y: 1, z: 0 }, 10);
    expect(hit?.distance).toBe(0);
    expect(hit?.normal).toEqual({ x: 0, y: 0, z: 0 });
    expect(hit?.cell).toEqual({ x: 3, y: 0, z: 0 });
    expect(hit?.previous).toBe(hit?.cell);
    expect(hit?.point).toEqual({ x: 3.4, y: 0.2, z: 0.7 });
  });

  it('does not treat a later cell reached at distance 0 as the start', () => {
    const hit = raycastVoxels(x => x === 1, { x: 2, y: 0.5, z: 0.5 }, { x: -1, y: 0, z: 0 }, 5);
    expect(hit?.cell).toEqual({ x: 1, y: 0, z: 0 });
    expect(hit?.previous).toEqual({ x: 2, y: 0, z: 0 });
    expect(hit?.normal).toEqual({ x: 1, y: 0, z: 0 });
    expect(hit?.distance).toBe(0);
  });

  it('returns null for a miss, a zero or non-finite direction and a block beyond maxDistance', () => {
    const o = { x: 0.5, y: 0.5, z: 0.5 };
    expect(raycastVoxels(wall, o, { x: 0, y: 1, z: 0 }, 10)).toBeNull();
    expect(raycastVoxels(wall, o, { x: 1, y: 0, z: 0 }, 2.4)).toBeNull();
    expect(raycastVoxels(wall, o, { x: 0, y: 0, z: 0 }, 10)).toBeNull();
    expect(raycastVoxels(wall, o, { x: Number.NaN, y: 0, z: 0 }, 10)).toBeNull();
    expect(raycastVoxels(wall, o, { x: Infinity, y: 0, z: 0 }, 10)).toBeNull();
  });

  it('throws for a non-finite maxDistance', () => {
    const o = { x: 0.5, y: 0.5, z: 0.5 };
    const d = { x: 1, y: 0, z: 0 };
    expect(() => raycastVoxels(wall, o, d, Infinity)).toThrow(RangeError);
    expect(() => raycastVoxels(wall, o, d, Number.NaN)).toThrow(RangeError);
  });

  it('matches a brute-force rayVsAabb3 over every cell on 500 seeded grids', () => {
    const next = rng(20240607);
    const size = 7;
    let hits = 0;
    for (let n = 0; n < 500; n++) {
      const solid = new Set<number>();
      const density = 0.1 + next() * 0.4;
      const key = (x: number, y: number, z: number): number => x + size * (y + size * z);
      for (let i = 0; i < size ** 3; i++) {
        if (next() < density)
          solid.add(i);
      }
      const isSolid = (x: number, y: number, z: number): boolean =>
        x >= 0 && y >= 0 && z >= 0 && x < size && y < size && z < size && solid.has(key(x, y, z));

      let origin: Vec3;
      do {
        origin = { x: next() * 9 - 1, y: next() * 9 - 1, z: next() * 9 - 1 };
      } while (isSolid(Math.floor(origin.x), Math.floor(origin.y), Math.floor(origin.z)));
      // Aim at a random point of the grid so most rays cross it.
      const raw = { x: next() * size - origin.x, y: next() * size - origin.y, z: next() * size - origin.z };
      const scale = 0.1 + next() * 5;
      const dir = { x: raw.x * scale, y: raw.y * scale, z: raw.z * scale };
      const unit = Math.hypot(raw.x, raw.y, raw.z);
      const unitDir = { x: raw.x / unit, y: raw.y / unit, z: raw.z / unit };
      const maxDistance = 1 + next() * 20;

      let best: { axis: 'x' | 'y' | 'z'; t: number; x: number; y: number; z: number } | undefined;
      for (let z = 0; z < size; z++) {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            if (!isSolid(x, y, z))
              continue;
            const h = rayVsAabb3(origin, unitDir, voxelCellBox(x, y, z));
            if (h !== null && h.t <= maxDistance && (best === undefined || h.t < best.t))
              best = { ...h, x, y, z };
          }
        }
      }

      const hit = raycastVoxels(isSolid, origin, dir, maxDistance);
      if (best === undefined) {
        expect(hit).toBeNull();
        continue;
      }
      hits++;
      expect(hit).not.toBeNull();
      expect(hit!.cell).toEqual({ x: best.x, y: best.y, z: best.z });
      expect(Math.abs(hit!.distance - best.t)).toBeLessThanOrEqual(1e-9 * Math.max(1, best.t));
      const struck = { x: 0, y: 0, z: 0 };
      struck[best.axis] = unitDir[best.axis] > 0 ? -1 : 1;
      expect(hit!.normal).toEqual(struck);
      expect(hit!.previous).toEqual({ x: best.x + struck.x, y: best.y + struck.y, z: best.z + struck.z });
      expect(isSolid(hit!.previous.x, hit!.previous.y, hit!.previous.z)).toBe(false);
      expect(hit!.point.x).toBeCloseTo(origin.x + unitDir.x * best.t, 9);
      expect(hit!.point.y).toBeCloseTo(origin.y + unitDir.y * best.t, 9);
      expect(hit!.point.z).toBeCloseTo(origin.z + unitDir.z * best.t, 9);
    }
    // Hundreds of cases must actually hit, or the oracle compares nothing.
    expect(hits).toBeGreaterThan(300);
  });
});
