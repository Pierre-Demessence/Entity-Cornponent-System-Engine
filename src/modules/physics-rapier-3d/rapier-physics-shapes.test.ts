import type { Quat, Vec3 } from '../math';
import type { ColliderShape3D } from './index';
import type { Setup } from './physics-test-utils';
import type { RapierPhysics3DOptions } from './rapier-physics';

import * as RAPIER from '@dimforge/rapier3d-compat';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { quatFromAxisAngle } from '../math';
import { Collider3DDef } from './index';
import { setup as baseSetup, DT, run, spawn } from './physics-test-utils';

beforeAll(async () => {
  await RAPIER.init();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(options?: RapierPhysics3DOptions): Setup<typeof RAPIER> {
  return baseSetup(RAPIER, options);
}

const DOWN: Vec3 = { x: 0, y: -1, z: 0 };
const UP: Vec3 = { x: 0, y: 1, z: 0 };
const TOWARD_ORIGIN_X: Vec3 = { x: -1, y: 0, z: 0 };
const TOWARD_ORIGIN_Z: Vec3 = { x: 0, y: 0, z: -1 };

/**
 * Where a ray from `from` along `direction` first meets a collider of the
 * world, by Rapier's own cast on the raw world; `null` for a miss.
 */
function hit(s: Setup<typeof RAPIER>, from: Vec3, direction: Vec3): Vec3 | null {
  const found = s.physics.world.castRay(new RAPIER.Ray(from, direction), 100, true);
  if (!found)
    return null;
  return { x: from.x + direction.x * found.timeOfImpact, y: from.y + direction.y * found.timeOfImpact, z: from.z + direction.z * found.timeOfImpact };
}

/** Two triangles forming a 4 × 4 square at y = 0.5. */
const quad = { indices: [0, 1, 2, 0, 2, 3], vertices: [-2, 0.5, -2, 2, 0.5, -2, 2, 0.5, 2, -2, 0.5, 2] };

/** A fixed body with one collider of `shape`, built and queryable. */
function place(shape: ColliderShape3D, extra: { rotation?: Quat; x?: number; y?: number; z?: number } = {}): { id: ReturnType<typeof spawn>; s: Setup<typeof RAPIER> } {
  const s = setup();
  const id = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape }, ...extra });
  s.physics.step(s.ecs, DT);
  return { id, s };
}

describe('rapierPhysics3D: shapes (AC4)', () => {
  const triangle = { a: { x: -1, y: 0.5, z: -1 }, b: { x: 1, y: 0.5, z: -1 }, c: { x: 0, y: 0.5, z: 1 } };
  const cubeCorners = [-1, -0.5, -1, 1, -0.5, -1, 1, -0.5, 1, -1, -0.5, 1, -1, 0.5, -1, 1, 0.5, -1, 1, 0.5, 1, -1, 0.5, 1];
  const shapes: ColliderShape3D[] = [
    { kind: 'sphere', radius: 1 },
    { d: 4, h: 3, kind: 'box', w: 2 },
    { borderRadius: 0.25, d: 4, h: 3, kind: 'box', w: 2 },
    { height: 2, kind: 'capsule', radius: 0.5 },
    { height: 3, kind: 'cylinder', radius: 1 },
    { borderRadius: 0.25, height: 3, kind: 'cylinder', radius: 1 },
    { height: 3, kind: 'cone', radius: 1 },
    { borderRadius: 0.25, height: 3, kind: 'cone', radius: 1 },
    { a: { x: 0, y: 0, z: 0 }, b: { x: 3, y: 1, z: 0 }, kind: 'segment' },
    { ...triangle, kind: 'triangle' },
    { ...triangle, borderRadius: 0.2, kind: 'triangle' },
    { kind: 'convex-hull', points: cubeCorners },
    { borderRadius: 0.1, kind: 'convex-hull', points: cubeCorners },
    { kind: 'trimesh', ...quad },
    { kind: 'polyline', points: [0, 0, 0, 2, 0, 0, 4, 1, 0] },
    { cols: 2, depth: 4, height: 2, heights: [0, 1, 0.5, 1], kind: 'heightfield', rows: 2, width: 6 },
    {
      kind: 'compound',
      parts: [
        { shape: { kind: 'sphere', radius: 0.5 }, x: -1, y: 0, z: 0 },
        { rotation: { w: 0.9, x: 0, y: 0.1, z: 0 }, shape: { d: 1, h: 1, kind: 'box', w: 2 }, x: 1, y: 0, z: 0 },
      ],
    },
  ];

  it.each(shapes.map(shape => [shape.kind, shape] as const))('builds a %s collider', (_kind, shape) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { id, s } = place(shape);
    expect(s.physics.collider(id)).toBeDefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('builds a sphere with its radius as the top', () => {
    const { s } = place({ kind: 'sphere', radius: 1.5 });
    expect(hit(s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(1.5, 4);
  });

  it('builds a box of w x h x d, centred, whichever way the ray comes', () => {
    const { s } = place({ d: 6, h: 3, kind: 'box', w: 4 });
    expect(hit(s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(1.5, 4);
    expect(hit(s, { x: 0, y: -10, z: 0 }, UP)!.y).toBeCloseTo(-1.5, 4);
    expect(hit(s, { x: 10, y: 0, z: 0 }, TOWARD_ORIGIN_X)!.x).toBeCloseTo(2, 4);
    expect(hit(s, { x: 0, y: 0, z: 10 }, TOWARD_ORIGIN_Z)!.z).toBeCloseTo(3, 4);
  });

  it('keeps a rounded box inside its stated width, height and depth', () => {
    const { id, s } = place({ borderRadius: 0.25, d: 6, h: 3, kind: 'box', w: 4 });
    const collider = s.physics.collider(id)!;
    expect(collider.halfExtents()!.x + collider.roundRadius()).toBeCloseTo(2, 5);
    expect(collider.halfExtents()!.y + collider.roundRadius()).toBeCloseTo(1.5, 5);
    expect(collider.halfExtents()!.z + collider.roundRadius()).toBeCloseTo(3, 5);
    expect(hit(s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(1.5, 4);
    expect(hit(s, { x: 10, y: 0, z: 0 }, TOWARD_ORIGIN_X)!.x).toBeCloseTo(2, 4);
    expect(hit(s, { x: 0, y: 0, z: 10 }, TOWARD_ORIGIN_Z)!.z).toBeCloseTo(3, 4);
  });

  it('stands a capsule along y, its height between the cap centres', () => {
    const { s } = place({ height: 2, kind: 'capsule', radius: 0.5 });
    expect(hit(s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(1.5, 4);
    expect(hit(s, { x: 10, y: 0, z: 0 }, TOWARD_ORIGIN_X)!.x).toBeCloseTo(0.5, 4);
    expect(hit(s, { x: 0, y: 0, z: 10 }, TOWARD_ORIGIN_Z)!.z).toBeCloseTo(0.5, 4);
  });

  it('stands a cylinder along y, its height the full height', () => {
    const { s } = place({ height: 3, kind: 'cylinder', radius: 1 });
    expect(hit(s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(1.5, 4);
    expect(hit(s, { x: 0, y: -10, z: 0 }, UP)!.y).toBeCloseTo(-1.5, 4);
    expect(hit(s, { x: 10, y: 0, z: 0 }, TOWARD_ORIGIN_X)!.x).toBeCloseTo(1, 4);
  });

  it('keeps a rounded cylinder inside its stated height and radius', () => {
    const { s } = place({ borderRadius: 0.25, height: 3, kind: 'cylinder', radius: 1 });
    expect(hit(s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(1.5, 4);
    expect(hit(s, { x: 0, y: -10, z: 0 }, UP)!.y).toBeCloseTo(-1.5, 4);
    expect(hit(s, { x: 10, y: 0, z: 0 }, TOWARD_ORIGIN_X)!.x).toBeCloseTo(1, 4);
  });

  it('stands a cone along y, apex up, its height the full height', () => {
    const { s } = place({ height: 3, kind: 'cone', radius: 1 });
    expect(hit(s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(1.5, 4);
    expect(hit(s, { x: 0, y: -10, z: 0 }, UP)!.y).toBeCloseTo(-1.5, 4);
    // The rim of the base, at the stated radius.
    expect(hit(s, { x: 10, y: -1.49, z: 0 }, TOWARD_ORIGIN_X)!.x).toBeCloseTo(1, 1);
  });

  it('keeps a rounded cone inside its stated height and radius', () => {
    const { s } = place({ borderRadius: 0.25, height: 3, kind: 'cone', radius: 1 });
    expect(hit(s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(1.5, 4);
    expect(hit(s, { x: 0, y: -10, z: 0 }, UP)!.y).toBeCloseTo(-1.5, 4);
    // Level with the centre of the rounded rim, where the radius is the stated one.
    expect(hit(s, { x: 10, y: -1.25, z: 0 }, TOWARD_ORIGIN_X)!.x).toBeCloseTo(1, 4);
  });

  it('builds a triangle at its stated corners, and grows a rounded one by its border', () => {
    const flat = place({ ...triangle, kind: 'triangle' });
    expect(hit(flat.s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(0.5, 4);
    const rounded = place({ ...triangle, borderRadius: 0.2, kind: 'triangle' });
    expect(hit(rounded.s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(0.7, 4);
  });

  it('builds a convex hull at its points, and grows a rounded one by its border', () => {
    const flat = place({ kind: 'convex-hull', points: cubeCorners });
    expect(hit(flat.s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(0.5, 4);
    expect(hit(flat.s, { x: 10, y: 0, z: 0 }, TOWARD_ORIGIN_X)!.x).toBeCloseTo(1, 4);
    const rounded = place({ borderRadius: 0.1, kind: 'convex-hull', points: cubeCorners });
    expect(hit(rounded.s, { x: 0, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(0.6, 4);
  });

  it('builds a trimesh at its vertices', () => {
    const { s } = place({ kind: 'trimesh', ...quad });
    expect(hit(s, { x: 0.5, y: 10, z: -0.5 }, DOWN)!.y).toBeCloseTo(0.5, 4);
    expect(hit(s, { x: 1.9, y: 10, z: 1.9 }, DOWN)!.y).toBeCloseTo(0.5, 4);
    expect(hit(s, { x: 2.5, y: 10, z: 0 }, DOWN)).toBeNull();
  });

  it('builds a polyline and a segment through their points', () => {
    const line = place({ kind: 'polyline', points: [0, 0, 0, 2, 0, 0, 4, 1, 0] });
    const shape = line.s.physics.collider(line.id)!.shape as unknown as RAPIER.Polyline;
    expect(Array.from(shape.vertices)).toEqual([0, 0, 0, 2, 0, 0, 4, 1, 0]);
    const segment = place({ a: { x: 0, y: 0, z: 1 }, b: { x: 3, y: 1, z: 2 }, kind: 'segment' });
    const cut = segment.s.physics.collider(segment.id)!.shape as unknown as RAPIER.Segment;
    expect(cut.a).toEqual({ x: 0, y: 0, z: 1 });
    expect(cut.b).toEqual({ x: 3, y: 1, z: 2 });
  });

  describe('heightfield', () => {
    // Three rows (along z) of four columns (along x), every sample a different height.
    const heights = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 0.25];
    const shape: ColliderShape3D = { cols: 4, depth: 4, height: 2, heights, kind: 'heightfield', rows: 3, width: 6 };

    it('reads heights row-major with rows along z, spread over width x depth and scaled by height', () => {
      const { s } = place(shape);
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 4; col++) {
          const x = -3 + col * 2;
          const z = -2 + row * 2;
          // Samples on the border are shared with the edge, so nudge inwards a hair.
          const at = hit(s, { x: x * 0.999, y: 10, z: z * 0.999 }, DOWN);
          expect(at!.y, `row ${row} col ${col}`).toBeCloseTo(heights[row * 4 + col]! * 2, 2);
        }
      }
    });

    it('moves with the entity and its rotation', () => {
      const { s } = place(shape, { rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, Math.PI / 2), x: 10, y: 5 });
      // A quarter turn about y sends local (x, z) to (z, -x): the sample at column 3 of row 0, local (3, -2), lands at (-2, -3) from the entity.
      const at = hit(s, { x: 10 - 2 * 0.999, y: 20, z: -3 * 0.999 }, DOWN);
      expect(at!.y).toBeCloseTo(5 + heights[3]! * 2, 2);
    });
  });

  it('places a compound\'s parts at their offsets and turns them by their rotations', () => {
    const { s } = place({
      kind: 'compound',
      parts: [
        { shape: { kind: 'sphere', radius: 0.5 }, x: -3, y: 0, z: 0 },
        { rotation: quatFromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2), shape: { d: 1, h: 1, kind: 'box', w: 4 }, x: 3, y: 0, z: 0 },
      ],
    });
    expect(hit(s, { x: -3, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(0.5, 4);
    // The 4-wide box lies on its end: its 4 units now run along y.
    expect(hit(s, { x: 3, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(2, 4);
  });

  it('turns a collider offset on a body by the offset rotation', () => {
    const s = setup();
    spawn(s.ecs, {
      body: { type: 'fixed' },
      collider: { offset: { rotation: quatFromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2), x: 4, y: 0, z: 0 }, shape: { d: 1, h: 1, kind: 'box', w: 6 } },
    });
    s.physics.step(s.ecs, DT);
    expect(hit(s, { x: 4, y: 10, z: 0 }, DOWN)!.y).toBeCloseTo(3, 4);
  });

  it('applies material, mass, sensor and group settings', () => {
    const s = setup();
    const id = spawn(s.ecs, {
      body: { type: 'dynamic' },
      collider: {
        friction: 0.3,
        groups: { filter: 0b110, memberships: 0b001 },
        mass: 5,
        restitution: 0.7,
        sensor: true,
        shape: { kind: 'sphere', radius: 1 },
        solverGroups: { filter: 1, memberships: 2 },
      },
    });
    s.physics.step(s.ecs, DT);
    const collider = s.physics.collider(id)!;
    expect(collider.friction()).toBeCloseTo(0.3, 5);
    expect(collider.restitution()).toBeCloseTo(0.7, 5);
    expect(collider.mass()).toBeCloseTo(5, 4);
    expect(collider.isSensor()).toBe(true);
    expect(collider.collisionGroups()).toBe(0b001_0000_0000_0000_0110);
    expect(collider.solverGroups()).toBe(0b010_0000_0000_0000_0001);
  });

  it('skips a shape Rapier refuses with one warning, never throwing mid-step', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' } });
    // Stored with `set`, which does not validate: four coincident points are no hull.
    s.ecs.getStore(Collider3DDef).set(id, { shape: { kind: 'convex-hull', points: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] } });
    expect(() => run(s, 5)).not.toThrow();
    expect(s.physics.collider(id)).toBeUndefined();
    expect(s.physics.body(id)).toBeDefined();
    expect(warn).toHaveBeenCalledTimes(1);
    s.ecs.getStore(Collider3DDef).set(id, { shape: { kind: 'sphere', radius: 1 } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)).toBeDefined();
  });

  it('smooths the seams of a trimesh and a heightfield with FIX_INTERNAL_EDGES', () => {
    const trimesh = vi.spyOn(RAPIER.ColliderDesc, 'trimesh');
    const heightfield = vi.spyOn(RAPIER.ColliderDesc, 'heightfield');
    const s = setup();
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { kind: 'trimesh', ...quad } } });
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { cols: 2, depth: 1, height: 1, heights: [0, 0, 0, 0], kind: 'heightfield', rows: 2, width: 1 } } });
    s.physics.step(s.ecs, DT);
    expect(trimesh.mock.calls[0]![2]).toBe(RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES);
    expect(heightfield.mock.calls[0]![4]).toBe(RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES);
  });
});

describe('rapierPhysics3D: big shapes (AC5)', () => {
  const cube = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1];
  const mesh = { indices: [0, 1, 2, 0, 2, 3], vertices: [-2, 0, -2, 2, 0, -2, 2, 0, 2, -2, 0, 2] };

  /** A shape of every big kind, and the key of the array that an edit of the geometry replaces. */
  const cases: Array<[string, () => ColliderShape3D, 'heights' | 'indices' | 'points' | 'vertices', () => number[]]> = [
    ['trimesh vertices', () => ({ indices: [...mesh.indices], kind: 'trimesh', vertices: [...mesh.vertices] }), 'vertices', () => [-3, 0, -3, 3, 0, -3, 3, 0, 3, -3, 0, 3]],
    ['trimesh indices', () => ({ indices: [...mesh.indices], kind: 'trimesh', vertices: [...mesh.vertices] }), 'indices', () => [0, 2, 1, 0, 3, 2]],
    ['convex-hull points', () => ({ kind: 'convex-hull', points: [...cube] }), 'points', () => [0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2]],
    ['polyline points', () => ({ kind: 'polyline', points: [0, 0, 0, 2, 0, 0, 4, 1, 0] }), 'points', () => [0, 0, 0, 3, 0, 0]],
    ['heightfield heights', () => ({ cols: 2, depth: 4, height: 1, heights: [0, 0, 0, 0], kind: 'heightfield', rows: 2, width: 4 }), 'heights', () => [1, 1, 1, 1]],
  ];

  function arrayOf(shape: ColliderShape3D, key: string): number[] {
    return (shape as unknown as Record<string, number[]>)[key]!;
  }

  it.each(cases)('keeps the collider while the %s array is edited in place, and rebuilds it when the array is replaced', (_name, make, key, replacement) => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: make() } });
    s.physics.step(s.ecs, DT);
    const first = s.physics.collider(id)!;
    const stored = s.ecs.getStore(Collider3DDef).get(id)!;

    // An element changed in place is not seen: the arrays are the same.
    arrayOf(stored.shape, key)[0] = arrayOf(stored.shape, key)[0]! + 1;
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)).toBe(first);

    // A def set again with the same arrays, in new objects, is the same shape.
    s.ecs.getStore(Collider3DDef).set(id, { ...stored, shape: { ...stored.shape } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)).toBe(first);

    // A new array in the shape rebuilds it.
    s.ecs.getStore(Collider3DDef).set(id, { ...stored, shape: { ...stored.shape, [key]: replacement() } as ColliderShape3D });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)).not.toBe(first);
  });

  it.each(cases)('neither copies nor walks the %s array while it stays', (_name, make, key) => {
    const s = setup();
    const shape = make();
    let reads = 0;
    const watched = new Proxy(arrayOf(shape, key), {
      get(target, property, receiver) {
        reads++;
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const id = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { ...shape, [key]: watched } as ColliderShape3D } });
    s.physics.step(s.ecs, DT);
    const built = s.physics.collider(id)!;
    expect(reads).toBeGreaterThan(0);
    reads = 0;
    run(s, 10);
    const stored = s.ecs.getStore(Collider3DDef).get(id)!;
    s.ecs.getStore(Collider3DDef).set(id, { ...stored, shape: { ...stored.shape } });
    run(s, 3);
    expect(reads).toBe(0);
    expect(s.physics.collider(id)).toBe(built);
  });

  it('rebuilds a heightfield when only its height scale changes', () => {
    const s = setup();
    const heights = [0, 0, 0, 0];
    const id = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { cols: 2, depth: 4, height: 1, heights, kind: 'heightfield', rows: 2, width: 4 } } });
    s.physics.step(s.ecs, DT);
    const first = s.physics.collider(id)!;
    s.ecs.getStore(Collider3DDef).set(id, { shape: { cols: 2, depth: 4, height: 3, heights, kind: 'heightfield', rows: 2, width: 4 } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)).not.toBe(first);
  });

  it('keeps the geometry arrays of a compound part by reference too', () => {
    const s = setup();
    const points = [...cube];
    const id = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { kind: 'compound', parts: [{ shape: { kind: 'convex-hull', points }, x: 0, y: 0, z: 0 }] } } });
    s.physics.step(s.ecs, DT);
    const first = s.physics.collider(id)!;
    points[3] = 5;
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)).toBe(first);
    s.ecs.getStore(Collider3DDef).set(id, { shape: { kind: 'compound', parts: [{ shape: { kind: 'convex-hull', points: [...points] }, x: 0, y: 0, z: 0 }] } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)).not.toBe(first);
  });
});
