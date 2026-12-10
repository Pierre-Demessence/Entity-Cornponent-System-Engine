import type { Aabb3 } from '../collision-3d';
import type { Vec3 } from '../math';

import { describe, expect, it } from 'vitest';

import { aabb3VsAabb3, aabb3VsAabb3Swept } from '../collision-3d';
import { moveVoxelBox, sweepVoxelBox, voxelCellBox } from './sweep';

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

function box(x: number, y: number, z: number, hx: number, hy: number, hz: number): Aabb3 {
  return { center: { x, y, z }, half: { x: hx, y: hy, z: hz } };
}

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

/** Everything below y = 1 is solid. */
const floor = (_x: number, y: number): boolean => y < 1;
/** A floor plus a wall: every cell from x = 5 on is solid. */
const room = (x: number, y: number): boolean => y < 1 || x >= 5;

const GRID = 6;

interface World {
  cells: Aabb3[];
  isSolid: (x: number, y: number, z: number) => boolean;
}

/** Random solid cells inside `[0, 6)³`; everything outside is empty. */
function randomWorld(next: () => number): World {
  const solid = new Set<number>();
  const density = 0.03 + next() * 0.2;
  for (let i = 0; i < GRID ** 3; i++) {
    if (next() < density)
      solid.add(i);
  }
  const cells: Aabb3[] = [];
  for (const i of solid)
    cells.push(voxelCellBox(i % GRID, Math.floor(i / GRID) % GRID, Math.floor(i / (GRID * GRID))));
  return {
    cells,
    isSolid: (x, y, z) =>
      x >= 0 && y >= 0 && z >= 0 && x < GRID && y < GRID && z < GRID && solid.has(x + GRID * (y + GRID * z)),
  };
}

/** A box clear of every solid cell (touching allowed), at the given positions and sizes. */
function clearBox(world: World, make: () => Aabb3): Aabb3 {
  let b: Aabb3;
  do {
    b = make();
  } while (world.cells.some(cell => aabb3VsAabb3(b, cell)));
  return b;
}

/**
 * A box and a motion on a quarter-cell lattice: half extents 0.25 or 0.5, centres
 * on halves, integer motions. Faces are reached on several axes at the same
 * moment, which random floats never do.
 */
function dyadicCase(world: World, next: () => number): { b: Aabb3; motion: Vec3 } {
  const half = (): number => (next() < 0.5 ? 0.25 : 0.5);
  const centre = (): number => (Math.floor(next() * 19) - 3) / 2;
  const b = clearBox(world, () => box(centre(), centre(), centre(), half(), half(), half()));
  const step = (): number => Math.floor(next() * 13) - 6;
  return { b, motion: { x: step(), y: step(), z: step() } };
}

function randomCase(world: World, next: () => number): { b: Aabb3; motion: Vec3 } {
  const b = clearBox(world, () => box(
    next() * 10 - 2,
    next() * 10 - 2,
    next() * 10 - 2,
    0.1 + next() * 0.5,
    0.1 + next() * 0.8,
    0.1 + next() * 0.5,
  ));
  // Aim at a random point of the grid so most boxes cross it.
  const aim = 0.5 + next() * 1.5;
  return {
    b,
    motion: {
      x: (next() * GRID - b.center.x) * aim,
      y: (next() * GRID - b.center.y) * aim,
      z: (next() * GRID - b.center.z) * aim,
    },
  };
}

/**
 * Brute force: the earliest `aabb3VsAabb3Swept` entry over every solid cell, the
 * runner-up (to spot ties between cells) and the normal of the earliest. With a
 * `shrink`, the box is made thinner by it on every side first, which drops hits
 * that only graze an edge or corner of a cell (`aabb3VsAabb3Swept` counts those).
 */
function oracleSweep(world: World, b: Aabb3, motion: Vec3, shrink = 0): { normal: Vec3; second: number; t: number } {
  const small = box(
    b.center.x,
    b.center.y,
    b.center.z,
    b.half.x - shrink,
    b.half.y - shrink,
    b.half.z - shrink,
  );
  let best = { normal: ZERO, second: Infinity, t: Infinity };
  for (const cell of world.cells) {
    const swept = aabb3VsAabb3Swept(small, motion, cell);
    if (!swept.hit)
      continue;
    if (swept.tEntry < best.t)
      best = { normal: swept.normal, second: best.t, t: swept.tEntry };
    else if (swept.tEntry < best.second)
      best = { ...best, second: swept.tEntry };
  }
  return best;
}

/** Whether the box overlaps a solid cell by more than the tolerance on all three axes. */
function sinksInto(world: World, b: Aabb3, tolerance = 1e-6): boolean {
  const overlap = (a: 'x' | 'y' | 'z', cell: Aabb3): number =>
    Math.min(b.center[a] + b.half[a], cell.center[a] + 0.5) - Math.max(b.center[a] - b.half[a], cell.center[a] - 0.5);
  return world.cells.some(cell => overlap('x', cell) > tolerance && overlap('y', cell) > tolerance && overlap('z', cell) > tolerance);
}

function moved(b: Aabb3, motion: Vec3): Aabb3 {
  return box(b.center.x + motion.x, b.center.y + motion.y, b.center.z + motion.z, b.half.x, b.half.y, b.half.z);
}

describe('voxelCellBox', () => {
  it('is the unit cube of the cell', () => {
    expect(voxelCellBox(2, -1, 0)).toEqual({ center: { x: 2.5, y: -0.5, z: 0.5 }, half: { x: 0.5, y: 0.5, z: 0.5 } });
  });

  it('addresses the cell that contains a fractional coordinate', () => {
    expect(voxelCellBox(2.7, -0.2, 0.9).center).toEqual({ x: 2.5, y: -0.5, z: 0.5 });
  });
});

describe('sweepVoxelBox', () => {
  it('stops at the face of a solid cell and reports its normal', () => {
    const result = sweepVoxelBox(room, box(2, 3, 0, 0.3, 0.9, 0.3), { x: 4, y: 0, z: 0 });
    expect(result.hit).toBe(true);
    expect(result.t).toBeCloseTo(0.675, 12);
    expect(result.motion.x).toBeCloseTo(2.7, 12);
    expect(result.motion).toMatchObject({ y: 0, z: 0 });
    expect(result.normal).toEqual({ x: -1, y: 0, z: 0 });
  });

  it('reports the whole motion and t = 1 when nothing is in the way', () => {
    const result = sweepVoxelBox(room, box(2, 3, 0, 0.3, 0.9, 0.3), { x: 1, y: -0.5, z: 2 });
    expect(result).toEqual({ hit: false, motion: { x: 1, y: -0.5, z: 2 }, normal: ZERO, t: 1 });
  });

  it('stops exactly on a face, from either side', () => {
    const down = sweepVoxelBox(floor, box(0, 4, 0, 0.3, 0.9, 0.3), { x: 0, y: -10, z: 0 });
    expect(4 + down.motion.y - 0.9).toBeCloseTo(1, 12);
    expect(down.normal).toEqual({ x: 0, y: 1, z: 0 });
    const up = sweepVoxelBox((_x, y) => y >= 10, box(0, 5, 0, 0.3, 0.9, 0.3), { x: 0, y: 10, z: 0 });
    expect(up.hit).toBe(true);
    expect(5 + up.motion.y + 0.9).toBeCloseTo(10, 12);
    expect(up.normal).toEqual({ x: 0, y: -1, z: 0 });
  });

  it('blocks a box resting on a face, within or exactly at the tolerance, from moving into it', () => {
    for (const bottom of [1, 1 - 1e-12, 1 - 5e-7, 1 + 1e-12]) {
      const result = sweepVoxelBox(floor, box(0.5, bottom + 0.9, 0.5, 0.3, 0.9, 0.3), { x: 0, y: -0.2, z: 0 });
      expect(result.hit).toBe(true);
      expect(result.t).toBeLessThan(1e-9);
      expect(result.motion.y).toBeLessThanOrEqual(0);
      expect(result.motion.y).toBeGreaterThan(-1e-6);
      expect(result.normal).toEqual({ x: 0, y: 1, z: 0 });
    }
  });

  it('lets a box touching a face slide along it', () => {
    const onFloor = box(0.5, 1.9, 0.5, 0.3, 0.9, 0.3);
    expect(sweepVoxelBox(floor, onFloor, { x: 3, y: 0, z: -2 })).toMatchObject({ hit: false, t: 1 });
    const againstWall = box(4.7, 1.9, 0.5, 0.3, 0.9, 0.3);
    expect(sweepVoxelBox(room, againstWall, { x: 0, y: 0, z: 3 })).toMatchObject({ hit: false, t: 1 });
    const hair = box(4.7 + 5e-7, 1.9, 0.5, 0.3, 0.9, 0.3);
    expect(sweepVoxelBox(room, hair, { x: 0, y: 0, z: 3 })).toMatchObject({ hit: false, t: 1 });
    expect(sweepVoxelBox(room, hair, { x: 1, y: 0, z: 0 })).toMatchObject({ hit: true, t: 0 });
  });

  it('ignores a cell the box penetrates by more than the tolerance', () => {
    const single = (x: number, y: number, z: number): boolean => x === 5 && y === 3 && z === 0;
    // Half a cell deep inside (5, 3, 0): it can leave in any direction, but not enter the next cell.
    const inside = box(5.2, 3.5, 0.5, 0.3, 0.4, 0.3);
    expect(sweepVoxelBox(single, inside, { x: 0, y: 0, z: 2 })).toMatchObject({ hit: false, t: 1 });
    expect(sweepVoxelBox(single, inside, { x: -1, y: 0, z: 0 })).toMatchObject({ hit: false, t: 1 });
    expect(sweepVoxelBox(single, inside, { x: 0, y: 2, z: 0 })).toMatchObject({ hit: false, t: 1 });
    expect(sweepVoxelBox(single, inside, { x: 0, y: -2, z: 0 })).toMatchObject({ hit: false, t: 1 });
    // Sunk into the floor by a tenth, it moves up freely; it stops at the next cells it meets.
    const sunk = box(0.5, 1.9 - 0.1, 0.5, 0.3, 0.9, 0.3);
    expect(sweepVoxelBox(floor, sunk, { x: 0, y: 1, z: 0 })).toMatchObject({ hit: false, t: 1 });
    expect(sweepVoxelBox(floor, sunk, { x: 0, y: -2, z: 0 })).toMatchObject({ hit: true });
  });

  it('does not change its arguments', () => {
    const b = box(2, 3, 0, 0.3, 0.9, 0.3);
    const m = { x: 4, y: -5, z: 1 };
    sweepVoxelBox(room, b, m);
    expect(b).toEqual(box(2, 3, 0, 0.3, 0.9, 0.3));
    expect(m).toEqual({ x: 4, y: -5, z: 1 });
  });

  it('moves nothing for a non-finite motion or box', () => {
    const b = box(0, 4, 0, 0.3, 0.9, 0.3);
    for (const bad of [Number.NaN, Infinity, -Infinity]) {
      for (const m of [{ x: bad, y: 0, z: 0 }, { x: 0, y: bad, z: 0 }, { x: 0, y: 0, z: bad }]) {
        const result = sweepVoxelBox(floor, b, m);
        expect(result).toEqual({ hit: false, motion: ZERO, normal: ZERO, t: 0 });
      }
    }
    expect(sweepVoxelBox(floor, box(Number.NaN, 4, 0, 0.3, 0.9, 0.3), { x: 0, y: -1, z: 0 }).motion).toEqual(ZERO);
  });

  it('returns no hit for zero motion', () => {
    expect(sweepVoxelBox(floor, box(0, 1.9, 0, 0.3, 0.9, 0.3), ZERO)).toMatchObject({ hit: false, motion: ZERO, t: 1 });
  });

  it('only asks about the cells the box reaches', () => {
    const asked = new Set<string>();
    const probe = (x: number, y: number, z: number): boolean => {
      asked.add(`${x},${y},${z}`);
      return false;
    };
    sweepVoxelBox(probe, box(0.5, 10.5, 0.5, 0.3, 0.9, 0.3), { x: 50, y: 0, z: 0 });
    expect(asked.size).toBeLessThan(50 * 6 + 12);
    for (const key of asked) {
      const [x, y, z] = key.split(',').map(Number);
      expect(y! >= 9 && y! <= 11).toBe(true);
      expect(z === 0 || z === -1 || z === 1).toBe(true);
      expect(x! >= 0).toBe(true);
    }
  });

  it('stops a diagonal motion at the exact corner of a cell instead of slipping past it', () => {
    const corner = (x: number, _y: number, z: number): boolean => x === 5 && z === 5;
    const b = box(4.5, 0.5, 4.5, 0.3, 0.3, 0.3);
    const result = sweepVoxelBox(corner, b, { x: 1, y: 0, z: 1 });
    expect(result.hit).toBe(true);
    expect(result.t).toBeCloseTo(0.2, 12);
    // Both faces arrive together; either may be reported (0.3 is not exact).
    expect(result.normal.y).toBe(0);
    expect(Math.abs(result.normal.x) + Math.abs(result.normal.z)).toBe(1);
    // It ends touching the cell's corner edge, not inside it.
    const end = moved(b, result.motion);
    expect(end.center.x + 0.3).toBeCloseTo(5, 12);
    expect(end.center.z + 0.3).toBeCloseTo(5, 12);
    expect(sinksInto({ cells: [voxelCellBox(5, 0, 5)], isSolid: corner }, end)).toBe(false);
  });

  it('stops at the corner from the other side, moving toward negative', () => {
    const corner = (x: number, _y: number, z: number): boolean => x === 4 && z === 4;
    const b = box(5.5, 0.5, 5.5, 0.3, 0.3, 0.3);
    const result = sweepVoxelBox(corner, b, { x: -1, y: 0, z: -1 });
    expect(result.hit).toBe(true);
    expect(result.t).toBeCloseTo(0.2, 12);
    expect(result.normal.y).toBe(0);
    expect(Math.abs(result.normal.x) + Math.abs(result.normal.z)).toBe(1);
    const end = moved(b, result.motion);
    expect(end.center.x - 0.3).toBeCloseTo(5, 12);
    expect(end.center.z - 0.3).toBeCloseTo(5, 12);
    expect(sinksInto({ cells: [voxelCellBox(4, 0, 4)], isSolid: corner }, end)).toBe(false);
  });

  it('stops at the edge of a block when x and y arrive together, and when y and z do', () => {
    const block = (bx: number, by: number, bz: number) => (x: number, y: number, z: number): boolean =>
      x === bx && y === by && z === bz;
    // Falling diagonally onto the top edge of a block.
    // Half extents of 0.25 keep every face exact, so the tie goes to the earlier axis.
    const xy = sweepVoxelBox(block(5, 0, 0), box(4.5, 1.5, 0.5, 0.25, 0.25, 0.25), { x: 1, y: -1, z: 0 });
    expect(xy.hit).toBe(true);
    expect(xy.t).toBe(0.25);
    expect(xy.normal).toEqual({ x: -1, y: 0, z: 0 });
    const yz = sweepVoxelBox(block(0, 0, 5), box(0.5, 1.5, 4.5, 0.25, 0.25, 0.25), { x: 0, y: -1, z: 1 });
    expect(yz.hit).toBe(true);
    expect(yz.t).toBe(0.25);
    expect(yz.normal).toEqual({ x: 0, y: 1, z: 0 });
    // With 0.3 the faces are only equal to rounding: it still stops.
    const inexact = sweepVoxelBox(block(5, 0, 0), box(4.5, 1.5, 0.5, 0.3, 0.3, 0.3), { x: 1, y: -1, z: 0 });
    expect(inexact.hit).toBe(true);
    expect(inexact.t).toBeCloseTo(0.2, 12);
    // The same fall that drifts less than 0.2 sideways never reaches the block.
    expect(sweepVoxelBox(block(5, 0, 0), box(4.5, 1.5, 0.5, 0.3, 0.3, 0.3), { x: 0.1, y: -1, z: 0 }).hit).toBe(false);
  });

  it('lets a box graze past the edge of a cell without stopping', () => {
    const cell = (x: number, y: number, z: number): boolean => x === 5 && y === 0 && z === 5;
    // The box reaches the cell's vertical edge at x = z = 5 at t = 0.5 and leaves it at once.
    const b = box(4.25, 0.5, 5.25, 0.25, 0.25, 0.25);
    const motion = { x: 1, y: 0, z: -1 };
    expect(sweepVoxelBox(cell, b, motion).hit).toBe(false);
    // aabb3VsAabb3Swept counts the instant of contact as a hit; the sweep does not, since nothing is penetrated.
    expect(aabb3VsAabb3Swept(b, motion, voxelCellBox(5, 0, 5)).hit).toBe(true);
  });

  it('does not let a box that is merely close to a face on a barely-moving axis be stopped by it', () => {
    const wall = (_x: number, _y: number, z: number): boolean => z >= 5;
    const b = box(0.5, 0.5, 4.7 - 5e-7, 0.3, 0.3, 0.3);
    // Within the tolerance of the wall, but it never reaches it: both moves pass.
    expect(sweepVoxelBox(wall, b, { x: 3, y: 0, z: 0 }).hit).toBe(false);
    expect(sweepVoxelBox(wall, b, { x: 3, y: 0, z: 1e-7 }).hit).toBe(false);
  });

  it('stops at a cell corner when the two faces arrive a hair apart, in either order and direction', () => {
    const corner = (x: number, _y: number, z: number): boolean => x === 5 && z === 5;
    const cornerBelow = (x: number, _y: number, z: number): boolean => x === 4 && z === 4;
    for (const dz of [-1e-9, -5e-8, 5e-8, 1e-7, 9e-7, 1e-6, 5e-6]) {
      const a = sweepVoxelBox(corner, box(4.5, 0.5, 4.5 + dz, 0.3, 0.3, 0.3), { x: 1, y: 0, z: 1 });
      expect(a.hit, `+ dz ${dz}`).toBe(true);
      expect(a.t).toBeLessThan(0.21);
      const swapped = sweepVoxelBox(corner, box(4.5 + dz, 0.5, 4.5, 0.3, 0.3, 0.3), { x: 1, y: 0, z: 1 });
      expect(swapped.hit, `swapped dz ${dz}`).toBe(true);
      const down = sweepVoxelBox(cornerBelow, box(5.5, 0.5, 5.5 - dz, 0.3, 0.3, 0.3), { x: -1, y: 0, z: -1 });
      expect(down.hit, `- dz ${dz}`).toBe(true);
      expect(down.t).toBeLessThan(0.21);
    }
  });

  it('stops at a cell corner met by a long diagonal move whose faces arrive a hair apart', () => {
    const corner = (x: number, _y: number, z: number): boolean => x === 5000 && z === 5000;
    const hit = sweepVoxelBox(corner, box(4999.7, 0.5, 4999.7 - 5e-6, 0.3, 0.3, 0.3), { x: 1e4, y: 0, z: 1e4 });
    expect(hit.hit).toBe(true);
    expect(hit.motion.x).toBeLessThan(1e-3);
  });

  it('keeps walking along a floor into a wall that was just removed, with gravity pulling down', () => {
    // The box's leading face sits exactly on the cell boundary x = 20 and its feet on the floor
    // at y = 31, so the x and y faces both touch at t = 0: the floor stops y, and x walks on.
    const floorSlab = (x: number, y: number, z: number): boolean => y === 30 && x >= 8 && x < 24 && z >= 8 && z < 24;
    const b = box(19.7, 31.9, 16, 0.3, 0.9, 0.3);
    const move = moveVoxelBox(floorSlab, b, { x: 0.0833, y: -0.00833, z: 0 });
    expect(move.resting).toEqual({ x: 0, y: -1, z: 0 });
    expect(move.motion.x).toBeCloseTo(0.0833, 12);
    expect(move.motion.y).toBe(0);
    // Mirrored: walking toward negative x along the same floor.
    const back = moveVoxelBox(floorSlab, box(12.3, 31.9, 16, 0.3, 0.9, 0.3), { x: -0.0833, y: -0.00833, z: 0 });
    expect(back.resting).toEqual({ x: 0, y: -1, z: 0 });
    expect(back.motion.x).toBeCloseTo(-0.0833, 12);
  });

  it('stops at the brute-force swept-box fraction and normal on 500 seeded cases', () => {
    const next = rng(777);
    let hits = 0;
    for (let n = 0; n < 500; n++) {
      const world = randomWorld(next);
      const { b, motion } = randomCase(world, next);
      const expected = oracleSweep(world, b, motion);

      const result = sweepVoxelBox(world.isSolid, b, motion);
      if (expected.t === Infinity) {
        expect(result.hit).toBe(false);
        expect(result.t).toBe(1);
        continue;
      }
      hits++;
      expect(result.hit).toBe(true);
      expect(Math.abs(result.t - expected.t)).toBeLessThanOrEqual(1e-6);
      expect(result.motion.x).toBeCloseTo(motion.x * expected.t, 5);
      expect(result.motion.y).toBeCloseTo(motion.y * expected.t, 5);
      expect(result.motion.z).toBeCloseTo(motion.z * expected.t, 5);
      // The reported face is a real one: the normal opposes the motion on exactly one axis.
      const axes = [result.normal.x, result.normal.y, result.normal.z];
      expect(axes.filter(v => v !== 0)).toHaveLength(1);
      expect(Math.sign(result.normal.x * motion.x + result.normal.y * motion.y + result.normal.z * motion.z)).toBe(-1);
      if (expected.second - expected.t > 1e-9)
        expect(result.normal).toEqual(expected.normal);
    }
    expect(hits).toBeGreaterThan(250);
  });

  it('agrees with the brute force on 3000 seeded quarter-cell cases, where faces arrive together', () => {
    // The oracle counts a box that only grazes an edge or corner as a hit; the
    // sweep does not (nothing is ever penetrated), so the oracle gets a box that
    // is thinner by 1e-7, which keeps every real hit and drops the grazes.
    const next = rng(31337);
    let hits = 0;
    let grazes = 0;
    let endContacts = 0;
    for (let n = 0; n < 3000; n++) {
      const world = randomWorld(next);
      const { b, motion } = dyadicCase(world, next);
      const expected = oracleSweep(world, b, motion, 1e-7);
      if (oracleSweep(world, b, motion).t < expected.t)
        grazes++;

      const result = sweepVoxelBox(world.isSolid, b, motion);
      if (expected.t === Infinity) {
        if (result.hit) {
          // Only a face met exactly at the end of the motion: the thinner oracle box stops 1e-7 short of it.
          expect(result.t).toBeGreaterThan(1 - 1e-6);
          // Seen by the oracle once the motion is stretched by 0.1%: the first real contact is at the end.
          const stretched = oracleSweep(world, b, { x: motion.x * 1.001, y: motion.y * 1.001, z: motion.z * 1.001 }, 1e-7);
          expect(Math.abs(stretched.t * 1.001 - 1)).toBeLessThan(1e-5);
          endContacts++;
        }
        continue;
      }
      hits++;
      expect(result.hit).toBe(true);
      expect(Math.abs(result.t - expected.t)).toBeLessThanOrEqual(1e-6);
      expect(sinksInto(world, moved(b, result.motion))).toBe(false);
    }
    expect(hits).toBeGreaterThan(500);
    // The cases do contain the exact ties and grazes that random floats never reach.
    expect(grazes).toBeGreaterThan(0);
    expect(endContacts).toBeGreaterThan(0);
  });

  it('checks a huge motion only up to a bounded number of cell boundaries, and returns', () => {
    const b = box(0.5, 0.5, 0.5, 0.3, 0.3, 0.3);
    const near = sweepVoxelBox(x => x >= 100, b, { x: 1e300, y: 0, z: 0 });
    expect(near.hit).toBe(true);
    expect(0.5 + near.motion.x + 0.3).toBeCloseTo(100, 6);
    // A wall further than the cap of 4,096 boundaries is not seen: the motion is free.
    const far = sweepVoxelBox(x => x >= 10000, b, { x: 1e300, y: 0, z: 0 });
    expect(far).toMatchObject({ hit: false, motion: { x: 1e300, y: 0, z: 0 }, t: 1 });
    const move = moveVoxelBox(x => x >= 10000, b, { x: 1e300, y: -1e300, z: 1e300 });
    for (const v of [move.motion.x, move.motion.y, move.motion.z])
      expect(Number.isFinite(v)).toBe(true);
    // A position so large that one more cell no longer changes it.
    const lost = sweepVoxelBox(() => false, box(1e300, 0.5, 0.5, 0.3, 0.3, 0.3), { x: 1, y: 1e300, z: 0 });
    expect(lost.hit).toBe(false);
  });
});

describe('moveVoxelBox', () => {
  it('moves a free box by the whole motion', () => {
    const result = moveVoxelBox(room, box(2, 3, 0, 0.3, 0.9, 0.3), { x: 1, y: -0.5, z: 2 });
    expect(result).toEqual({ motion: { x: 1, y: -0.5, z: 2 }, resting: ZERO });
  });

  it('lands on a floor: stops exactly on it and reports resting.y = -1', () => {
    const result = moveVoxelBox(floor, box(0, 4, 0, 0.3, 0.9, 0.3), { x: 0, y: -10, z: 0 });
    expect(4 + result.motion.y - 0.9).toBeCloseTo(1, 12);
    expect(result.resting).toEqual({ x: 0, y: -1, z: 0 });
  });

  it('reports the sign of the blocked motion on each axis', () => {
    const walls = (x: number, _y: number, z: number): boolean => x < 0 || x >= 5 || z < 0 || z >= 5;
    const east = moveVoxelBox(walls, box(4.5, 2, 2.5, 0.3, 0.9, 0.3), { x: 2, y: 0, z: 0 });
    expect(east.resting).toEqual({ x: 1, y: 0, z: 0 });
    const west = moveVoxelBox(walls, box(0.5, 2, 2.5, 0.3, 0.9, 0.3), { x: -2, y: 0, z: 0 });
    expect(west.resting).toEqual({ x: -1, y: 0, z: 0 });
    const north = moveVoxelBox(walls, box(2.5, 2, 4.5, 0.3, 0.9, 0.3), { x: 0, y: 0, z: 2 });
    expect(north.resting).toEqual({ x: 0, y: 0, z: 1 });
    const ceiling = moveVoxelBox((_x, y) => y >= 4, box(2.5, 2, 2.5, 0.3, 0.9, 0.3), { x: 0, y: 5, z: 0 });
    expect(ceiling.resting).toEqual({ x: 0, y: 1, z: 0 });
    expect(2 + ceiling.motion.y + 0.9).toBeCloseTo(4, 12);
  });

  it('slides along a wall: the blocked axis is zeroed and the rest carries on', () => {
    const result = moveVoxelBox(room, box(4.5, 3, 0, 0.3, 0.9, 0.3), { x: 2, y: 0, z: 3 });
    expect(4.5 + result.motion.x + 0.3).toBeCloseTo(5, 12);
    expect(result.motion.z).toBe(3);
    expect(result.resting).toEqual({ x: 1, y: 0, z: 0 });
  });

  it('resolves axes in the order of contact and keeps the unspent motion', () => {
    // The floor at y = 1 is reached after a quarter of the motion; the wall at x = 5 is never reached.
    const result = moveVoxelBox(room, box(3.2, 2.9, 0.5, 0.3, 0.9, 0.3), { x: 1, y: -4, z: 0 });
    expect(result.resting).toEqual({ x: 0, y: -1, z: 0 });
    expect(2.9 + result.motion.y - 0.9).toBeCloseTo(1, 12);
    expect(result.motion.x).toBeCloseTo(1, 12);
    // Floor first, then the wall with the motion that is left.
    const corner = moveVoxelBox(room, box(4.1, 1.95, 0.5, 0.3, 0.9, 0.3), { x: 3, y: -3, z: 0 });
    expect(corner.resting).toEqual({ x: 1, y: -1, z: 0 });
    expect(4.1 + corner.motion.x + 0.3).toBeCloseTo(5, 12);
    expect(1.95 + corner.motion.y - 0.9).toBeCloseTo(1, 12);
    // The wall first: the fall continues along it down to the floor.
    const slide = moveVoxelBox(room, box(4.5, 4, 0.5, 0.3, 0.9, 0.3), { x: 1, y: -4, z: 0 });
    expect(slide.resting).toEqual({ x: 1, y: -1, z: 0 });
    expect(4 + slide.motion.y - 0.9).toBeCloseTo(1, 12);
  });

  it('does not change its arguments', () => {
    const b = box(2, 3, 0, 0.3, 0.9, 0.3);
    moveVoxelBox(room, b, { x: 4, y: -5, z: 1 });
    expect(b).toEqual(box(2, 3, 0, 0.3, 0.9, 0.3));
  });

  it('moves nothing for a non-finite motion', () => {
    const b = box(0, 4, 0, 0.3, 0.9, 0.3);
    for (const bad of [Number.NaN, Infinity, -Infinity]) {
      expect(moveVoxelBox(floor, b, { x: 1, y: bad, z: 0 })).toEqual({ motion: ZERO, resting: ZERO });
      expect(moveVoxelBox(floor, b, { x: bad, y: 0, z: bad })).toEqual({ motion: ZERO, resting: ZERO });
    }
  });

  it('stops a diagonal move at a cell corner and slides on along its face', () => {
    const corner = (x: number, _y: number, z: number): boolean => x === 5 && z === 5;
    const b = box(4.5, 0.5, 4.5, 0.3, 0.3, 0.3);
    const result = moveVoxelBox(corner, b, { x: 1, y: 0, z: 1 });
    // The first face met blocks its axis; the rest of the move carries on past the corner.
    expect(Math.abs(result.resting.x) + Math.abs(result.resting.z)).toBe(1);
    expect(result.resting.y).toBe(0);
    expect(sinksInto({ cells: [voxelCellBox(5, 0, 5)], isSolid: corner }, moved(b, result.motion))).toBe(false);
    const free = result.resting.x === 0 ? result.motion.x : result.motion.z;
    const blocked = result.resting.x === 0 ? result.motion.z : result.motion.x;
    expect(blocked).toBeCloseTo(0.2, 12);
    expect(free).toBeCloseTo(1, 12);
    const back = moveVoxelBox(
      (x, _y, z) => x === 4 && z === 4,
      box(5.5, 0.5, 5.5, 0.3, 0.3, 0.3),
      { x: -1, y: 0, z: -1 },
    );
    expect(Math.abs(back.resting.x) + Math.abs(back.resting.z)).toBe(1);
    expect(back.resting.x + back.resting.z).toBe(-1);
  });

  it('slides down the face of a block it meets at its edge on a diagonal fall', () => {
    const block = (x: number, y: number, z: number): boolean => x === 5 && y === 0 && z === 0;
    const b = box(4.5, 1.5, 0.5, 0.25, 0.25, 0.25);
    const result = moveVoxelBox(block, b, { x: 1, y: -1, z: 0 });
    expect(result.resting).toEqual({ x: 1, y: 0, z: 0 });
    // Blocked sideways by the block's face; it then falls on beside it.
    expect(result.motion.x).toBeCloseTo(0.25, 12);
    expect(result.motion.y).toBeCloseTo(-1, 12);
    expect(sinksInto({ cells: [voxelCellBox(5, 0, 0)], isSolid: block }, moved(b, result.motion))).toBe(false);
  });

  it('keeps a seeded random and a quarter-cell walk out of the solid cells it starts clear of', () => {
    for (const [seed, make] of [[99, randomCase], [2024, dyadicCase]] as const) {
      const next = rng(seed);
      let blocked = 0;
      for (let n = 0; n < 1500; n++) {
        const world = randomWorld(next);
        const { b, motion } = make(world, next);
        const result = moveVoxelBox(world.isSolid, b, motion);
        const end = moved(b, result.motion);
        expect(sinksInto(world, end)).toBe(false);
        for (const a of ['x', 'y', 'z'] as const) {
          expect([-1, 0, 1]).toContain(result.resting[a]);
          // Never further than asked, never backwards, and only blocked where it was moving.
          expect(Math.abs(result.motion[a])).toBeLessThanOrEqual(Math.abs(motion[a]) + 1e-12);
          expect(result.motion[a] * motion[a]).toBeGreaterThanOrEqual(0);
          if (result.resting[a] !== 0) {
            expect(Math.sign(motion[a])).toBe(result.resting[a]);
            blocked++;
          }
        }
        if (!sweepVoxelBox(world.isSolid, b, motion).hit)
          expect(result).toEqual({ motion: { x: motion.x + 0, y: motion.y + 0, z: motion.z + 0 }, resting: ZERO });
      }
      expect(blocked).toBeGreaterThan(300);
    }
  });

  it('returns for a huge motion, checking only a bounded number of cell boundaries', () => {
    const b = box(0.5, 0.5, 0.5, 0.3, 0.3, 0.3);
    const move = moveVoxelBox(x => x >= 10000, b, { x: 1e300, y: -1e300, z: 1e300 });
    for (const v of [move.motion.x, move.motion.y, move.motion.z])
      expect(Number.isFinite(v)).toBe(true);
    const wall = moveVoxelBox(x => x >= 100, b, { x: 1e300, y: 0, z: 0 });
    expect(wall.resting).toEqual({ x: 1, y: 0, z: 0 });
    expect(0.5 + wall.motion.x + 0.3).toBeCloseTo(100, 6);
  });

  describe('character physics', () => {
    const dt = 1 / 60;
    const half = { x: 0.3, y: 0.9, z: 0.3 };

    it('1000 gravity steps onto a floor never penetrate and rest every step once landed', () => {
      let b = box(0.5, 6, 0.5, half.x, half.y, half.z);
      let vy = 0;
      let landed = -1;
      for (let step = 0; step < 1000; step++) {
        vy -= 30 * dt;
        const result = moveVoxelBox(floor, b, { x: 0, y: vy * dt, z: 0 });
        b = box(b.center.x, b.center.y + result.motion.y, b.center.z, half.x, half.y, half.z);
        if (result.resting.y === -1) {
          vy = 0;
          if (landed < 0)
            landed = step;
        }
        else {
          expect(landed).toBe(-1);
        }
        expect(b.center.y - half.y).toBeGreaterThanOrEqual(1 - 1e-6);
      }
      expect(landed).toBeGreaterThan(0);
      expect(b.center.y - half.y).toBeCloseTo(1, 9);
    });

    it('walks, jumps and slides along a wall for hundreds of steps without leaving the room', () => {
      const next = rng(4242);
      let b = box(1, 3, 1, half.x, half.y, half.z);
      let vx = 0;
      let vy = 0;
      let vz = 0;
      let airborne = 0;
      let landings = 0;
      for (let step = 0; step < 900; step++) {
        const grounded = step > 0 && vy === 0;
        // Walk toward the wall and along it, changing course now and then.
        if (step % 150 === 0) {
          vx = 3 + next() * 2;
          vz = (next() - 0.5) * 6;
        }
        if (grounded && step % 40 === 0)
          vy = 9.5;
        vy -= 30 * dt;
        const result = moveVoxelBox(room, b, { x: vx * dt, y: vy * dt, z: vz * dt });
        b = box(
          b.center.x + result.motion.x,
          b.center.y + result.motion.y,
          b.center.z + result.motion.z,
          half.x,
          half.y,
          half.z,
        );
        if (result.resting.x !== 0)
          vx = 0;
        if (result.resting.y !== 0) {
          if (result.resting.y === -1 && airborne > 0)
            landings++;
          vy = 0;
          airborne = 0;
        }
        else {
          airborne++;
        }
        expect(b.center.x + half.x).toBeLessThanOrEqual(5 + 1e-6);
        expect(b.center.y - half.y).toBeGreaterThanOrEqual(1 - 1e-6);
        expect(Number.isFinite(b.center.z)).toBe(true);
      }
      expect(landings).toBeGreaterThan(5);
      // It ended pressed against the wall.
      expect(b.center.x + half.x).toBeCloseTo(5, 6);
    });
  });
});
