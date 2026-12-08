import type { EntityId } from '#index';
import type { Setup } from './physics-test-utils';
import type { RapierPhysicsOptions } from './rapier-physics';

import * as RAPIER from '@dimforge/rapier2d-compat';
import { beforeAll, describe, expect, it } from 'vitest';

import { setup as baseSetup, DT, noGravity, run, spawn } from './physics-test-utils';

beforeAll(async () => {
  await RAPIER.init();
});

function setup(options?: RapierPhysicsOptions): Setup<typeof RAPIER> {
  return baseSetup(RAPIER, options);
}

const box = { shape: { h: 2, kind: 'box', w: 2 } } as const;
const ball = { shape: { kind: 'circle', radius: 0.5 } } as const;
const origin = { x: 0, y: 0 };
const right = { x: 1, y: 0 };

/** A fixed box at (x, 0), stepped once so queries can see it. */
function wall(s: Setup<typeof RAPIER>, x: number, collider: object = box): EntityId {
  return spawn(s.ecs, { body: { type: 'fixed' }, collider: collider as typeof box, x });
}

function sorted(ids: EntityId[]): EntityId[] {
  return [...ids].sort((a, b) => a - b);
}

describe('rapierPhysics: ray casts (AC10)', () => {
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
    expect(hit.normal.x).toBeCloseTo(-1, 3);
    expect(hit.normal.y).toBeCloseTo(0, 3);
  });

  it('normalises the direction', () => {
    const s = setup(noGravity);
    wall(s, 5);
    s.physics.step(s.ecs, DT);
    expect(s.physics.castRay(origin, { x: 10, y: 0 }, 100)!.distance).toBeCloseTo(4, 3);
  });

  it('returns null on a miss: wrong way, too short, or nothing there', () => {
    const s = setup(noGravity);
    wall(s, 5);
    s.physics.step(s.ecs, DT);
    expect(s.physics.castRay(origin, { x: -1, y: 0 }, 100)).toBeNull();
    expect(s.physics.castRay(origin, right, 3)).toBeNull();
    expect(s.physics.castRay({ x: 0, y: 50 }, right, 100)).toBeNull();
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
    expect(() => s.physics.castRay(origin, { x: 0, y: 0 }, 10)).toThrow(RangeError);
    expect(() => s.physics.castRay(origin, { x: Number.NaN, y: 1 }, 10)).toThrow(RangeError);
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
});

describe('rapierPhysics: shape casts and overlaps (AC10)', () => {
  it('slides a circle until it touches, and reports the distance travelled', () => {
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
    expect(s.physics.castShape(ball.shape, { x: 0, y: 20 }, right, 100)).toBeNull();
  });

  it('turns the shape by its angle', () => {
    const s = setup(noGravity);
    const target = wall(s, 5);
    s.physics.step(s.ecs, DT);
    const bar = { h: 0.2, kind: 'box', w: 4 } as const;
    expect(s.physics.castShape(bar, { angle: 0, x: 0, y: 0 }, right, 100)!.distance).toBeCloseTo(2, 2);
    const turned = s.physics.castShape(bar, { angle: Math.PI / 2, x: 0, y: 0 }, right, 100)!;
    expect(turned.entity).toBe(target);
    expect(turned.distance).toBeCloseTo(3.9, 2);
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
    expect(s.physics.intersectionsWithPoint({ x: 0.5, y: 0.5 })).toEqual([a]);
    expect(s.physics.intersectionsWithPoint({ x: 3, y: 0 })).toEqual([]);
  });

  it('lists the colliders that overlap a shape', () => {
    const s = setup(noGravity);
    const a = wall(s, 0);
    const b = wall(s, 2.5);
    wall(s, 20);
    s.physics.step(s.ecs, DT);
    expect(sorted(s.physics.intersectionsWithShape({ kind: 'circle', radius: 1 }, { x: 1.25, y: 0 }))).toEqual(sorted([a, b]));
    expect(s.physics.intersectionsWithShape({ kind: 'circle', radius: 1 }, { x: 100, y: 0 })).toEqual([]);
  });

  it('honours exclude, groups and sensors for overlaps', () => {
    const s = setup(noGravity);
    const a = wall(s, 0, { ...box, groups: { filter: 1, memberships: 1 } });
    const zone = wall(s, 0, { ...box, sensor: true });
    s.physics.step(s.ecs, DT);
    const at = { x: 0, y: 0 };
    const disc = { kind: 'circle', radius: 0.3 } as const;
    expect(s.physics.intersectionsWithShape(disc, at, { exclude: a })).toEqual([]);
    expect(s.physics.intersectionsWithShape(disc, at, { groups: { filter: 2, memberships: 2 }, sensors: true })).toEqual([zone]);
    expect(sorted(s.physics.intersectionsWithShape(disc, at, { sensors: true }))).toEqual(sorted([a, zone]));
  });

  it('throws for a shape Rapier refuses', () => {
    const s = setup(noGravity);
    const sliver = { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 10, y: 1e-8 }, { x: 20, y: 0 }] } as const;
    const target = wall(s, 5);
    s.physics.step(s.ecs, DT);
    expect(() => s.physics.intersectionsWithShape(sliver, origin)).toThrow(RangeError);
    expect(() => s.physics.castShape(sliver, origin, right, 10)).toThrow(RangeError);
    expect(s.physics.castRay(origin, right, 100)!.entity).toBe(target);
    expect(() => run(s, 3)).not.toThrow();
  });
});

describe('rapierPhysics: contacts and overlaps of one entity (AC10)', () => {
  it('lists what a body rests on, and what rests on it', () => {
    const s = setup();
    const ground = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { h: 1, kind: 'box', w: 20 } }, y: 10.5 });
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
