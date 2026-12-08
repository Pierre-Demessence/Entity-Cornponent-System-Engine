import type { ImpulseJoint } from '@dimforge/rapier2d-compat';

import type { Setup } from './physics-test-utils';
import type { RapierPhysicsOptions } from './rapier-physics';

import * as RAPIER from '@dimforge/rapier2d-compat';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { eid } from '#test-utils';

import { PositionDef } from '../transform';
import { JointDef, RigidBodyDef } from './index';
import { setup as baseSetup, DT, noGravity, position, run, spawn, spawnJoint, unitBox } from './physics-test-utils';

beforeAll(async () => {
  await RAPIER.init();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(options?: RapierPhysicsOptions): Setup<typeof RAPIER> {
  return baseSetup(RAPIER, options);
}

const ball = { shape: { kind: 'circle', radius: 0.5 } } as const;
const origin = { x: 0, y: 0 };

describe('rapierPhysics: joints (AC6)', () => {
  it('keeps a revolute pendulum within 1 % of its length over 10 s', () => {
    const s = setup();
    const pivot = spawn(s.ecs, { body: { type: 'fixed' } });
    const bob = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 5 });
    spawnJoint(s.ecs, { a: pivot, anchorA: origin, anchorB: { x: -5, y: 0 }, b: bob, kind: 'revolute' });
    let worst = 0;
    for (let i = 0; i < 600; i++) {
      s.physics.step(s.ecs, DT);
      const p = position(s.ecs, bob);
      worst = Math.max(worst, Math.abs(Math.hypot(p.x, p.y) - 5));
    }
    expect(worst).toBeLessThan(0.05);
    // It really swung, rather than sitting still.
    expect(position(s.ecs, bob).y).toBeGreaterThan(0.5);
  });

  it('welds a fixed joint: the body hangs where it was put', () => {
    const s = setup();
    const a = spawn(s.ecs, { body: { type: 'fixed' }, collider: unitBox });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, x: 1 });
    spawnJoint(s.ecs, { a, anchorA: { x: 0.5, y: 0 }, anchorB: { x: -0.5, y: 0 }, b, kind: 'fixed' });
    run(s, 120);
    expect(position(s.ecs, b).x).toBeCloseTo(1, 1);
    expect(position(s.ecs, b).y).toBeCloseTo(0, 1);
  });

  it('holds the angle of a fixed joint between the two bodies', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' }, collider: unitBox });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, x: 3 });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: { x: -3, y: 0 }, angle: Math.PI / 2, b, kind: 'fixed' });
    run(s, 60);
    expect(s.physics.body(b)!.rotation()).toBeCloseTo(Math.PI / 2, 2);
  });

  it('slides a prismatic joint along its axis up to its limit', () => {
    const s = setup();
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, velocity: { vx: 10 } });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, axis: { x: 1, y: 0 }, b, kind: 'prismatic', limits: [0, 3] });
    run(s, 120);
    expect(position(s.ecs, b).x).toBeCloseTo(3, 1);
    expect(position(s.ecs, b).y).toBeCloseTo(0, 2);
  });

  it('stops a revolute joint at its limits', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { angular: 5 } });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute', limits: [-0.5, 0.5] });
    run(s, 90);
    expect(s.physics.body(b)!.rotation()).toBeCloseTo(0.5, 1);
  });

  it('drives a revolute joint with a velocity motor', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute', motor: { damping: 100, stiffness: 0, velocity: 2 } });
    run(s, 60);
    expect(s.physics.body(b)!.angvel()).toBeCloseTo(2, 1);
  });

  it('drives a prismatic joint to a target position with a position motor', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    spawnJoint(s.ecs, {
      a,
      anchorA: origin,
      anchorB: origin,
      axis: { x: 0, y: 1 },
      b,
      kind: 'prismatic',
      motor: { damping: 40, stiffness: 200, target: 2 },
    });
    run(s, 240);
    expect(position(s.ecs, b).y).toBeCloseTo(2, 1);
  });

  it('keeps a rope no longer than its length', () => {
    const s = setup();
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 2 });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'rope', length: 3 });
    let farthest = 0;
    for (let i = 0; i < 300; i++) {
      s.physics.step(s.ecs, DT);
      const p = position(s.ecs, b);
      farthest = Math.max(farthest, Math.hypot(p.x, p.y));
    }
    expect(farthest).toBeLessThan(3.1);
    expect(farthest).toBeGreaterThan(2.9);
  });

  it('settles a spring at its rest length', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 5 });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, damping: 12, kind: 'spring', restLength: 2, stiffness: 50 });
    run(s, 600);
    expect(position(s.ecs, b).x).toBeCloseTo(2, 1);
  });

  it('lets the two bodies pass through each other unless contactsEnabled is set', () => {
    const settle = (contactsEnabled: boolean | undefined): number => {
      const s = setup(noGravity);
      const a = spawn(s.ecs, { body: { type: 'fixed' }, collider: unitBox });
      const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, x: 0.4 });
      spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, contactsEnabled, kind: 'rope', length: 5 });
      run(s, 60);
      return position(s.ecs, b).x;
    };
    expect(settle(undefined)).toBeCloseTo(0.4, 2);
    expect(settle(true)).toBeGreaterThan(0.9);
  });

  it('waits for an endpoint that has no body yet, and joins the step it gets one', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { collider: unitBox, x: 2 });
    const joint = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'rope', length: 3 });
    run(s, 2);
    expect(s.physics.joint(joint)).toBeUndefined();
    expect(s.physics.world.impulseJoints.len()).toBe(0);
    s.ecs.getStore(RigidBodyDef).set(b, { type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.joint(joint)).toBeDefined();
    expect(s.physics.world.impulseJoints.len()).toBe(1);
  });

  it('links a joint spawned in the same step as its bodies', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    const joint = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.joint(joint)).toBeDefined();
  });

  it('has no joint while an endpoint is dead, and drops it when one dies', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    const gone = spawn(s.ecs, { body: { type: 'dynamic' } });
    s.ecs.destroyEntity(gone);
    const alive = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute' });
    const dead = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b: gone, kind: 'revolute' });
    const never = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b: eid(99), kind: 'revolute' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.joint(alive)).toBeDefined();
    expect(s.physics.joint(dead)).toBeUndefined();
    expect(s.physics.joint(never)).toBeUndefined();
    expect(s.physics.world.impulseJoints.len()).toBe(1);
    s.ecs.destroyEntity(b);
    s.physics.step(s.ecs, DT);
    expect(s.physics.joint(alive)).toBeUndefined();
    expect(s.physics.world.impulseJoints.len()).toBe(0);
  });

  it('removes the joint when its entity goes', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    const joint = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute' });
    s.physics.step(s.ecs, DT);
    s.ecs.destroyEntity(joint);
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.impulseJoints.len()).toBe(0);
    expect(s.physics.body(b)).toBeDefined();
  });

  it('rebuilds the joint when its JointDef changes', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 2 });
    const joint = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'rope', length: 3 });
    s.physics.step(s.ecs, DT);
    const before = s.physics.joint(joint);
    s.ecs.getStore(JointDef).set(joint, { a, anchorA: origin, anchorB: origin, b, kind: 'rope', length: 1 });
    run(s, 60);
    expect(s.physics.joint(joint)).not.toBe(before);
    expect(s.physics.world.impulseJoints.len()).toBe(1);
    expect(Math.hypot(position(s.ecs, b).x, position(s.ecs, b).y)).toBeLessThan(1.1);
  });

  it('recreates the joint when a body is rebuilt', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 2 });
    const joint = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'rope', length: 3 });
    s.physics.step(s.ecs, DT);
    const before = s.physics.joint(joint);
    s.ecs.getStore(RigidBodyDef).set(b, { canSleep: false, type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    const after = s.physics.joint(joint)!;
    expect(after).not.toBe(before);
    expect((after as ImpulseJoint).body2().handle).toBe(s.physics.body(b)!.handle);
    expect(s.physics.world.impulseJoints.len()).toBe(1);
  });

  it('links bodies with the reduced-coordinate solver when multibody is set', () => {
    const s = setup();
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 2 });
    const c = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 4 });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: { x: -2, y: 0 }, b, kind: 'revolute', multibody: true });
    spawnJoint(s.ecs, { a: b, anchorA: { x: 1, y: 0 }, anchorB: { x: -1, y: 0 }, b: c, kind: 'revolute', multibody: true });
    run(s, 60);
    expect(s.physics.world.multibodyJoints.len()).toBe(2);
    expect(s.physics.world.impulseJoints.len()).toBe(0);
  });

  it('skips a multibody joint Rapier refuses, with one warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 2 });
    const c = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 4 });
    const link = (from: typeof a, to: typeof a): void => {
      spawnJoint(s.ecs, { a: from, anchorA: origin, anchorB: origin, b: to, kind: 'revolute', multibody: true });
    };
    link(a, b);
    link(b, c);
    link(c, a);
    expect(() => run(s, 30)).not.toThrow();
    expect(s.physics.world.multibodyJoints.len()).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('skips a multibody joint whose second body already hangs from another, before Rapier panics', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 2 });
    const c = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 4 });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b: c, kind: 'revolute', multibody: true });
    spawnJoint(s.ecs, { a: b, anchorA: origin, anchorB: origin, b: c, kind: 'revolute', multibody: true });
    expect(() => run(s, 30)).not.toThrow();
    expect(s.physics.world.multibodyJoints.len()).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('joins two multibody chains into one', () => {
    const s = setup(noGravity);
    const [a, b, c, d] = [0, 1, 2, 3].map(i => spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: i * 2 }));
    for (const [from, to] of [[a!, b!], [c!, d!], [b!, c!]] as const)
      spawnJoint(s.ecs, { a: from, anchorA: origin, anchorB: origin, b: to, kind: 'revolute', multibody: true });
    expect(() => run(s, 30)).not.toThrow();
    expect(s.physics.world.multibodyJoints.len()).toBe(3);
  });

  it('stops a multibody prismatic joint at its limit', () => {
    const s = setup({ gravity: { x: 20, y: 0 } });
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, axis: { x: 1, y: 0 }, b, kind: 'prismatic', limits: [-1, 1], multibody: true });
    run(s, 200);
    expect(s.physics.world.multibodyJoints.len()).toBe(1);
    expect(position(s.ecs, b).x).toBeCloseTo(1, 1);
  });

  it('warns once that a multibody joint takes no revolute limits or motor, and still builds it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 2 });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: { x: -2, y: 0 }, b, kind: 'revolute', limits: [-1, 1], motor: { damping: 1, stiffness: 0, velocity: 1 }, multibody: true });
    run(s, 10);
    expect(s.physics.world.multibodyJoints.len()).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/limits and motor/);
  });

  it('retries a refused multibody joint once the joint that blocked it is gone', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 2 });
    const c = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 4 });
    const first = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b: c, kind: 'revolute', multibody: true });
    const second = spawnJoint(s.ecs, { a: b, anchorA: origin, anchorB: origin, b: c, kind: 'revolute', multibody: true });
    run(s, 5);
    expect(s.physics.joint(second)).toBeUndefined();
    s.ecs.destroyEntity(first);
    run(s, 5);
    expect(s.physics.joint(second)).toBeDefined();
    expect(s.physics.world.multibodyJoints.len()).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('removes a multibody joint when its entity goes', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 2 });
    const joint = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute', multibody: true });
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.multibodyJoints.len()).toBe(1);
    s.ecs.destroyEntity(joint);
    expect(() => run(s, 3)).not.toThrow();
    expect(s.physics.world.multibodyJoints.len()).toBe(0);
  });

  it('switches a joint between the impulse and the multibody solver when multibody is edited', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 2 });
    const joint = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.world.impulseJoints.len()).toBe(1);
    s.ecs.getStore(JointDef).set(joint, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute', multibody: true });
    run(s, 3);
    expect(s.physics.world.impulseJoints.len()).toBe(0);
    expect(s.physics.world.multibodyJoints.len()).toBe(1);
    s.ecs.getStore(JointDef).set(joint, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute' });
    run(s, 3);
    expect(s.physics.world.impulseJoints.len()).toBe(1);
    expect(s.physics.world.multibodyJoints.len()).toBe(0);
  });

  it('survives removing or rebuilding the middle body of a multibody chain', () => {
    const s = setup(noGravity);
    const [a, b, c] = [0, 1, 2].map(i => spawn(s.ecs, { body: { type: i === 0 ? 'fixed' : 'dynamic' }, collider: ball, x: i * 2 }));
    spawnJoint(s.ecs, { a: a!, anchorA: origin, anchorB: origin, b: b!, kind: 'revolute', multibody: true });
    spawnJoint(s.ecs, { a: b!, anchorA: origin, anchorB: origin, b: c!, kind: 'revolute', multibody: true });
    run(s, 3);
    s.ecs.getStore(RigidBodyDef).set(b!, { canSleep: false, type: 'dynamic' });
    expect(() => run(s, 3)).not.toThrow();
    expect(s.physics.world.multibodyJoints.len()).toBe(2);
    s.ecs.destroyEntity(b!);
    expect(() => run(s, 3)).not.toThrow();
    expect(s.physics.world.multibodyJoints.len()).toBe(0);
  });

  it('does not link a joint to a new entity that reuses a dead endpoint index', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball });
    spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute' });
    s.physics.step(s.ecs, DT);
    s.ecs.destroyEntity(b);
    const reused = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 5 });
    run(s, 3);
    expect(reused).not.toBe(b);
    expect(s.physics.world.impulseJoints.len()).toBe(0);
  });

  it('is typed from the caller\'s Rapier build', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'fixed' } });
    const b = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    const joint = spawnJoint(s.ecs, { a, anchorA: origin, anchorB: origin, b, kind: 'revolute', limits: [-1, 1] });
    s.physics.step(s.ecs, DT);
    const rapierJoint = s.physics.joint(joint)!;
    expect((rapierJoint as ImpulseJoint).body1().handle).toBe(s.physics.body(a)!.handle);
    expect(s.ecs.getStore(PositionDef).has(joint)).toBe(false);
  });
});
