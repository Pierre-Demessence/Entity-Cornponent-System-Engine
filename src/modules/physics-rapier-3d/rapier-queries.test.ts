import type { EntityId } from '#index';
import type { Quat } from '../math';
import type { Setup } from './physics-test-utils';
import type { RapierPhysics3DOptions } from './rapier-physics';

import * as RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { quatFromAxisAngle } from '../math';
import { setup as baseSetup, DT, noGravity, run, spawn } from './physics-test-utils';

beforeAll(async () => {
  await RAPIER.init();
});

function setup(options?: RapierPhysics3DOptions): Setup<typeof RAPIER> {
  return baseSetup(RAPIER, options);
}

const box = { shape: { d: 2, h: 2, kind: 'box', w: 2 } } as const;
const ball = { shape: { kind: 'sphere', radius: 0.5 } } as const;
const origin = { x: 0, y: 0, z: 0 };
const right = { x: 1, y: 0, z: 0 };

/** A fixed box at (x, 0, 0), stepped once so queries can see it. */
function wall(s: Setup<typeof RAPIER>, x: number, collider: object = box): EntityId {
  return spawn(s.ecs, { body: { type: 'fixed' }, collider: collider as typeof box, x });
}

function sorted(ids: EntityId[]): EntityId[] {
  return [...ids].sort((a, b) => a - b);
}

describe('rapierPhysics3D: ray casts (AC1)', () => {
  it('hits the nearest collider with its entity, distance, point and normal', () => {
    const s = setup(noGravity);
    const near = wall(s, 5);
    wall(s, 9);
    s.physics.step(s.ecs, DT);
    const hit = s.physics.castRay(origin, right, 100)!;
    expect(hit.entity).toBe(near);
    expect(hit.distance).toBeCloseTo(4, 3);
    expect(hit.point.x).toBeCloseTo(4, 3);
    expect(hit.point.y).toBeCloseTo(0, 3);
    expect(hit.point.z).toBeCloseTo(0, 3);
    expect(hit.normal.x).toBeCloseTo(-1, 3);
    expect(hit.normal.y).toBeCloseTo(0, 3);
    expect(hit.normal.z).toBeCloseTo(0, 3);
  });

  it('normalises the direction', () => {
    const s = setup(noGravity);
    wall(s, 5);
    s.physics.step(s.ecs, DT);
    expect(s.physics.castRay(origin, { x: 10, y: 0, z: 0 }, 100)!.distance).toBeCloseTo(4, 3);
  });

  it('returns null on a miss: wrong way, too short, or nothing there', () => {
    const s = setup(noGravity);
    wall(s, 5);
    s.physics.step(s.ecs, DT);
    expect(s.physics.castRay(origin, { x: -1, y: 0, z: 0 }, 100)).toBeNull();
    expect(s.physics.castRay(origin, right, 3)).toBeNull();
    expect(s.physics.castRay({ x: 0, y: 50, z: 0 }, right, 100)).toBeNull();
    expect(s.physics.castRay({ x: 0, y: 0, z: 50 }, right, 100)).toBeNull();
  });

  it('accepts an infinite distance', () => {
    const s = setup(noGravity);
    const target = wall(s, 5);
    s.physics.step(s.ecs, DT);
    expect(s.physics.castRay(origin, right, Infinity)!.entity).toBe(target);
  });

  it('hits at distance 0 when it starts inside a collider', () => {
    const s = setup(noGravity);
    const target = wall(s, 0);
    s.physics.step(s.ecs, DT);
    const hit = s.physics.castRay(origin, right, 10)!;
    expect(hit.entity).toBe(target);
    expect(hit.distance).toBe(0);
    expect(hit.normal).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('skips the excluded entity and everything on its body', () => {
    const s = setup(noGravity);
    const near = wall(s, 5);
    const far = wall(s, 9);
    s.physics.step(s.ecs, DT);
    expect(s.physics.castRay(origin, right, 100, { exclude: near })!.entity).toBe(far);
  });

  it('honours collision groups', () => {
    const s = setup(noGravity);
    const target = wall(s, 5, { ...box, groups: { filter: 1, memberships: 1 } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.castRay(origin, right, 100, { groups: { filter: 2, memberships: 2 } })).toBeNull();
    expect(s.physics.castRay(origin, right, 100, { groups: { filter: 1, memberships: 1 } })!.entity).toBe(target);
  });

  it('skips sensors unless asked', () => {
    const s = setup(noGravity);
    const zone = wall(s, 5, { ...box, sensor: true });
    s.physics.step(s.ecs, DT);
    expect(s.physics.castRay(origin, right, 100)).toBeNull();
    expect(s.physics.castRay(origin, right, 100, { sensors: true })!.entity).toBe(zone);
  });

  it('sees nothing before the first step has built the world', () => {
    const s = setup(noGravity);
    wall(s, 5);
    expect(s.physics.castRay(origin, right, 100)).toBeNull();
  });

  it('rejects a zero direction and a negative distance', () => {
    const s = setup(noGravity);
    expect(() => s.physics.castRay(origin, { x: 0, y: 0, z: 0 }, 10)).toThrow(RangeError);
    expect(() => s.physics.castRay(origin, { x: Number.NaN, y: 1, z: 0 }, 10)).toThrow(RangeError);
    expect(() => s.physics.castRay(origin, right, -1)).toThrow(RangeError);
    expect(() => s.physics.castRay(origin, right, Number.NaN)).toThrow(RangeError);
  });

  it('refuses to query after dispose()', () => {
    const s = setup(noGravity);
    s.physics.dispose();
    expect(() => s.physics.castRay(origin, right, 10)).toThrow(/dispose/);
    expect(() => s.physics.intersectionsWithPoint(origin)).toThrow(/dispose/);
    expect(() => s.physics.contactsWith(s.ecs.createEntity())).toThrow(/dispose/);
  });

  it('casts along every axis', () => {
    const s = setup(noGravity);
    const above = spawn(s.ecs, { body: { type: 'fixed' }, collider: box, y: 5 });
    const behind = spawn(s.ecs, { body: { type: 'fixed' }, collider: box, z: -7 });
    s.physics.step(s.ecs, DT);
    const up = s.physics.castRay(origin, { x: 0, y: 1, z: 0 }, 100)!;
    expect(up.entity).toBe(above);
    expect(up.distance).toBeCloseTo(4, 3);
    expect(up.normal.y).toBeCloseTo(-1, 3);
    const back = s.physics.castRay(origin, { x: 0, y: 0, z: -1 }, 100)!;
    expect(back.entity).toBe(behind);
    expect(back.point.z).toBeCloseTo(-6, 3);
    expect(back.normal.z).toBeCloseTo(1, 3);
  });

  it('reports the point of a slanted ray in all three coordinates', () => {
    const s = setup(noGravity);
    const target = wall(s, 5);
    s.physics.step(s.ecs, DT);
    const hit = s.physics.castRay({ x: 0, y: -0.5, z: 0.25 }, { x: 4, y: 0.5, z: -0.25 }, 100)!;
    expect(hit.entity).toBe(target);
    const length = Math.hypot(4, 0.5, 0.25);
    expect(hit.point.x).toBeCloseTo(4, 3);
    expect(hit.point.y).toBeCloseTo(-0.5 + (0.5 / 4) * 4, 3);
    expect(hit.point.z).toBeCloseTo(0.25 - (0.25 / 4) * 4, 3);
    expect(hit.distance).toBeCloseTo(length, 3);
  });
});

describe('rapierPhysics3D: shape casts and overlaps (AC1)', () => {
  it('slides a sphere until it touches, and reports the distance travelled', () => {
    const s = setup(noGravity);
    const target = wall(s, 5);
    s.physics.step(s.ecs, DT);
    const hit = s.physics.castShape(ball.shape, origin, right, 100)!;
    expect(hit.entity).toBe(target);
    expect(hit.distance).toBeCloseTo(3.5, 2);
  });

  it('returns null when the shape travels freely', () => {
    const s = setup(noGravity);
    wall(s, 5);
    s.physics.step(s.ecs, DT);
    expect(s.physics.castShape(ball.shape, origin, right, 3)).toBeNull();
    expect(s.physics.castShape(ball.shape, { x: 0, y: 20, z: 0 }, right, 100)).toBeNull();
  });

  it('turns the shape by its rotation', () => {
    const s = setup(noGravity);
    const target = wall(s, 5);
    s.physics.step(s.ecs, DT);
    const bar = { d: 0.2, h: 0.2, kind: 'box', w: 4 } as const;
    expect(s.physics.castShape(bar, origin, right, 100)!.distance).toBeCloseTo(2, 2);
    const quarter = quatFromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2);
    const turned = s.physics.castShape(bar, { ...origin, rotation: quarter }, right, 100)!;
    expect(turned.entity).toBe(target);
    expect(turned.distance).toBeCloseTo(3.9, 2);
  });

  it('normalises a non-unit rotation and reads an all-zero one as the identity', () => {
    const s = setup(noGravity);
    wall(s, 5);
    s.physics.step(s.ecs, DT);
    const bar = { d: 0.2, h: 0.2, kind: 'box', w: 4 } as const;
    const quarter = quatFromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2);
    const scaled: Quat = { w: quarter.w * 5, x: quarter.x * 5, y: quarter.y * 5, z: quarter.z * 5 };
    expect(s.physics.castShape(bar, { ...origin, rotation: scaled }, right, 100)!.distance).toBeCloseTo(3.9, 2);
    expect(s.physics.castShape(bar, { ...origin, rotation: { w: 0, x: 0, y: 0, z: 0 } }, right, 100)!.distance).toBeCloseTo(2, 2);
    // The bar at x = 3 reaches the wall (x 4 to 6) only while it lies along x.
    const beside = { x: 3, y: 0, z: 0 };
    expect(s.physics.intersectionsWithShape(bar, beside)).toHaveLength(1);
    expect(s.physics.intersectionsWithShape(bar, { ...beside, rotation: scaled })).toEqual([]);
    expect(s.physics.intersectionsWithShape(bar, { ...beside, rotation: { w: 0, x: 0, y: 0, z: 0 } })).toHaveLength(1);
  });

  it('hands Rapier a unit rotation for a non-unit one', () => {
    const s = setup(noGravity);
    s.physics.step(s.ecs, DT);
    const cast = vi.spyOn(s.physics.world, 'castShape');
    const overlap = vi.spyOn(s.physics.world, 'intersectionsWithShape');
    const scaled: Quat = { w: 0, x: 0, y: 0, z: 5 };
    s.physics.castShape(ball.shape, { ...origin, rotation: scaled }, right, 10);
    s.physics.intersectionsWithShape(ball.shape, { ...origin, rotation: scaled });
    expect(cast.mock.calls[0]![1]).toEqual({ w: 0, x: 0, y: 0, z: 1 });
    expect(overlap.mock.calls[0]![1]).toEqual({ w: 0, x: 0, y: 0, z: 1 });
  });

  it('honours exclude, groups and sensors for shape casts', () => {
    const s = setup(noGravity);
    const near = wall(s, 5, { ...box, groups: { filter: 1, memberships: 1 } });
    const far = wall(s, 9);
    s.physics.step(s.ecs, DT);
    expect(s.physics.castShape(ball.shape, origin, right, 100, { exclude: near })!.entity).toBe(far);
    expect(s.physics.castShape(ball.shape, origin, right, 100, { groups: { filter: 2, memberships: 2 } })!.entity).toBe(far);
  });

  it('lists the colliders that contain a point', () => {
    const s = setup(noGravity);
    const a = wall(s, 0);
    wall(s, 5);
    s.physics.step(s.ecs, DT);
    expect(s.physics.intersectionsWithPoint({ x: 0.5, y: 0.5, z: 0.5 })).toEqual([a]);
    expect(s.physics.intersectionsWithPoint({ x: 3, y: 0, z: 0 })).toEqual([]);
    expect(s.physics.intersectionsWithPoint({ x: 0, y: 0, z: 3 })).toEqual([]);
  });

  it('lists the colliders that overlap a shape', () => {
    const s = setup(noGravity);
    const a = wall(s, 0);
    const b = wall(s, 2.5);
    wall(s, 20);
    s.physics.step(s.ecs, DT);
    expect(sorted(s.physics.intersectionsWithShape({ kind: 'sphere', radius: 1 }, { x: 1.25, y: 0, z: 0 }))).toEqual(sorted([a, b]));
    expect(s.physics.intersectionsWithShape({ kind: 'sphere', radius: 1 }, { x: 100, y: 0, z: 0 })).toEqual([]);
  });

  it('honours exclude, groups and sensors for overlaps', () => {
    const s = setup(noGravity);
    const a = wall(s, 0, { ...box, groups: { filter: 1, memberships: 1 } });
    const zone = wall(s, 0, { ...box, sensor: true });
    s.physics.step(s.ecs, DT);
    const disc = { kind: 'sphere', radius: 0.3 } as const;
    expect(s.physics.intersectionsWithShape(disc, origin, { exclude: a })).toEqual([]);
    expect(s.physics.intersectionsWithShape(disc, origin, { groups: { filter: 2, memberships: 2 }, sensors: true })).toEqual([zone]);
    expect(sorted(s.physics.intersectionsWithShape(disc, origin, { sensors: true }))).toEqual(sorted([a, zone]));
  });

  it('throws for a shape Rapier refuses', () => {
    const s = setup(noGravity);
    const sliver = { kind: 'convex-hull', points: [0, 0, 0, 10, 1e-4, 0, 20, 0, 0, 10, 0, 1e-4] } as const;
    const target = wall(s, 5);
    s.physics.step(s.ecs, DT);
    expect(() => s.physics.intersectionsWithShape(sliver, origin)).toThrow(RangeError);
    expect(() => s.physics.castShape(sliver, origin, right, 10)).toThrow(RangeError);
    expect(s.physics.castRay(origin, right, 100)!.entity).toBe(target);
    expect(() => run(s, 3)).not.toThrow();
  });
});

describe('rapierPhysics3D: contacts and overlaps of one entity (AC1)', () => {
  it('lists what a body rests on, and what rests on it', () => {
    const s = setup();
    const ground = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { d: 20, h: 1, kind: 'box', w: 20 } }, y: -0.5 });
    const dropped = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, y: 5 });
    s.physics.step(s.ecs, DT);
    expect(s.physics.contactsWith(dropped)).toEqual([]);
    run(s, 120);
    expect(s.physics.contactsWith(dropped)).toEqual([ground]);
    expect(s.physics.contactsWith(ground)).toEqual([dropped]);
  });

  it('does not count a body that is merely near', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball });
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 1.3 });
    run(s, 3);
    expect(s.physics.contactsWith(a)).toEqual([]);
  });

  it('keeps sensors out of contactsWith and lists them in intersectingWith', () => {
    const s = setup(noGravity);
    const zone = wall(s, 0, { ...box, sensor: true });
    const inside = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball });
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 8 });
    run(s, 3);
    expect(s.physics.intersectingWith(zone)).toEqual([inside]);
    expect(s.physics.intersectingWith(inside)).toEqual([zone]);
    expect(s.physics.contactsWith(inside)).toEqual([]);
  });

  it('drops an overlap once the body leaves', () => {
    const s = setup(noGravity);
    const zone = wall(s, 0, { ...box, sensor: true });
    const mover = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, velocity: { vx: 5 } });
    run(s, 3);
    expect(s.physics.intersectingWith(zone)).toEqual([mover]);
    run(s, 120);
    expect(s.physics.intersectingWith(zone)).toEqual([]);
  });

  it('returns nothing for an entity with no collider', () => {
    const s = setup(noGravity);
    const bare = spawn(s.ecs, { body: { type: 'dynamic' } });
    s.physics.step(s.ecs, DT);
    expect(s.physics.contactsWith(bare)).toEqual([]);
    expect(s.physics.intersectingWith(bare)).toEqual([]);
    expect(s.physics.contactsWith(s.ecs.createEntity())).toEqual([]);
  });
});
