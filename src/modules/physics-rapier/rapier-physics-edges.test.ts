import type { ColliderShape } from './index';
import type { Setup } from './physics-test-utils';
import type { RapierPhysicsOptions } from './rapier-physics';

import * as RAPIER from '@dimforge/rapier2d-compat';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { PositionDef, RotationDef } from '../transform';
import { BodyVelocityDef, ColliderDef, RigidBodyDef } from './index';
import { setup as baseSetup, DT, noGravity, position, run, spawn, unitBox } from './physics-test-utils';

beforeAll(async () => {
  await RAPIER.init();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(options?: RapierPhysicsOptions): Setup<typeof RAPIER> {
  return baseSetup(RAPIER, options);
}

const pt = (x: number, y: number): { x: number; y: number } => ({ x, y });

describe('rapierPhysics: degenerate shapes', () => {
  const shapes: [string, ColliderShape][] = [
    ['a circle of radius 0', { kind: 'circle', radius: 0 }],
    ['a box of size 0 x 0', { h: 0, kind: 'box', w: 0 }],
    ['a box of width 0', { h: 1, kind: 'box', w: 0 }],
    ['a capsule of size 0', { height: 0, kind: 'capsule', radius: 0 }],
    ['a capsule of radius 0', { height: 2, kind: 'capsule', radius: 0 }],
    ['a segment of one point', { a: pt(1, 1), b: pt(1, 1), kind: 'segment' }],
    ['a flat triangle', { a: pt(0, 0), b: pt(1, 0), c: pt(2, 0), kind: 'triangle' }],
    ['a polygon sliver', { kind: 'polygon', points: [pt(0, 0), pt(10, 1e-8), pt(20, 0)] }],
    ['a heightfield of width 0', { height: 1, heights: [0, 1], kind: 'heightfield', width: 0 }],
    ['a compound of a zero circle', { kind: 'compound', parts: [{ angle: 0, shape: { kind: 'circle', radius: 0 }, x: 0, y: 0 }] }],
  ];

  it.each(shapes)('never throws, warns at most once and writes no NaN for %s', (_name, shape) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { shape }, y: 1 });
    expect(() => run(s, 30)).not.toThrow();
    const p = position(s.ecs, id);
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('warns once for a polygon sliver and keeps its body', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { shape: { kind: 'polygon', points: [pt(0, 0), pt(10, 1e-8), pt(20, 0)] } } });
    run(s, 10);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(s.physics.collider(id)).toBeUndefined();
    expect(s.physics.body(id)).toBeDefined();
  });
});

describe('rapierPhysics: rebuilding a body keeps its state', () => {
  it('keeps the angle and motion of an entity with neither RotationDef nor BodyVelocityDef', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    s.physics.body(id)!.setRotation(1.2, true);
    s.physics.body(id)!.setLinvel({ x: 3, y: 0 }, true);
    s.ecs.getStore(RigidBodyDef).set(id, { canSleep: false, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    expect(body.rotation()).toBeCloseTo(1.2, 3);
    expect(body.linvel().x).toBeCloseTo(3, 2);
  });

  it('does not give a body that fell asleep a phantom velocity from its stale component', () => {
    const s = setup();
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { h: 1, kind: 'box', w: 20 } }, y: 10.5 });
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {}, y: 9.5 });
    run(s, 400);
    expect(s.physics.body(id)!.isSleeping()).toBe(true);
    s.ecs.getStore(RigidBodyDef).set(id, { canSleep: false, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    expect(Math.hypot(body.linvel().x, body.linvel().y)).toBeLessThan(0.5);
  });

  it('applies a velocity edited in the same step as the rebuild', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {} });
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(BodyVelocityDef).set(id, { angular: 0, vx: 7, vy: 0 });
    s.ecs.getStore(RigidBodyDef).set(id, { canSleep: false, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(7, 2);
  });
});

describe('rapierPhysics: components that appear later', () => {
  it('does not snap a turned body to a RotationDef added with angle 0', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { angular: 2 } });
    run(s, 30);
    const turned = s.physics.body(id)!.rotation();
    expect(turned).toBeGreaterThan(0.5);
    s.ecs.getStore(RotationDef).set(id, { angle: 0 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.rotation()).toBeGreaterThan(turned);
    expect(s.ecs.getStore(RotationDef).get(id)!.angle).toBeCloseTo(s.physics.body(id)!.rotation(), 5);
  });

  it('does not stop a moving body when BodyVelocityDef is added with zeros', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    s.physics.body(id)!.setLinvel({ x: 6, y: 0 }, true);
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(BodyVelocityDef).set(id, { angular: 0, vx: 0, vy: 0 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(6, 2);
    expect(s.ecs.getStore(BodyVelocityDef).get(id)!.vx).toBeCloseTo(6, 2);
  });
});

describe('rapierPhysics: edits and waking', () => {
  it('takes an in-place edit of BodyVelocityDef made through get', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {} });
    run(s, 2);
    s.ecs.getStore(BodyVelocityDef).get(id)!.vx = 9;
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(9, 3);
  });

  it('wakes a sleeping body when game code teleports it', () => {
    const s = setup();
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { h: 1, kind: 'box', w: 20 } }, y: 10.5 });
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, y: 9.5 });
    run(s, 400);
    expect(s.physics.body(id)!.isSleeping()).toBe(true);
    s.ecs.getStore(PositionDef).set(id, { x: 3, y: 2 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.isSleeping()).toBe(false);
    run(s, 10);
    expect(position(s.ecs, id).y).toBeGreaterThan(2);
  });

  it('moves a kinematic-position body that has been idle long enough to sleep', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'kinematic-position' }, collider: unitBox });
    run(s, 300);
    s.ecs.getStore(PositionDef).set(id, { x: 8, y: 4 });
    run(s, 3);
    expect(s.physics.body(id)!.translation().x).toBeCloseTo(8, 3);
    expect(s.physics.body(id)!.translation().y).toBeCloseTo(4, 3);
  });

  it('pushes no position edit across many steps of a falling body', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: 0.3, velocity: {}, x: 0.1, y: 0.7 });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    const setTranslation = vi.spyOn(body, 'setTranslation');
    const setRotation = vi.spyOn(body, 'setRotation');
    const setLinvel = vi.spyOn(body, 'setLinvel');
    run(s, 60);
    expect(position(s.ecs, id).y).toBeGreaterThan(5);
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
    s.ecs.getStore(RigidBodyDef).delete(id);
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.colliders.len()).toBe(1);
    s.ecs.destroyEntity(id);
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.colliders.len()).toBe(0);
    expect(s.ecs.getStore(ColliderDef).has(id)).toBe(false);
  });
});

describe('rapierPhysics: misuse', () => {
  it('says which call is missing when positionIndexed is set without a spatial index', () => {
    const s = setup({ gravity: { x: 0, y: 9.81 }, positionIndexed: true });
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
