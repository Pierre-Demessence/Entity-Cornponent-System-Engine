import type { EntityId } from '#index';
import type { Collider3D } from './index';
import type { Setup } from './physics-test-utils';
import type { RapierPhysics3DOptions } from './rapier-physics';

import * as RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';

import { Position3DDef } from '../transform-3d';
import { Collider3DDef } from './index';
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

function wall(s: Setup<typeof RAPIER>, x: number, collider: object = box): EntityId {
  return spawn(s.ecs, { body: { type: 'fixed' }, collider: collider as typeof box, x });
}

/** A collider-only entity riding `parent`'s body. */
function rider(s: Setup<typeof RAPIER>, parent: EntityId, collider: Partial<Collider3D> = ball): EntityId {
  const id = s.ecs.createEntity();
  s.ecs.getStore(Position3DDef).set(id, { x: 0, y: 0, z: 0 });
  s.ecs.getStore(Collider3DDef).set(id, { offset: { x: 0, y: 0, z: 0 }, parent, shape: ball.shape, ...collider });
  return id;
}

describe('rapierPhysics3D: query filters', () => {
  it('skips sensors, honours exclude and groups, for shape casts and point and shape overlaps alike', () => {
    const s = setup(noGravity);
    const solid = wall(s, 5, { ...box, groups: { filter: 1, memberships: 1 } });
    const zone = wall(s, 5, { ...box, sensor: true });
    s.physics.step(s.ecs, DT);
    const disc = { kind: 'sphere', radius: 0.3 } as const;
    const at = { x: 5, y: 0, z: 0 };
    expect(s.physics.castShape(ball.shape, origin, right, 100)!.entity).toBe(solid);
    expect(s.physics.castShape(ball.shape, origin, right, 100, { exclude: solid })).toBeNull();
    expect(s.physics.castShape(ball.shape, origin, right, 100, { exclude: solid, sensors: true })!.entity).toBe(zone);
    expect(s.physics.intersectionsWithPoint(at)).toEqual([solid]);
    expect(s.physics.intersectionsWithPoint(at, { exclude: solid })).toEqual([]);
    expect(s.physics.intersectionsWithPoint(at, { groups: { filter: 2, memberships: 2 } })).toEqual([]);
    expect(s.physics.intersectionsWithPoint(at, { exclude: solid, sensors: true })).toEqual([zone]);
    expect(s.physics.intersectionsWithShape(disc, at, { exclude: solid })).toEqual([]);
  });

  it('excludes every collider on the excluded entity body', () => {
    const s = setup(noGravity);
    const parent = spawn(s.ecs, { body: { type: 'fixed' }, collider: box, x: 5 });
    const second = rider(s, parent, { offset: { x: 0, y: 0, z: 0 }, shape: { d: 2, h: 2, kind: 'box', w: 2 } });
    const behind = wall(s, 9);
    s.physics.step(s.ecs, DT);
    expect([parent, second]).toContain(s.physics.castRay(origin, right, 100)!.entity);
    expect(s.physics.castRay(origin, right, 100, { exclude: parent })!.entity).toBe(behind);
  });

  it('is not hidden by a collider added straight to the Rapier world', () => {
    const s = setup(noGravity);
    const target = wall(s, 9);
    s.physics.step(s.ecs, DT);
    const own = RAPIER.ColliderDesc.cuboid(1, 1, 1).setTranslation(4, 0, 0);
    s.physics.world.createCollider(own);
    s.physics.world.step();
    expect(s.physics.castRay(origin, right, 100)!.entity).toBe(target);
    expect(s.physics.castShape(ball.shape, origin, right, 100)!.entity).toBe(target);
  });

  it('casts a compound query shape and accepts an infinite shape-cast distance', () => {
    const s = setup(noGravity);
    const target = wall(s, 8);
    s.physics.step(s.ecs, DT);
    const pair = { kind: 'compound', parts: [{ shape: ball.shape, x: 0, y: 0, z: 0 }, { shape: ball.shape, x: 0, y: 2, z: 0 }] } as const;
    expect(s.physics.castShape(pair, origin, right, Infinity)!.entity).toBe(target);
    expect(s.physics.intersectionsWithShape(pair, { x: 8, y: 1, z: 0 })).toEqual([target]);
  });
});

describe('rapierPhysics3D: query input checks', () => {
  it('rejects non-finite origins, points and poses', () => {
    const s = setup(noGravity);
    const nan = Number.NaN;
    expect(() => s.physics.castRay({ x: nan, y: 0, z: 0 }, right, 10)).toThrow(RangeError);
    expect(() => s.physics.castRay({ x: 0, y: 0, z: Infinity }, right, 10)).toThrow(RangeError);
    expect(() => s.physics.castShape(ball.shape, { x: 0, y: Infinity, z: 0 }, right, 10)).toThrow(RangeError);
    expect(() => s.physics.castShape(ball.shape, { rotation: { w: nan, x: 0, y: 0, z: 0 }, x: 0, y: 0, z: 0 }, right, 10)).toThrow(RangeError);
    expect(() => s.physics.intersectionsWithPoint({ x: nan, y: 0, z: 0 })).toThrow(RangeError);
    expect(() => s.physics.intersectionsWithPoint({ x: 0, y: 0, z: nan })).toThrow(RangeError);
    expect(() => s.physics.intersectionsWithShape(ball.shape, { x: 0, y: nan, z: 0 })).toThrow(RangeError);
    expect(() => s.physics.intersectionsWithShape(ball.shape, { rotation: { w: 1, x: 0, y: 0, z: nan }, x: 0, y: 0, z: 0 })).toThrow(RangeError);
  });

  it('checks a query shape like a Collider3DDef: an empty compound or a negative size never reaches Rapier', () => {
    const s = setup(noGravity);
    s.physics.step(s.ecs, DT);
    expect(() => s.physics.intersectionsWithShape({ kind: 'compound', parts: [] }, origin)).toThrow(RangeError);
    expect(() => s.physics.intersectionsWithShape({ kind: 'sphere', radius: -1 }, origin)).toThrow(RangeError);
    expect(() => s.physics.castShape({ kind: 'convex-hull', points: [0, 0, 0, 1, 0, 0, 0, 1, 0] }, origin, right, 5)).toThrow(RangeError);
    expect(() => run(s, 2)).not.toThrow();
  });
});

describe('rapierPhysics3D: contacts and overlaps in odd places', () => {
  it('does not count a pair whose boxes overlap but whose shapes do not touch', () => {
    const s = setup(noGravity);
    const a = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball });
    spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: 0.6, y: 0.6, z: 0.6 });
    run(s, 3);
    expect(s.physics.contactsWith(a)).toEqual([]);
  });

  it('lists a collider that rides another body', () => {
    const s = setup(noGravity);
    const body = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: -3 });
    const mounted = rider(s, body, { offset: { x: 0.9, y: 0, z: 0 }, shape: ball.shape });
    const other = spawn(s.ecs, { body: { type: 'dynamic' }, collider: ball, x: -1.9 });
    run(s, 2);
    expect(s.physics.contactsWith(mounted)).toEqual([other]);
    expect(s.physics.contactsWith(other)).toEqual(expect.arrayContaining([mounted]));
  });

  it('sees a kinematic body inside a fixed sensor', () => {
    const s = setup(noGravity);
    const zone = wall(s, 0, { ...box, sensor: true });
    const cursor = spawn(s.ecs, { body: { type: 'kinematic-position' }, collider: ball, x: 6 });
    run(s, 3);
    expect(s.physics.intersectingWith(zone)).toEqual([]);
    s.ecs.getStore(Position3DDef).set(cursor, { x: 0, y: 0, z: 0 });
    run(s, 3);
    expect(s.physics.intersectingWith(zone)).toEqual([cursor]);
  });

  it('keeps listing an overlap with a sleeping body', () => {
    const s = setup();
    const ground = spawn(s.ecs, { body: { type: 'fixed' }, collider: { shape: { d: 20, h: 1, kind: 'box', w: 20 } }, y: -0.5 });
    const resting = spawn(s.ecs, { body: { type: 'dynamic' }, collider: { shape: { d: 1, h: 1, kind: 'box', w: 1 } }, y: 0.5 });
    const zone = wall(s, 0, { sensor: true, shape: { d: 4, h: 4, kind: 'box', w: 4 } });
    s.ecs.getStore(Position3DDef).set(zone, { x: 0, y: 1, z: 0 });
    run(s, 400);
    expect(s.physics.body(resting)!.isSleeping()).toBe(true);
    expect(s.physics.intersectingWith(zone)).toEqual([resting]);
    expect(s.physics.contactsWith(ground)).toEqual([resting]);
  });

  it('finds nothing after reset() until the next step rebuilds the world', () => {
    const s = setup(noGravity);
    const target = wall(s, 5);
    s.physics.step(s.ecs, DT);
    s.physics.reset();
    expect(s.physics.castRay(origin, right, 100)).toBeNull();
    expect(s.physics.contactsWith(target)).toEqual([]);
    s.physics.step(s.ecs, DT);
    expect(s.physics.castRay(origin, right, 100)!.entity).toBe(target);
  });
});
