import type { EntityId } from '#index';
import type { Quat } from '../math';
import type { Collider3D, ContactForce3D, PhysicsEvent3D } from './index';
import type { Setup } from './physics-test-utils';
import type { RapierPhysics3DOptions } from './rapier-physics';

import * as RAPIER from '@dimforge/rapier3d-compat';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { quatFromAxisAngle, quatMul, quatRotate } from '../math';
import { Position3DDef, Rotation3DDef } from '../transform-3d';
import { Collider3DDef, ExternalForce3DDef, ExternalImpulse3DDef, RigidBody3DDef } from './index';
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

/** A setup whose events land in the returned array. */
function listening(options?: RapierPhysics3DOptions): Setup<typeof RAPIER> & { events: PhysicsEvent3D[] } {
  const events: PhysicsEvent3D[] = [];
  return { ...setup({ ...options, events: { emit: e => events.push(e) } }), events };
}

const ball = { shape: { kind: 'sphere', radius: 0.5 } } as const;
/** A 20 × 20 slab; spawned at y = -0.5 its top is at y = 0. */
const groundShape = { d: 20, h: 1, kind: 'box', w: 20 } as const;
const IDENTITY: Quat = { w: 1, x: 0, y: 0, z: 0 };

function pairOf(event: { a: EntityId; b: EntityId }): Set<EntityId> {
  return new Set([event.a, event.b]);
}

describe('rapierPhysics3D: events (AC7)', () => {
  it('emits CollisionStarted when a ball lands, and CollisionEnded when it is lifted away', () => {
    const s = listening();
    const ground = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: groundShape }, y: -0.5 });
    const dropped = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, collisionEvents: true }, y: 3 });
    run(s, 60);
    const started = s.events.filter(e => e.type === 'CollisionStarted');
    expect(started).toHaveLength(1);
    expect(pairOf(started[0]!)).toEqual(new Set([ground, dropped]));
    expect(started[0]).toMatchObject({ sensor: false });
    s.ecs.getStore(Position3DDef).set(dropped, { x: 0, y: 6, z: 0 });
    run(s, 3);
    const ended = s.events.filter(e => e.type === 'CollisionEnded');
    expect(ended).toHaveLength(1);
    expect(pairOf(ended[0]!)).toEqual(new Set([ground, dropped]));
  });

  it('flags sensor events', () => {
    const s = listening(noGravity);
    const zone = spawn(s.ecs, { body: { type: 'fixed' }, collider: { collisionEvents: true, sensor: true, shape: { d: 4, h: 2, kind: 'box', w: 4 } } });
    const mover = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, velocity: { vx: 5 }, x: -4 });
    run(s, 120);
    const kinds = s.events.map(e => e.type);
    expect(kinds).toEqual(['CollisionStarted', 'CollisionEnded']);
    for (const event of s.events)
      expect(event).toMatchObject({ sensor: true });
    expect(pairOf(s.events[0] as ContactForce3D)).toEqual(new Set([zone, mover]));
  });

  it('emits nothing for colliders without collisionEvents', () => {
    const s = listening();
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: groundShape }, y: -0.5 });
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, y: 3 });
    run(s, 60);
    expect(s.events).toEqual([]);
  });

  it('emits ContactForce above the threshold, with the force and its direction', () => {
    const s = listening();
    const ground = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: groundShape }, y: -0.5 });
    const dropped = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, contactForceThreshold: 1 }, y: 3 });
    run(s, 90);
    const forces = s.events.filter((e): e is ContactForce3D => e.type === 'ContactForce');
    expect(forces.length).toBeGreaterThan(0);
    const resting = forces.at(-1)!;
    expect(pairOf(resting)).toEqual(new Set([ground, dropped]));
    expect(resting.totalForceMagnitude).toBeGreaterThan(1);
    expect(resting.maxForceMagnitude).toBeGreaterThan(1);
    expect(Math.hypot(resting.totalForce.x, resting.totalForce.y, resting.totalForce.z)).toBeCloseTo(resting.totalForceMagnitude, 3);
    expect(Math.hypot(resting.maxForceDirection.x, resting.maxForceDirection.y, resting.maxForceDirection.z)).toBeCloseTo(1, 3);
  });

  it('emits no ContactForce below the threshold', () => {
    const s = listening();
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: groundShape }, y: -0.5 });
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, contactForceThreshold: 1e6 }, y: 3 });
    run(s, 90);
    expect(s.events).toEqual([]);
  });

  it('drops the events of a collider that was removed', () => {
    // A Rapier whose queue also counts what it hands the module, to show the drop is the module's.
    const handedOver: boolean[] = [];
    class CountingQueue extends RAPIER.EventQueue {
      override drainCollisionEvents(visit: (a: number, b: number, started: boolean) => void): void {
        super.drainCollisionEvents((a, b, started) => {
          handedOver.push(started);
          visit(a, b, started);
        });
      }
    }
    const events: PhysicsEvent3D[] = [];
    const s = baseSetup({ ...RAPIER, EventQueue: CountingQueue }, { events: { emit: e => events.push(e) } });
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: groundShape }, y: -0.5 });
    const dropped = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, collisionEvents: true }, y: 3 });
    run(s, 60);
    const emitted = events.length;
    const seen = handedOver.length;
    s.ecs.destroyEntity(dropped);
    expect(() => run(s, 5)).not.toThrow();
    expect(handedOver.length).toBeGreaterThan(seen);
    expect(events).toHaveLength(emitted);
  });

  it('does not close the old pair when a collider is rebuilt: the new collider starts one', () => {
    const s = listening();
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: groundShape }, y: -0.5 });
    const resting = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, collisionEvents: true }, y: 3 });
    run(s, 60);
    s.ecs.getStore(Collider3DDef).set(resting, { ...ball, collisionEvents: true, friction: 0.1 });
    run(s, 5);
    expect(s.events.map(e => e.type)).toEqual(['CollisionStarted', 'CollisionStarted']);
  });

  it('sends every event of a step even when the sink throws on one, then rethrows', () => {
    const seen: PhysicsEvent3D[] = [];
    const s = setup({
      events: {
        emit: (e) => {
          seen.push(e);
          throw new Error('sink');
        },
      },
    });
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { collisionEvents: true, shape: groundShape }, y: -0.5 });
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, collisionEvents: true }, y: 1.2 });
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, collisionEvents: true }, x: 3, y: 1.2 });
    expect(() => run(s, 30)).toThrow('sink');
    expect(seen).toHaveLength(2);
  });

  it('builds no event machinery without a sink', () => {
    const s = setup();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, collisionEvents: true, contactForceThreshold: 1 } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)!.activeEvents()).toBe(0);
  });

  it('asks Rapier for the events a collider wants when there is a sink', () => {
    const s = listening();
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, collisionEvents: true, contactForceThreshold: 3 } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.collider(id)!.activeEvents()).toBe(RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
    expect(s.physics.collider(id)!.contactForceEventThreshold()).toBe(3);
  });

  it('keeps emitting after reset()', () => {
    const s = listening();
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: groundShape }, y: -0.5 });
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, collisionEvents: true }, y: 3 });
    run(s, 60);
    s.physics.reset();
    s.events.length = 0;
    run(s, 60);
    expect(s.events.some(e => e.type === 'CollisionStarted')).toBe(true);
  });
});

describe('rapierPhysics3D: parent colliders (AC8)', () => {
  /** A collider-only entity riding `parent`'s body. */
  function rider(s: Setup<typeof RAPIER>, parent: EntityId, extra: Partial<Collider3D> = {}, at = { x: 0, y: 0, z: 0 }): EntityId {
    const id = s.ecs.createEntity();
    s.ecs.getStore(Position3DDef).set(id, at);
    s.ecs.getStore(Collider3DDef).set(id, { offset: { x: 2, y: 0, z: 0 }, parent, shape: ball.shape, ...extra });
    return id;
  }

  it('attaches the collider to the parent body at its offset, and writes the entity pose each step', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, velocity: { vx: 3 } });
    const child = rider(s, parent);
    run(s, 30);
    const body = s.physics.body(parent)!;
    expect(s.physics.collider(child)!.parent()!.handle).toBe(body.handle);
    expect(position(s.ecs, child).x).toBeCloseTo(body.translation().x + 2, 3);
    expect(position(s.ecs, child).y).toBeCloseTo(body.translation().y, 3);
    expect(position(s.ecs, child).z).toBeCloseTo(body.translation().z, 3);
  });

  it('turns the offset with the parent body', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: IDENTITY, velocity: { angularY: 1 } });
    const child = rider(s, parent);
    run(s, 60);
    const body = s.physics.body(parent)!;
    expect(body.rotation().y).toBeGreaterThan(0.2);
    // The collider adds mass off-centre, so the body turns about its centre of mass; the offset is still relative to the body's origin.
    const turned = quatRotate(body.rotation(), { x: 2, y: 0, z: 0 });
    expect(position(s.ecs, child).x).toBeCloseTo(body.translation().x + turned.x, 3);
    expect(position(s.ecs, child).y).toBeCloseTo(body.translation().y + turned.y, 3);
    expect(position(s.ecs, child).z).toBeCloseTo(body.translation().z + turned.z, 3);
  });

  it('writes the collider rotation into Rotation3DDef when the entity has one', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, rotation: IDENTITY, velocity: { angularY: 1 } });
    const offsetTurn = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, 0.5);
    const child = rider(s, parent, { offset: { rotation: offsetTurn, x: 2, y: 0, z: 0 } });
    s.ecs.getStore(Rotation3DDef).set(child, { ...IDENTITY });
    run(s, 30);
    const expected = quatMul(s.physics.body(parent)!.rotation(), offsetTurn);
    const written = s.ecs.getStore(Rotation3DDef).get(child)!;
    expect(written.w).toBeCloseTo(expected.w, 3);
    expect(written.x).toBeCloseTo(expected.x, 3);
    expect(written.y).toBeCloseTo(expected.y, 3);
    expect(written.z).toBeCloseTo(expected.z, 3);
  });

  it('normalises a non-unit offset rotation before Rapier sees it', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'fixed' } });
    const turn = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, 0.5);
    const child = rider(s, parent, { offset: { rotation: { w: turn.w * 3, x: turn.x * 3, y: turn.y * 3, z: turn.z * 3 }, x: 2, y: 0, z: 0 } });
    run(s, 2);
    const q = s.physics.collider(child)!.rotation();
    expect(q.w).toBeCloseTo(turn.w, 5);
    expect(q.y).toBeCloseTo(turn.y, 5);
  });

  it('puts an edit of the entity pose back, even while nothing moves', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'fixed' }, x: 5 });
    const child = rider(s, parent);
    run(s, 3);
    expect(position(s.ecs, child).x).toBeCloseTo(7, 3);
    s.ecs.getStore(Position3DDef).set(child, { x: 100, y: 100, z: 100 });
    s.physics.step(s.ecs, DT);
    expect(position(s.ecs, child)).toEqual({ x: 7, y: 0, z: 0 });
    expect(s.physics.collider(child)!.translation().x).toBeCloseTo(7, 3);
  });

  it('carries its own entity id in events', () => {
    const s = listening();
    const platform = spawn(s.ecs, { body: { type: 'fixed' }, y: -0.5 });
    const top = rider(s, platform, { collisionEvents: true, offset: { x: 0, y: 0, z: 0 }, shape: groundShape });
    const dropped = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, y: 3 });
    run(s, 60);
    const started = s.events.filter(e => e.type === 'CollisionStarted');
    expect(started).toHaveLength(1);
    expect(pairOf(started[0]!)).toEqual(new Set([top, dropped]));
  });

  it('waits unattached while the parent has no body, and attaches when it gets one', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, {});
    const child = rider(s, parent);
    run(s, 3);
    expect(s.physics.collider(child)).toBeUndefined();
    expect(s.physics.world.colliders.len()).toBe(0);
    s.ecs.getStore(RigidBody3DDef).set(parent, { type: 'fixed' });
    run(s, 2);
    expect(s.physics.collider(child)).toBeDefined();
    expect(s.physics.world.colliders.len()).toBe(1);
  });

  it('goes back to waiting when the parent loses its body, and when it is destroyed', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'fixed' } });
    const child = rider(s, parent);
    run(s, 2);
    expect(s.physics.collider(child)).toBeDefined();
    s.ecs.getStore(RigidBody3DDef).delete(parent);
    run(s, 2);
    expect(s.physics.collider(child)).toBeUndefined();
    expect(s.physics.world.colliders.len()).toBe(0);
    s.ecs.getStore(RigidBody3DDef).set(parent, { type: 'fixed' });
    run(s, 2);
    expect(s.physics.collider(child)).toBeDefined();
    s.ecs.destroyEntity(parent);
    expect(() => run(s, 2)).not.toThrow();
    expect(s.physics.collider(child)).toBeUndefined();
    expect(s.physics.world.colliders.len()).toBe(0);
  });

  it('reattaches the collider when the parent body is rebuilt', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    const child = rider(s, parent);
    run(s, 2);
    s.ecs.getStore(RigidBody3DDef).set(parent, { canSleep: false, type: 'dynamic' });
    run(s, 2);
    expect(s.physics.collider(child)!.parent()!.handle).toBe(s.physics.body(parent)!.handle);
    expect(s.physics.world.colliders.len()).toBe(2);
  });

  it('removes the collider with its entity and leaves the parent body alone', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox });
    const child = rider(s, parent);
    run(s, 2);
    s.ecs.destroyEntity(child);
    run(s, 2);
    expect(s.physics.world.colliders.len()).toBe(1);
    expect(s.physics.body(parent)).toBeDefined();
  });

  it('ignores parent on an entity with a body of its own, with one warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup(noGravity);
    const other = spawn(s.ecs, { body: { type: 'fixed' }, x: 50 });
    const own = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { ...ball, parent: other } });
    run(s, 10);
    expect(s.physics.collider(own)!.parent()!.handle).toBe(s.physics.body(own)!.handle);
    expect(warn).toHaveBeenCalledTimes(1);
    s.ecs.getStore(Collider3DDef).set(own, { ...ball, friction: 0.2, parent: other });
    s.ecs.getStore(RigidBody3DDef).set(own, { canSleep: false, type: 'dynamic' });
    run(s, 3);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('stamps no change on a parent collider entity while its parent does not move', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'fixed' }, x: 5 });
    const child = rider(s, parent);
    run(s, 3);
    const tick = s.ecs.getStore(Position3DDef).changedTick(child);
    s.ecs.getStore(Position3DDef).clock.tick += 1;
    run(s, 20);
    expect(s.ecs.getStore(Position3DDef).changedTick(child)).toBe(tick);
  });

  it('keeps a collider waiting when its parent entity is destroyed and the id is recycled', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'fixed' } });
    const child = rider(s, parent);
    run(s, 2);
    s.ecs.destroyEntity(parent);
    const recycled = spawn(s.ecs, { body: { type: 'fixed' }, x: 9 });
    run(s, 2);
    expect(recycled).not.toBe(parent);
    expect(s.physics.collider(child)).toBeUndefined();
  });
});

describe('rapierPhysics3D: forces and impulses (AC9)', () => {
  it('accelerates a body with ExternalForce3DDef on every step', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, force: { x: 10 } });
    run(s, 60);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(10, 0);
    run(s, 60);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(20, 0);
  });

  it('pushes along every axis', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, force: { x: 2, y: -4, z: 6 } });
    run(s, 60);
    const v = s.physics.body(id)!.linvel();
    expect(v.x).toBeCloseTo(2, 0);
    expect(v.y).toBeCloseTo(-4, 0);
    expect(v.z).toBeCloseTo(6, 0);
  });

  it('turns a body with the torque of ExternalForce3DDef', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, force: { torqueY: 5 } });
    run(s, 60);
    expect(s.physics.body(id)!.angvel().y).toBeGreaterThan(25);
    expect(s.physics.body(id)!.angvel().y).toBeLessThan(35);
    expect(s.physics.body(id)!.angvel().x).toBeCloseTo(0, 3);
    expect(s.physics.body(id)!.angvel().z).toBeCloseTo(0, 3);
  });

  it('follows an edited force instead of adding it to the old one', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, force: { x: 10 } });
    run(s, 60);
    s.ecs.getStore(ExternalForce3DDef).set(id, { torqueX: 0, torqueY: 0, torqueZ: 0, x: 0, y: 0, z: 0 });
    run(s, 1);
    const speed = s.physics.body(id)!.linvel().x;
    run(s, 60);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(speed, 3);
  });

  it('stops pushing when the component is removed', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, force: { x: 10 } });
    run(s, 30);
    s.ecs.getStore(ExternalForce3DDef).delete(id);
    run(s, 1);
    const speed = s.physics.body(id)!.linvel().x;
    run(s, 60);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(speed, 3);
  });

  it('does not push a body on the step its force is removed', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, force: { x: 10 } });
    run(s, 30);
    const speed = s.physics.body(id)!.linvel().x;
    s.ecs.getStore(ExternalForce3DDef).delete(id);
    run(s, 1);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(speed, 5);
  });

  it('keeps a body under a weak force awake, so it keeps moving', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, force: { x: 0.02 } });
    run(s, 600);
    expect(s.physics.body(id)!.isSleeping()).toBe(false);
    expect(position(s.ecs, id).x).toBeGreaterThan(0.9);
  });

  it('consumes an impulse on a fixed or kinematic body without effect or error', () => {
    const s = setup(noGravity);
    const fixed = spawn(s.ecs, { body: { type: 'fixed' }, collider: unitBox, impulse: { x: 5 } });
    const kinematic = spawn(s.ecs, { body: { type: 'kinematic-position' }, collider: unitBox, impulse: { x: 5 }, y: 5 });
    expect(() => run(s, 5)).not.toThrow();
    expect(s.ecs.getStore(ExternalImpulse3DDef).has(fixed)).toBe(false);
    expect(s.ecs.getStore(ExternalImpulse3DDef).has(kinematic)).toBe(false);
    expect(position(s.ecs, fixed).x).toBe(0);
    expect(position(s.ecs, kinematic).x).toBe(0);
  });

  it('applies a force again when the body goes from fixed back to dynamic', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, force: { x: 10 } });
    run(s, 10);
    s.ecs.getStore(RigidBody3DDef).set(id, { type: 'fixed' });
    expect(() => run(s, 10)).not.toThrow();
    s.ecs.getStore(RigidBody3DDef).set(id, { type: 'dynamic' });
    s.physics.body(id)!.setLinvel({ x: 0, y: 0, z: 0 }, true);
    s.ecs.getStore(Position3DDef).set(id, { x: 0, y: 0, z: 0 });
    run(s, 60);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(10, 0);
  });

  it('wipes a force added through body(id) on a body that has ExternalForce3DDef', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, force: { x: 0 } });
    s.physics.step(s.ecs, DT);
    s.physics.body(id)!.addForce({ x: 100, y: 0, z: 0 }, true);
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.linvel().x).toBe(0);
  });

  it('applies an impulse once and removes the component', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, impulse: { x: 5 } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(5, 2);
    expect(s.ecs.getStore(ExternalImpulse3DDef).has(id)).toBe(false);
    run(s, 30);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(5, 2);
  });

  it('applies the torque of an impulse', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, impulse: { torqueY: 1 } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.angvel().y).toBeCloseTo(6, 1);
  });

  it('wakes a sleeping body with an impulse', () => {
    const s = setup();
    spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: groundShape }, y: -0.5 });
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, y: 0.5 });
    run(s, 400);
    expect(s.physics.body(id)!.isSleeping()).toBe(true);
    s.ecs.getStore(ExternalImpulse3DDef).set(id, { torqueX: 0, torqueY: 0, torqueZ: 0, x: 0, y: 4, z: 0 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.isSleeping()).toBe(false);
    expect(s.physics.body(id)!.linvel().y).toBeGreaterThan(3);
  });

  it('keeps an impulse for an entity that has no body yet', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { collider: unitBox, impulse: { x: 5 } });
    run(s, 2);
    expect(s.ecs.getStore(ExternalImpulse3DDef).has(id)).toBe(true);
    s.ecs.getStore(RigidBody3DDef).set(id, { type: 'dynamic' });
    s.physics.step(s.ecs, DT);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(5, 2);
    expect(s.ecs.getStore(ExternalImpulse3DDef).has(id)).toBe(false);
  });

  it('takes loads on an entity whose body is rebuilt', () => {
    const s = setup(noGravity);
    const id = spawn(s.ecs, { body: { type: 'dynamic' }, collider: unitBox, force: { x: 10 } });
    run(s, 30);
    s.ecs.getStore(RigidBody3DDef).set(id, { canSleep: false, type: 'dynamic' });
    run(s, 30);
    expect(s.physics.body(id)!.linvel().x).toBeCloseTo(10, 0);
  });
});
