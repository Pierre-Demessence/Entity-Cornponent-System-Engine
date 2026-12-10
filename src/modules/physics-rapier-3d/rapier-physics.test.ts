import type { Quat, Vec3 } from '../math';
import type { Setup } from './physics-test-utils';
import type { RapierPhysics3DOptions } from './rapier-physics';

import * as RAPIER from '@dimforge/rapier3d-compat';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { EcsWorld } from '#world';

import { quatFromAxisAngle, quatMul } from '../math';
import { HashGrid3D } from '../spatial';
import { Position3DDef, Rotation3DDef } from '../transform-3d';
import { BodyVelocity3DDef, Collider3DDef, RigidBody3DDef } from './index';
import { setup as baseSetup, DT, noGravity, position, run, spawn, unitBox } from './physics-test-utils';
import { RapierPhysics3D } from './rapier-physics';

beforeAll(async () => {
  await RAPIER.init();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(options?: RapierPhysics3DOptions): Setup<typeof RAPIER> {
  return baseSetup(RAPIER, options);
}

const X: Vec3 = { x: 1, y: 0, z: 0 };
const Y: Vec3 = { x: 0, y: 1, z: 0 };
const Z: Vec3 = { x: 0, y: 0, z: 1 };

/** The ground every resting test uses: a 20 × 20 slab whose top is at y = 0. */
const ground = { body: { type: 'fixed' }, collider: { shape: { d: 20, h: 1, kind: 'box', w: 20 } }, y: -0.5 } as const;

function expectQuat(actual: { w: number; x: number; y: number; z: number }, expected: Quat, digits = 5): void {
  expect(actual.w).toBeCloseTo(expected.w, digits);
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
  expect(actual.z).toBeCloseTo(expected.z, digits);
}

describe('rapierPhysics3D: bodies and colliders', () => {
  it('builds one body and collider at the entity\'s pose, with its velocity', () => {
    const s = setup(noGravity);
    const turned = quatFromAxisAngle(Y, 0.5);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: turned, velocity: { vx: 3, vz: -2 }, x: 10, y: 20, z: 30 });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    expect(body.translation().x).toBeCloseTo(10 + 3 / 60, 4);
    expect(body.translation().y).toBeCloseTo(20, 4);
    expect(body.translation().z).toBeCloseTo(30 - 2 / 60, 4);
    expectQuat(body.rotation(), turned);
    expect(body.linvel().x).toBeCloseTo(3, 4);
    expect(body.linvel().z).toBeCloseTo(-2, 4);
    expect(body.numColliders()).toBe(1);
    expect(s.physics.collider(id)!.parent()!.handle).toBe(body.handle);
    expect(s.physics.entityOfCollider(s.physics.collider(id)!.handle)).toBe(id);
  });

  it('writes pose and velocity back for a moving body', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {}, y: 100 });
    run(s, 30);
    expect(position(s.ecs, id).y).toBeLessThan(99);
    expect(s.ecs.getStore(BodyVelocity3DDef).get(id)!.vy).toBeLessThan(-1);
    expect(s.ecs.getStore(BodyVelocity3DDef).get(id)!.vy).toBeCloseTo(s.physics.body(id)!.linvel().y, 3);
  });

  it('writes rotation only for an entity with Rotation3DDef', () => {
    const s = setup(noGravity);
    const turning = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: { w: 1, x: 0, y: 0, z: 0 }, velocity: { angularY: 2 } });
    const plain = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { angularY: 2 }, x: 5 });
    run(s, 30);
    // Half a second at 2 rad/s is a turn of 1 rad about y: sin(0.5) on the y part.
    expect(s.ecs.getStore(Rotation3DDef).get(turning)!.y).toBeGreaterThan(0.4);
    expect(s.ecs.getStore(Rotation3DDef).has(plain)).toBe(false);
    expect(s.physics.body(plain)!.rotation().y).toBeGreaterThan(0.4);
  });

  it('does not write velocity into an entity without BodyVelocity3DDef', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    run(s, 5);
    expect(s.ecs.getStore(BodyVelocity3DDef).has(id)).toBe(false);
  });

  it('does not write fixed bodies, nor bodies that sleep', () => {
    const s = setup();
    const floor = spawn(s.ecs, ground);
    const box = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, y: 0.5 });
    run(s, 400);
    expect(s.physics.body(box)!.isSleeping()).toBe(true);
    const store = s.ecs.getStore(Position3DDef);
    const before = [store.changedTick(floor), store.changedTick(box)];
    run(s, 20);
    expect([store.changedTick(floor), store.changedTick(box)]).toEqual(before);
  });

  it('moves a position index through world.move when positionIndexed is set', () => {
    const s = setup({ ...noGravity, positionIndexed: true });
    const grid = s.ecs.enableSpatial(Position3DDef, new HashGrid3D());
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { vx: 6, vz: 3 }, x: 100, y: 50, z: 20 });
    const start = position(s.ecs, id);
    run(s, 10);
    const end = position(s.ecs, id);
    expect(end.x).toBeGreaterThan(start.x);
    expect(end.z).toBeGreaterThan(start.z);
    expect(grid.positionOf(id)).toEqual(end);
  });

  it('throws a clear error when Position3DDef is not registered', () => {
    const physics = new RapierPhysics3D(RAPIER);
    expect(() => physics.step(new EcsWorld(), DT)).toThrow(/position/);
  });
});

describe('rapierPhysics3D: world setup (AC2)', () => {
  it('defaults gravity to 9.81 x lengthUnit downward and hands lengthUnit to Rapier', () => {
    const plain = setup();
    expect(plain.physics.world.gravity).toEqual({ x: 0, y: -9.81, z: 0 });
    const scaled = setup({ lengthUnit: 50 });
    expect(scaled.physics.world.gravity).toEqual({ x: 0, y: -490.5, z: 0 });
    expect(scaled.physics.world.lengthUnit).toBe(50);
  });

  it('takes an explicit gravity as given', () => {
    expect(setup({ gravity: { x: 3, y: 4, z: 5 }, lengthUnit: 50 }).physics.world.gravity).toEqual({ x: 3, y: 4, z: 5 });
  });

  it('rests a stack of ten boxes on the ground, asleep, within 0.05 of its column', () => {
    const s = setup();
    spawn(s.ecs, ground);
    const boxes = Array.from({ length: 10 }, (_, k) =>
      spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, y: 0.5 + k }));
    run(s, 600);
    for (const id of boxes) {
      const at = position(s.ecs, id);
      expect(Math.abs(at.x)).toBeLessThan(0.05);
      expect(Math.abs(at.z)).toBeLessThan(0.05);
      expect(s.physics.body(id)!.isSleeping()).toBe(true);
    }
    // They still stand on one another, so gravity pulled along -y and nothing sank.
    expect(position(s.ecs, boxes[9]!).y).toBeGreaterThan(9);
  });
});

describe('rapierPhysics3D: edits from game code', () => {
  it('teleports a dynamic body when Position3DDef is set', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    run(s, 2);
    s.ecs.getStore(Position3DDef).set(id, { x: 40, y: -7, z: 3 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.translation()).toEqual({ x: 40, y: -7, z: 3 });
  });

  it('teleports a body for an in-place edit through get', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'fixed' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(Position3DDef).get(id)!.z = 12;
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.translation().z).toBe(12);
  });

  it('turns a body when Rotation3DDef is edited', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: { w: 1, x: 0, y: 0, z: 0 } });
    s.physics.step(s.ecs, DT);
    const turned = quatFromAxisAngle(Z, 1);
    Object.assign(s.ecs.getStore(Rotation3DDef).get(id)!, turned);
    s.physics.step(s.ecs, DT);
    expectQuat(s.physics.body(id)!.rotation(), turned);
  });

  it('teleports a body-less collider with its entity', () => {
    const s = setup();
    const id = spawn(s.ecs, { collider: unitBox, x: 1, y: 2, z: 3 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)).toBeUndefined();
    s.ecs.getStore(Position3DDef).set(id, { x: 30, y: 40, z: 50 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)!.translation()).toEqual({ x: 30, y: 40, z: 50 });
  });

  it('places a body-less collider at its offset from the entity, turned with it', () => {
    const s = setup();
    const id = spawn(s.ecs, {
      collider: { offset: { x: 2, y: 0, z: 0 }, shape: { kind: 'sphere', radius: 1 } },
      rotation: quatFromAxisAngle(Z, Math.PI / 2),
      x: 10,
      y: 10,
      z: 10,
    });
    s.physics.step(s.ecs, DT);
    const t = s.physics.collider(id)!.translation();
    expect(t.x).toBeCloseTo(10, 4);
    expect(t.y).toBeCloseTo(12, 4);
    expect(t.z).toBeCloseTo(10, 4);
  });

  it('turns a body-less collider with its entity, and by its own offset rotation', () => {
    const s = setup();
    const own = quatFromAxisAngle(X, 0.4);
    const id = spawn(s.ecs, {
      collider: { offset: { rotation: own, x: 0, y: 0, z: 0 }, shape: { kind: 'sphere', radius: 1 } },
      rotation: quatFromAxisAngle(Y, 0.3),
    });
    s.physics.step(s.ecs, DT);
    expectQuat(s.physics.collider(id)!.rotation(), quatMul(quatFromAxisAngle(Y, 0.3), own));
    s.ecs.getStore(Rotation3DDef).set(id, quatFromAxisAngle(Y, 1));
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)!.rotation().y).toBeGreaterThan(0.4);
  });

  it('moves a kinematic-position body through the step, pushing what it meets', () => {
    const s = setup(noGravity);
    const pusher = spawn(s.ecs, { body: { type: 'kinematic-position' }, collider: { shape: { d: 4, h: 4, kind: 'box', w: 1 } }, x: 0 });
    const ball = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { shape: { kind: 'sphere', radius: 0.5 } }, x: 3 });
    for (let i = 1; i <= 60; i++) {
      s.ecs.getStore(Position3DDef).set(pusher, { x: i * 0.1, y: 0, z: 0 });
      s.physics.step(s.ecs, DT);
    }
    expect(position(s.ecs, pusher).x).toBeCloseTo(6, 3);
    expect(position(s.ecs, ball).x).toBeGreaterThan(5);
  });

  it('turns a kinematic-position body through Rotation3DDef, pushing what it meets', () => {
    const s = setup(noGravity);
    const paddle = spawn(s.ecs, {
      body: { type: 'kinematic-position' },
      collider: { shape: { d: 1, h: 1, kind: 'box', w: 6 } },
      rotation: { w: 1, x: 0, y: 0, z: 0 },
    });
    const ball = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { shape: { kind: 'sphere', radius: 0.4 } }, x: 2.5, y: 1.5 });
    for (let i = 1; i <= 30; i++) {
      s.ecs.getStore(Rotation3DDef).set(paddle, quatFromAxisAngle(Z, i * 0.03));
      s.physics.step(s.ecs, DT);
    }
    expectQuat(s.ecs.getStore(Rotation3DDef).get(paddle)!, quatFromAxisAngle(Z, 0.9), 3);
    expect(position(s.ecs, ball).y).toBeGreaterThan(1.5);
  });

  it('takes an edited BodyVelocity3DDef, and a kinematic-velocity body follows it', () => {
    const s = setup(noGravity);
    const free = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {} });
    const driven = spawn(s.ecs, { body: { type: 'kinematic-velocity' }, collider: unitBox, velocity: { vx: 0 }, y: 20 });
    run(s, 2);
    s.ecs.getStore(BodyVelocity3DDef).set(free, { angularX: 0, angularY: 0, angularZ: 0, vx: 6, vy: 0, vz: 3 });
    s.ecs.getStore(BodyVelocity3DDef).set(driven, { angularX: 0, angularY: 0, angularZ: 0, vx: 12, vy: 0, vz: -6 });
    run(s, 60);
    expect(position(s.ecs, free).x).toBeCloseTo(6, 1);
    expect(position(s.ecs, free).z).toBeCloseTo(3, 1);
    expect(position(s.ecs, driven).x).toBeCloseTo(12, 1);
    expect(position(s.ecs, driven).z).toBeCloseTo(-6, 1);
  });

  it('pushes nothing when nothing was edited, f32 rounding of the position included', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: quatFromAxisAngle(Y, 0.1), velocity: {}, x: 0.1, y: 0.7, z: 0.3 });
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

describe('rapierPhysics3D: rotation (AC3)', () => {
  it('builds a body at the orientation of Rotation3DDef, on any axis', () => {
    const s = setup(noGravity);
    const around = quatFromAxisAngle({ x: 1, y: 2, z: 3 }, 1.1);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: around });
    s.physics.step(s.ecs, DT);
    expectQuat(s.physics.body(id)!.rotation(), around);
  });

  it('turns a body when Rotation3DDef is set, wherever the body was', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: { w: 1, x: 0, y: 0, z: 0 } });
    run(s, 3);
    const to = quatFromAxisAngle({ x: 0, y: 1, z: 1 }, 0.8);
    s.ecs.getStore(Rotation3DDef).set(id, { ...to });
    s.physics.step(s.ecs, DT);
    expectQuat(s.physics.body(id)!.rotation(), to);
  });

  it('hands Rapier a unit quaternion for a non-unit Rotation3DDef, and keeps the turn', () => {
    const s = setup(noGravity);
    const unit = quatFromAxisAngle(Y, 0.9);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: { w: unit.w * 5, x: unit.x * 5, y: unit.y * 5, z: unit.z * 5 } });
    s.physics.step(s.ecs, DT);
    expectQuat(s.physics.body(id)!.rotation(), unit);
    const edited = quatFromAxisAngle(X, 0.6);
    s.ecs.getStore(Rotation3DDef).set(id, { w: edited.w * 0.25, x: edited.x * 0.25, y: edited.y * 0.25, z: edited.z * 0.25 });
    s.physics.step(s.ecs, DT);
    expectQuat(s.physics.body(id)!.rotation(), edited);
  });

  it('counts an all-zero Rotation3DDef as the identity', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: { w: 0, x: 0, y: 0, z: 0 } });
    s.physics.step(s.ecs, DT);
    expectQuat(s.physics.body(id)!.rotation(), { w: 1, x: 0, y: 0, z: 0 });
    s.ecs.getStore(Rotation3DDef).set(id, quatFromAxisAngle(Z, 0.5));
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(Rotation3DDef).set(id, { w: 0, x: 0, y: 0, z: 0 });
    s.physics.step(s.ecs, DT);
    expectQuat(s.physics.body(id)!.rotation(), { w: 1, x: 0, y: 0, z: 0 });
  });

  it('writes Rapier\'s unit quaternion back, and never takes it for an edit', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: { w: 1, x: 0, y: 0, z: 0 }, velocity: { angularX: 1, angularY: 2, angularZ: 3 } });
    s.physics.step(s.ecs, DT);
    const setRotation = vi.spyOn(s.physics.body(id)!, 'setRotation');
    run(s, 20);
    const stored = s.ecs.getStore(Rotation3DDef).get(id)!;
    expect(Math.hypot(stored.w, stored.x, stored.y, stored.z)).toBeCloseTo(1, 6);
    expectQuat(stored, s.physics.body(id)!.rotation(), 6);
    expect(setRotation).not.toHaveBeenCalled();
  });

  it('does not take a non-unit Rotation3DDef that was not written back for an edit', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'fixed' }, collider: unitBox, rotation: { w: 0, x: 0, y: 4, z: 0 } });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    expectQuat(body.rotation(), { w: 0, x: 0, y: 1, z: 0 });
    const setRotation = vi.spyOn(body, 'setRotation');
    run(s, 10);
    expect(setRotation).not.toHaveBeenCalled();
    expect(s.ecs.getStore(Rotation3DDef).get(id)).toEqual({ w: 0, x: 0, y: 4, z: 0 });
  });

  it('turns a kinematic-position body by a non-unit Rotation3DDef through a unit quaternion', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'kinematic-position' }, collider: unitBox, rotation: { w: 1, x: 0, y: 0, z: 0 } });
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(Rotation3DDef).set(id, { w: 3, x: 0, y: 3, z: 0 });
    s.physics.step(s.ecs, DT);
    expectQuat(s.physics.body(id)!.rotation(), quatFromAxisAngle(Y, Math.PI / 2));
  });

  it('places a body-less collider by a non-unit entity rotation through a unit quaternion', () => {
    const s = setup();
    const id = spawn(s.ecs, {
      collider: { offset: { x: 2, y: 0, z: 0 }, shape: { kind: 'sphere', radius: 1 } },
      rotation: { w: 7, x: 0, y: 0, z: 7 },
    });
    s.physics.step(s.ecs, DT);
    const t = s.physics.collider(id)!.translation();
    expect(t.x).toBeCloseTo(0, 4);
    expect(t.y).toBeCloseTo(2, 4);
  });

  it('keeps a body that falls and turns from reading its own turn back as an edit', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: quatFromAxisAngle(X, 0.3), velocity: { angularZ: 1 }, y: 50 });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    const setRotation = vi.spyOn(body, 'setRotation');
    const setAngvel = vi.spyOn(body, 'setAngvel');
    run(s, 60);
    expect(setRotation).not.toHaveBeenCalled();
    expect(setAngvel).not.toHaveBeenCalled();
  });
});

describe('rapierPhysics3D: locks per axis', () => {
  // A lock stops what the solver does to an axis (gravity, contacts, impulses); it does not cancel a velocity already set.
  it('locks translation along the axes lockX, lockY and lockZ name', () => {
    const s = setup({ gravity: { x: 4, y: -9.81, z: 6 } });
    const id = spawn(s.ecs, { body: { lockX: true, lockZ: true, type: 'dynamic' }, collider: unitBox, y: 50 });
    run(s, 30);
    const at = position(s.ecs, id);
    expect(at.x).toBe(0);
    expect(at.z).toBe(0);
    expect(at.y).toBeLessThan(49);
  });

  it('locks the rotation axes lockRotationX, lockRotationY and lockRotationZ name, one each', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { lockRotationX: true, lockRotationZ: true, type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    s.physics.body(id)!.applyTorqueImpulse({ x: 1, y: 1, z: 1 }, true);
    run(s, 10);
    const w = s.physics.body(id)!.angvel();
    expect(w.x).toBe(0);
    expect(w.z).toBe(0);
    expect(w.y).toBeGreaterThan(1);
  });

  it('locks all three rotation axes with lockRotation', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { lockRotation: true, type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    s.physics.body(id)!.applyTorqueImpulse({ x: 1, y: 1, z: 1 }, true);
    run(s, 10);
    expect(s.physics.body(id)!.angvel()).toEqual({ x: 0, y: 0, z: 0 });
    expectQuat(s.physics.body(id)!.rotation(), { w: 1, x: 0, y: 0, z: 0 });
  });

  it('applies a rotation lock added to a body that already runs, and lifts it again', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(RigidBody3DDef).set(id, { lockRotationY: true, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    s.physics.body(id)!.applyTorqueImpulse({ x: 0, y: 1, z: 0 }, true);
    run(s, 10);
    expect(s.physics.body(id)!.angvel().y).toBe(0);
    s.ecs.getStore(RigidBody3DDef).set(id, { type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    s.physics.body(id)!.applyTorqueImpulse({ x: 0, y: 1, z: 0 }, true);
    run(s, 10);
    expect(s.physics.body(id)!.angvel().y).toBeGreaterThan(0.1);
  });

  it('applies a lock added to a body that already runs, and lifts it again', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: {}, y: 50 });
    run(s, 2);
    s.ecs.getStore(RigidBody3DDef).set(id, { lockY: true, type: 'dynamic' });
    s.ecs.getStore(BodyVelocity3DDef).get(id)!.vy = 0;
    s.physics.step(s.ecs, DT);
    const y = position(s.ecs, id).y;
    run(s, 30);
    expect(position(s.ecs, id).y).toBeCloseTo(y, 3);
    s.ecs.getStore(RigidBody3DDef).set(id, { type: 'dynamic' });
    run(s, 30);
    expect(position(s.ecs, id).y).toBeLessThan(y - 1);
  });
});

describe('rapierPhysics3D: parent colliders before the step reads them', () => {
  it('builds no collider for a parent collider without a body, until it gets a body of its own', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'dynamic' } });
    const id = spawn(s.ecs, { collider: { ...unitBox, parent } });
    run(s, 2);
    expect(s.physics.collider(id)).toBeUndefined();
    s.ecs.getStore(RigidBody3DDef).set(id, { type: 'dynamic' });
    run(s, 2);
    expect(s.physics.collider(id)).toBeDefined();
  });

  it('warns once, and builds the collider on its own body, when a collider with a body has a parent', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'dynamic' } });
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...unitBox, parent } });
    run(s, 3);
    expect(s.physics.collider(id)).toBeDefined();
    expect(s.physics.collider(id)!.parent()).toBe(s.physics.body(id));
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('rapierPhysics3D: component changes', () => {
  it('updates a body in place when RigidBody3DDef changes, keeping its colliders', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    s.physics.step(s.ecs, DT);
    const body = s.physics.body(id)!;
    const collider = s.physics.collider(id)!;
    s.ecs.getStore(RigidBody3DDef).set(id, { gravityScale: 0, linearDamping: 2, lockRotation: true, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)).toBe(body);
    expect(s.physics.collider(id)).toBe(collider);
    expect(body.gravityScale()).toBe(0);
    expect(body.linearDamping()).toBe(2);
    s.ecs.getStore(RigidBody3DDef).set(id, { type: 'fixed' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)).toBe(body);
    expect(body.isFixed()).toBe(true);
  });

  it('rebuilds the body when canSleep changes, keeping the collider attached and the motion', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { vx: 4, vz: 2 } });
    s.physics.step(s.ecs, DT);
    const before = s.physics.body(id)!;
    s.ecs.getStore(BodyVelocity3DDef).get(id)!.vx = 4;
    s.ecs.getStore(RigidBody3DDef).set(id, { canSleep: false, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    const after = s.physics.body(id)!;
    expect(after).not.toBe(before);
    expect(s.physics.world.bodies.len()).toBe(1);
    expect(s.physics.world.colliders.len()).toBe(1);
    expect(s.physics.collider(id)!.parent()!.handle).toBe(after.handle);
    expect(after.linvel().x).toBeCloseTo(4, 3);
    expect(after.linvel().z).toBeCloseTo(2, 3);
  });

  it('rebuilds the collider when Collider3DDef changes', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { shape: { kind: 'sphere', radius: 1 } } });
    s.physics.step(s.ecs, DT);
    const before = s.physics.collider(id)!;
    expect(before.radius()).toBe(1);
    s.ecs.getStore(Collider3DDef).set(id, { restitution: 0.9, shape: { kind: 'sphere', radius: 3 } });
    s.physics.step(s.ecs, DT);
    const after = s.physics.collider(id)!;
    expect(after).not.toBe(before);
    expect(after.radius()).toBe(3);
    expect(after.restitution()).toBeCloseTo(0.9, 5);
    expect(s.physics.world.colliders.len()).toBe(1);
  });

  it('turns the collider into a fixed, body-less one when RigidBody3DDef goes', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, x: 5, y: 6, z: 7 });
    s.physics.step(s.ecs, DT);
    s.ecs.getStore(RigidBody3DDef).delete(id);
    s.ecs.getStore(Position3DDef).set(id, { x: 5, y: 6, z: 7 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)).toBeUndefined();
    expect(s.physics.world.bodies.len()).toBe(0);
    const collider = s.physics.collider(id)!;
    expect(collider.parent()).toBeNull();
    expect(collider.translation()).toEqual({ x: 5, y: 6, z: 7 });
  });

  it('removes the Rapier objects when a component or the entity goes', () => {
    const s = setup();
    const a = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, x: 5 });
    const c = spawn(s.ecs, { collider: unitBox, x: 10 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.colliders.len()).toBe(3);
    s.ecs.getStore(Collider3DDef).delete(a);
    s.ecs.destroyEntity(b);
    s.ecs.getStore(Position3DDef).delete(c);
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

describe('rapierPhysics3D: lifecycle', () => {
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
