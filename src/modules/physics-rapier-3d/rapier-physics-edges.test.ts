import type { ColliderShape3D } from './index';
import type { Setup } from './physics-test-utils';
import type { RapierPhysics3DOptions } from './rapier-physics';

import * as RAPIER from '@dimforge/rapier3d-compat';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { quatFromAxisAngle } from '../math';
import { Position3DDef, Rotation3DDef } from '../transform-3d';
import { BodyVelocity3DDef, Collider3DDef, RigidBody3DDef } from './index';
import { setup as baseSetup, DT, noGravity, position, run, spawn, unitBox } from './physics-test-utils';

beforeAll(async () => {
  await RAPIER.init();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(options?: RapierPhysics3DOptions): Setup<typeof RAPIER> {
  return baseSetup(RAPIER, options);
}

const pt = (x: number, y: number, z: number): { x: number; y: number; z: number } => ({ x, y, z });

const ground = { body: { type: 'fixed' }, collider: { shape: { d: 20, h: 1, kind: 'box', w: 20 } }, y: -0.5 } as const;

describe('rapierPhysics3D: degenerate shapes', () => {
  // A hull of a thin sliver, valid to the module but nearly flat once in f32.
  const sliver = [0, 0, 0, 10, 1e-4, 0, 20, 0, 0, 10, 0, 1e-4];
  const shapes: Array<[string, ColliderShape3D]> = [
    ['a sphere of radius 0', { kind: 'sphere', radius: 0 }],
    ['a box of size 0 x 0 x 0', { d: 0, h: 0, kind: 'box', w: 0 }],
    ['a box of width 0', { d: 1, h: 1, kind: 'box', w: 0 }],
    ['a capsule of size 0', { height: 0, kind: 'capsule', radius: 0 }],
    ['a capsule of radius 0', { height: 2, kind: 'capsule', radius: 0 }],
    ['a cylinder of size 0', { height: 0, kind: 'cylinder', radius: 0 }],
    ['a cone of radius 0', { height: 2, kind: 'cone', radius: 0 }],
    ['a segment of one point', { a: pt(1, 1, 1), b: pt(1, 1, 1), kind: 'segment' }],
    ['a flat triangle', { a: pt(0, 0, 0), b: pt(1, 0, 0), c: pt(2, 0, 0), kind: 'triangle' }],
    ['a convex hull sliver', { kind: 'convex-hull', points: sliver }],
    ['a trimesh of one flat triangle', { indices: [0, 1, 2], kind: 'trimesh', vertices: [0, 0, 0, 1, 0, 0, 2, 0, 0] }],
    ['a heightfield of width 0', { cols: 2, depth: 1, height: 1, heights: [0, 1, 0, 1], kind: 'heightfield', rows: 2, width: 0 }],
    ['a compound of a zero sphere', { kind: 'compound', parts: [{ shape: { kind: 'sphere', radius: 0 }, x: 0, y: 0, z: 0 }] }],
  ];

  it.each(shapes)('never throws, warns at most once and writes no NaN for %s', (_name, shape) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { shape }, y: 1 });
    expect(() => run(s, 30)).not.toThrow();
    const p = position(s.ecs, id);
    expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
    expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('warns once for a convex hull sliver and keeps its body', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup();
    const coincident = [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2];
    const id = spawn(s.ecs, { body: { type: 'dynamic' } });
    // Stored with `set`, which does not validate: coincident points are no hull.
    s.ecs.getStore(Collider3DDef).set(id, { shape: { kind: 'convex-hull', points: coincident } });
    run(s, 10);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(s.physics.collider(id)).toBeUndefined();
    expect(s.physics.body(id)).toBeDefined();
  });
});

describe('rapierPhysics3D: rebuilding a body keeps its state', () => {
  it('keeps the orientation and motion of an entity with neither Rotation3DDef nor BodyVelocity3DDef', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    const turned = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, 1.2);
    s.physics.body(id)!.setRotation(turned, true);
    s.physics.body(id)!.setLinvel({ x: 3, y: 0, z: -1 }, true);
    s.physics.body(id)!.setAngvel({ x: 0, y: 0, z: 0 }, true);
    s.ecs.getStore(RigidBody3DDef).set(id, { canSleep: false, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    expect(body.rotation().y).toBeCloseTo(turned.y, 3);
    expect(body.rotation().w).toBeCloseTo(turned.w, 3);
    expect(body.linvel().x).toBeCloseTo(3, 2);
    expect(body.linvel().z).toBeCloseTo(-1, 2);
  });

  it('does not give a body that fell asleep a phantom velocity from its stale component', () => {
    const s = setup();
    spawn(s.ecs, ground);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {}, y: 0.5 });
    run(s, 400);
    expect(s.physics.body(id)!.isSleeping()).toBe(true);
    s.ecs.getStore(RigidBody3DDef).set(id, { canSleep: false, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    const v = body.linvel();
    expect(Math.hypot(v.x, v.y, v.z)).toBeLessThan(0.5);
  });

  it('applies a velocity edited in the same step as the rebuild', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {} });
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(BodyVelocity3DDef).set(id, { angularX: 0, angularY: 0, angularZ: 0, vx: 7, vy: 0, vz: 2 });
    s.ecs.getStore(RigidBody3DDef).set(id, { canSleep: false, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(7, 2);
    expect(s.physics.body(id)!.linvel().z).toBeCloseTo(2, 2);
  });
});

describe('rapierPhysics3D: components that appear later', () => {
  it('does not snap a turned body to a Rotation3DDef added as the identity', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { angularY: 2 } });
    run(s, 30);
    const turned = s.physics.body(id)!.rotation().y;
    expect(turned).toBeGreaterThan(0.4);
    s.ecs.getStore(Rotation3DDef).set(id, { w: 1, x: 0, y: 0, z: 0 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.rotation().y).toBeGreaterThan(turned);
    const stored = s.ecs.getStore(Rotation3DDef).get(id)!;
    expect(stored.y).toBeCloseTo(s.physics.body(id)!.rotation().y, 5);
  });

  it('does not stop a moving body when BodyVelocity3DDef is added with zeros', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    s.physics.body(id)!.setLinvel({ x: 6, y: 0, z: 0 }, true);
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(BodyVelocity3DDef).set(id, { angularX: 0, angularY: 0, angularZ: 0, vx: 0, vy: 0, vz: 0 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(6, 2);
    expect(s.ecs.getStore(BodyVelocity3DDef).get(id)!.vx).toBeCloseTo(6, 2);
  });
});

describe('rapierPhysics3D: edits and waking', () => {
  it('takes an in-place edit of BodyVelocity3DDef made through get', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {} });
    run(s, 2);
    s.ecs.getStore(BodyVelocity3DDef).get(id)!.vz = 9;
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.linvel().z).toBeCloseTo(9, 3);
  });

  it('takes an in-place edit of the angular velocity made through get', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {} });
    run(s, 2);
    s.ecs.getStore(BodyVelocity3DDef).get(id)!.angularX = 3;
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.angvel().x).toBeCloseTo(3, 3);
  });

  it('wakes a sleeping body when game code teleports it', () => {
    const s = setup();
    spawn(s.ecs, ground);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, y: 0.5 });
    run(s, 400);
    expect(s.physics.body(id)!.isSleeping()).toBe(true);
    s.ecs.getStore(Position3DDef).set(id, { x: 3, y: 2, z: 1 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.isSleeping()).toBe(false);
    run(s, 10);
    expect(position(s.ecs, id).y).toBeLessThan(2);
  });

  it('moves a kinematic-position body that has been idle long enough to sleep', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'kinematic-position' }, collider: unitBox });
    run(s, 300);
    s.ecs.getStore(Position3DDef).set(id, { x: 8, y: 4, z: -2 });
    run(s, 3);
    expect(s.physics.body(id)!.translation().x).toBeCloseTo(8, 3);
    expect(s.physics.body(id)!.translation().y).toBeCloseTo(4, 3);
    expect(s.physics.body(id)!.translation().z).toBeCloseTo(-2, 3);
  });

  it('pushes no position edit across many steps of a falling body', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: quatFromAxisAngle({ x: 0, y: 0, z: 1 }, 0.3), velocity: {}, x: 0.1, y: 50.7, z: 0.2 });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    const setTranslation = vi.spyOn(body, 'setTranslation');
    const setRotation = vi.spyOn(body, 'setRotation');
    const setLinvel = vi.spyOn(body, 'setLinvel');
    run(s, 60);
    expect(position(s.ecs, id).y).toBeLessThan(46);
    expect(setTranslation).not.toHaveBeenCalled();
    expect(setRotation).not.toHaveBeenCalled();
    expect(setLinvel).not.toHaveBeenCalled();
  });

  it('builds a fresh body for an entity whose id index was reused', () => {
    const s = setup(noGravity);
    const first = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    const oldBody = s.physics.body(first)!;
    s.ecs.destroyEntity(first);
    const second = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, x: 50 });
    s.physics.step(s.ecs, DT);
    expect(second).not.toBe(first);
    expect(s.physics.body(first)).toBeUndefined();
    expect(s.physics.body(second)).not.toBe(oldBody);
    expect(s.physics.world.bodies.len()).toBe(1);
  });

  it('keeps the collider when the body goes, and drops it when the entity then goes', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(RigidBody3DDef).delete(id);
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.colliders.len()).toBe(1);
    s.ecs.destroyEntity(id);
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.colliders.len()).toBe(0);
    expect(s.ecs.getStore(Collider3DDef).has(id)).toBe(false);
  });
});

describe('rapierPhysics3D: misuse', () => {
  it('says which call is missing when positionIndexed is set without a spatial index', () => {
    const s = setup({ gravity: pt(0, -9.81, 0), positionIndexed: true });
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    expect(() => run(s, 2)).toThrow(/enableSpatial/);
  });

  it('refuses a step that is not a positive number of milliseconds', () => {
    const s = setup();
    for (const dt of [0, -1, Number.NaN, Infinity])
      expect(() => s.physics.step(s.ecs, dt)).toThrow(RangeError);
  });

  it('refuses reset() after dispose()', () => {
    const s = setup();
    s.physics.dispose();
    expect(() => s.physics.reset()).toThrow(/dispose/);
  });
});
