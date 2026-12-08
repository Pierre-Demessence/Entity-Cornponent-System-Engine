import type { ColliderShape } from './index';
import type { Setup } from './physics-test-utils';
import type { RapierPhysicsOptions } from './rapier-physics';

import * as RAPIER from '@dimforge/rapier2d-compat';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { EcsWorld } from '#world';

import { HashGrid2D } from '../spatial';
import { PositionDef, RotationDef } from '../transform';
import { BodyVelocityDef, ColliderDef, RigidBodyDef } from './index';
import { setup as baseSetup, DT, noGravity, position, run, spawn, unitBox } from './physics-test-utils';
import { RapierPhysics } from './rapier-physics';

beforeAll(async () => {
  await RAPIER.init();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(options?: RapierPhysicsOptions): Setup<typeof RAPIER> {
  return baseSetup(RAPIER, options);
}

describe('rapierPhysics: bodies and colliders (AC1)', () => {
  it('builds one body and collider at the entity\'s pose, with its velocity', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: 0.5, velocity: { vx: 3 }, x: 10, y: 20 });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    expect(body.translation().x).toBeCloseTo(10 + 3 / 60, 4);
    expect(body.translation().y).toBeCloseTo(20, 4);
    expect(body.rotation()).toBeCloseTo(0.5, 5);
    expect(body.linvel().x).toBeCloseTo(3, 4);
    expect(body.numColliders()).toBe(1);
    expect(s.physics.collider(id)!.parent()!.handle).toBe(body.handle);
    expect(s.physics.entityOfCollider(s.physics.collider(id)!.handle)).toBe(id);
  });

  it('writes pose and velocity back for a moving body', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {}, y: 0 });
    run(s, 30);
    expect(position(s.ecs, id).y).toBeGreaterThan(1);
    expect(s.ecs.getStore(BodyVelocityDef).get(id)!.vy).toBeGreaterThan(1);
    expect(s.ecs.getStore(BodyVelocityDef).get(id)!.vy).toBeCloseTo(s.physics.body(id)!.linvel().y, 3);
  });

  it('writes rotation only for an entity with RotationDef', () => {
    const s = setup(noGravity);
    const turning = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: 0, velocity: { angular: 2 } });
    const plain = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { angular: 2 }, x: 5 });
    run(s, 30);
    expect(s.ecs.getStore(RotationDef).get(turning)!.angle).toBeGreaterThan(0.5);
    expect(s.ecs.getStore(RotationDef).has(plain)).toBe(false);
    expect(s.physics.body(plain)!.rotation()).toBeGreaterThan(0.5);
  });

  it('does not write velocity into an entity without BodyVelocityDef', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    run(s, 5);
    expect(s.ecs.getStore(BodyVelocityDef).has(id)).toBe(false);
  });

  it('does not write fixed bodies, nor bodies that sleep', () => {
    const s = setup();
    const ground = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { h: 1, kind: 'box', w: 20 } }, y: 10.5 });
    const box = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, y: 9.5 });
    run(s, 400);
    expect(s.physics.body(box)!.isSleeping()).toBe(true);
    const store = s.ecs.getStore(PositionDef);
    const before = [store.changedTick(ground), store.changedTick(box)];
    run(s, 20);
    expect([store.changedTick(ground), store.changedTick(box)]).toEqual(before);
  });

  it('moves a position index through world.move when positionIndexed is set', () => {
    const s = setup({ ...noGravity, positionIndexed: true });
    const grid = s.ecs.enableSpatial(PositionDef, new HashGrid2D());
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { vx: 6 }, x: 100, y: 50 });
    const start = position(s.ecs, id);
    run(s, 10);
    const end = position(s.ecs, id);
    expect(end.x).toBeGreaterThan(start.x);
    expect(grid.getAt(end.x, end.y)?.has(id)).toBe(true);
    expect(grid.getAt(start.x, start.y)?.has(id) ?? false).toBe(false);
  });

  it('throws a clear error when PositionDef is not registered', () => {
    const physics = new RapierPhysics(RAPIER);
    expect(() => physics.step(new EcsWorld(), DT)).toThrow(/position/);
  });
});

describe('rapierPhysics: world setup (AC2)', () => {
  it('defaults gravity to 9.81 x lengthUnit downward and hands lengthUnit to Rapier', () => {
    const plain = setup();
    expect(plain.physics.world.gravity).toEqual({ x: 0, y: 9.81 });
    const scaled = setup({ lengthUnit: 50 });
    expect(scaled.physics.world.gravity).toEqual({ x: 0, y: 490.5 });
    expect(scaled.physics.world.lengthUnit).toBe(50);
  });

  it('takes an explicit gravity as given', () => {
    expect(setup({ gravity: { x: 3, y: 4 }, lengthUnit: 50 }).physics.world.gravity).toEqual({ x: 3, y: 4 });
  });

  it('rests a stack of ten boxes on the ground, asleep, within 0.05 of its column', () => {
    const s = setup();
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { h: 1, kind: 'box', w: 20 } }, y: 10.5 });
    const boxes = Array.from({ length: 10 }, (_, k) =>
      spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, y: 9.5 - k }));
    run(s, 600);
    for (const id of boxes) {
      expect(Math.abs(position(s.ecs, id).x)).toBeLessThan(0.05);
      expect(s.physics.body(id)!.isSleeping()).toBe(true);
    }
  });
});

describe('rapierPhysics: edits from game code (AC3)', () => {
  it('teleports a dynamic body when PositionDef is set', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    run(s, 2);
    s.ecs.getStore(PositionDef).set(id, { x: 40, y: -7 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.translation()).toEqual({ x: 40, y: -7 });
  });

  it('teleports a body for an in-place edit through get', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'fixed' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(PositionDef).get(id)!.x = 12;
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.translation().x).toBe(12);
  });

  it('turns a body when RotationDef is edited', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: 0 });
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(RotationDef).get(id)!.angle = 1;
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.rotation()).toBeCloseTo(1, 5);
  });

  it('teleports a body-less collider with its entity', () => {
    const s = setup();
    const id = spawn(s.ecs, { collider: unitBox, x: 1, y: 2 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)).toBeUndefined();
    s.ecs.getStore(PositionDef).set(id, { x: 30, y: 40 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)!.translation()).toEqual({ x: 30, y: 40 });
  });

  it('places a body-less collider at its offset from the entity, turned with it', () => {
    const s = setup();
    const id = spawn(s.ecs, {
      collider: { offset: { angle: 0, x: 2, y: 0 }, shape: { kind: 'circle', radius: 1 } },
      rotation: Math.PI / 2,
      x: 10,
      y: 10,
    });
    s.physics.step(s.ecs, DT);
    const t = s.physics.collider(id)!.translation();
    expect(t.x).toBeCloseTo(10, 4);
    expect(t.y).toBeCloseTo(12, 4);
  });

  it('moves a kinematic-position body through the step, pushing what it meets', () => {
    const s = setup(noGravity);
    const pusher = spawn(s.ecs, { body: { type: 'kinematic-position' }, collider: { shape: { h: 4, kind: 'box', w: 1 } }, x: 0 });
    const ball = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { shape: { kind: 'circle', radius: 0.5 } }, x: 3 });
    for (let i = 1; i <= 60; i++) {
      s.ecs.getStore(PositionDef).set(pusher, { x: i * 0.1, y: 0 });
      s.physics.step(s.ecs, DT);
    }
    expect(position(s.ecs, pusher).x).toBeCloseTo(6, 3);
    expect(position(s.ecs, ball).x).toBeGreaterThan(5);
  });

  it('takes an edited BodyVelocityDef, and a kinematic-velocity body follows it', () => {
    const s = setup(noGravity);
    const free = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {} });
    const driven = spawn(s.ecs, { body: { type: 'kinematic-velocity' }, collider: unitBox, velocity: { vx: 0 }, y: 20 });
    run(s, 2);
    s.ecs.getStore(BodyVelocityDef).set(free, { angular: 0, vx: 6, vy: 0 });
    s.ecs.getStore(BodyVelocityDef).set(driven, { angular: 0, vx: 12, vy: 0 });
    run(s, 60);
    expect(position(s.ecs, free).x).toBeCloseTo(6, 1);
    expect(position(s.ecs, driven).x).toBeCloseTo(12, 1);
  });

  it('pushes nothing when nothing was edited, f32 rounding of the position included', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: 0.1, velocity: {}, x: 0.1, y: 0.7 });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    const setTranslation = vi.spyOn(body, 'setTranslation');
    const setRotation = vi.spyOn(body, 'setRotation');
    const setLinvel = vi.spyOn(body, 'setLinvel');
    run(s, 5);
    expect(setTranslation).not.toHaveBeenCalled();
    expect(setRotation).not.toHaveBeenCalled();
    expect(setLinvel).not.toHaveBeenCalled();
  });
});

describe('rapierPhysics: component changes (AC4)', () => {
  it('updates a body in place when RigidBodyDef changes, keeping its colliders', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    const collider = s.physics.collider(id)!;
    s.ecs.getStore(RigidBodyDef).set(id, { gravityScale: 0, linearDamping: 2, lockRotation: true, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)).toBe(body);
    expect(s.physics.collider(id)).toBe(collider);
    expect(body.gravityScale()).toBe(0);
    expect(body.linearDamping()).toBe(2);
    s.ecs.getStore(RigidBodyDef).set(id, { type: 'fixed' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)).toBe(body);
    expect(body.isFixed()).toBe(true);
  });

  it('rebuilds the body when canSleep changes, keeping the collider attached and the motion', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { vx: 4 } });
    s.physics.step(s.ecs, DT);
    const before = s.physics.body(id)!;
    s.ecs.getStore(BodyVelocityDef).get(id)!.vx = 4;
    s.ecs.getStore(RigidBodyDef).set(id, { canSleep: false, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    const after = s.physics.body(id)!;
    expect(after).not.toBe(before);
    expect(s.physics.world.bodies.len()).toBe(1);
    expect(s.physics.world.colliders.len()).toBe(1);
    expect(s.physics.collider(id)!.parent()!.handle).toBe(after.handle);
    expect(after.linvel().x).toBeCloseTo(4, 3);
  });

  it('rebuilds the collider when ColliderDef changes', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { shape: { kind: 'circle', radius: 1 } } });
    s.physics.step(s.ecs, DT);
    const before = s.physics.collider(id)!;
    expect(before.radius()).toBe(1);
    s.ecs.getStore(ColliderDef).set(id, { restitution: 0.9, shape: { kind: 'circle', radius: 3 } });
    s.physics.step(s.ecs, DT);
    const after = s.physics.collider(id)!;
    expect(after).not.toBe(before);
    expect(after.radius()).toBe(3);
    expect(after.restitution()).toBeCloseTo(0.9, 5);
    expect(s.physics.world.colliders.len()).toBe(1);
  });

  it('turns the collider into a fixed, body-less one when RigidBodyDef goes', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, x: 5, y: 6 });
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(RigidBodyDef).delete(id);
    s.ecs.getStore(PositionDef).set(id, { x: 5, y: 6 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)).toBeUndefined();
    expect(s.physics.world.bodies.len()).toBe(0);
    const collider = s.physics.collider(id)!;
    expect(collider.parent()).toBeNull();
    expect(collider.translation()).toEqual({ x: 5, y: 6 });
  });

  it('removes the Rapier objects when a component or the entity goes', () => {
    const s = setup();
    const a = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, x: 5 });
    const c = spawn(s.ecs, { collider: unitBox, x: 10 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.colliders.len()).toBe(3);
    s.ecs.getStore(ColliderDef).delete(a);
    s.ecs.destroyEntity(b);
    s.ecs.getStore(PositionDef).delete(c);
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.colliders.len()).toBe(0);
    expect(s.physics.world.bodies.len()).toBe(1);
    expect(s.physics.body(a)).toBeDefined();
    expect(s.physics.body(b)).toBeUndefined();
    expect(s.physics.collider(c)).toBeUndefined();
  });

  it('keeps a body that has no collider', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'kinematic-position' } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)).toBeDefined();
    expect(s.physics.collider(id)).toBeUndefined();
  });
});

describe('rapierPhysics: shapes (AC5)', () => {
  const shapes: ColliderShape[] = [
    { kind: 'circle', radius: 1 },
    { h: 1, kind: 'box', w: 2 },
    { borderRadius: 0.25, h: 1, kind: 'box', w: 2 },
    { height: 2, kind: 'capsule', radius: 0.5 },
    { a: { x: 0, y: 0 }, b: { x: 3, y: 1 }, kind: 'segment' },
    { a: { x: 0, y: 0 }, b: { x: 2, y: 0 }, c: { x: 0, y: 2 }, kind: 'triangle' },
    { a: { x: 0, y: 0 }, b: { x: 2, y: 0 }, borderRadius: 0.2, c: { x: 0, y: 2 }, kind: 'triangle' },
    { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }] },
    { borderRadius: 0.1, kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 2 }] },
    { kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 1 }] },
    { height: 2, heights: [0, 1, 0.5, 1], kind: 'heightfield', width: 6 },
    {
      kind: 'compound',
      parts: [
        { angle: 0, shape: { kind: 'circle', radius: 0.5 }, x: -1, y: 0 },
        { angle: 0.5, shape: { h: 1, kind: 'box', w: 2 }, x: 1, y: 0 },
      ],
    },
  ];

  it.each(shapes.map(shape => [shape.kind, shape] as const))('builds a %s collider', (_kind, shape) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)).toBeDefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps a rounded box inside its stated width and height', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { borderRadius: 0.25, h: 1, kind: 'box', w: 4 } } });
    s.physics.step(s.ecs, DT);
    const collider = s.physics.collider(id)!;
    expect(collider.halfExtents()!.x + collider.roundRadius()).toBeCloseTo(2, 5);
    expect(collider.halfExtents()!.y + collider.roundRadius()).toBeCloseTo(0.5, 5);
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
        shape: { kind: 'circle', radius: 1 },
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
    const coincident = { x: 1, y: 1 };
    const id = spawn(s.ecs, {
      body: { type: 'dynamic' },
      collider: { shape: { kind: 'polygon', points: [coincident, coincident, coincident] } },
    });
    expect(() => run(s, 5)).not.toThrow();
    expect(s.physics.collider(id)).toBeUndefined();
    expect(s.physics.body(id)).toBeDefined();
    expect(warn).toHaveBeenCalledTimes(1);
    s.ecs.getStore(ColliderDef).set(id, { shape: { kind: 'circle', radius: 1 } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)).toBeDefined();
  });
});

describe('rapierPhysics: lifecycle (AC11)', () => {
  it('drops and rebuilds everything when stepped with a different EcsWorld', () => {
    const s = setup();
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.bodies.len()).toBe(2);
    const other = setup();
    spawn(other.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(other.ecs, DT);
    expect(s.physics.world.bodies.len()).toBe(1);
  });

  it('rebuilds from components after reset()', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    const world = s.physics.world;
    const body = s.physics.body(id);
    s.physics.reset();
    expect(s.physics.world).not.toBe(world);
    expect(s.physics.body(id)).toBeUndefined();
    s.ecs.clearAll();
    const fresh = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, x: 4 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.bodies.len()).toBe(1);
    expect(s.physics.body(fresh)).not.toBe(body);
  });

  it('frees the Rapier world on dispose() and refuses further steps', () => {
    const s = setup();
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    const free = vi.spyOn(s.physics.world, 'free');
    s.physics.dispose();
    expect(free).toHaveBeenCalledTimes(1);
    expect(() => s.physics.step(s.ecs, DT)).toThrow(/dispose/);
    expect(() => s.physics.dispose()).not.toThrow();
  });

  it('runs as a system named physics with the tick context', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { vx: 60 } });
    const system = s.physics.system({ phase: 'physics', runAfter: ['input'] });
    expect(system).toMatchObject({ name: 'physics', phase: 'physics', runAfter: ['input'] });
    system.run({ dtMs: 100, world: s.ecs });
    expect(position(s.ecs, id).x).toBeCloseTo(6, 3);
  });
});
