import type { Collider3D, ColliderShape3D, Joint3D, RigidBody3D } from './index';

import { describe, expect, it } from 'vitest';

import { EcsWorld } from '#index';
import { eid } from '#test-utils';

import { BodyVelocityDef, ColliderDef, ExternalForceDef, ExternalImpulseDef, JointDef, RigidBodyDef } from '../physics-rapier';
import { PositionDef, RotationDef } from '../transform';
import { Position3DDef, Rotation3DDef } from '../transform-3d';
import {
  BodyVelocity3DDef,
  Collider3DDef,
  ExternalForce3DDef,
  ExternalImpulse3DDef,
  Joint3DDef,
  RigidBody3DDef,
} from './index';

const box: ColliderShape3D = { d: 3, h: 2, kind: 'box', w: 4 };

function roundTrip<T>(def: { deserialize: (raw: unknown, label: string) => T; serialize: (value: T) => unknown }, value: T): T {
  return def.deserialize(JSON.parse(JSON.stringify(def.serialize(value))), 'c');
}

/** A unit cube's corners, as a flat xyz array. */
const CUBE_POINTS = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1];

describe('@pierre/ecs/modules/physics-rapier-3d components', () => {
  describe('rigidBody3DDef', () => {
    it('round-trips every field through JSON', () => {
      const body: RigidBody3D = {
        angularDamping: 0.5,
        canSleep: false,
        ccd: true,
        dominance: -3,
        gravityScale: 0,
        linearDamping: 0.1,
        lockRotation: true,
        lockRotationX: true,
        lockRotationY: false,
        lockRotationZ: true,
        lockX: true,
        lockY: false,
        lockZ: true,
        type: 'kinematic-velocity',
      };
      expect(roundTrip(RigidBody3DDef, body)).toEqual(body);
    });

    it('keeps only the fields that were given', () => {
      expect(RigidBody3DDef.deserialize({ type: 'fixed' }, 'b')).toStrictEqual({ type: 'fixed' });
    });

    it('requires position3d', () => {
      expect(RigidBody3DDef.requires).toEqual(['position3d']);
    });

    it.each([
      [{ type: 'static' }, 'unknown type'],
      [{}, 'missing type'],
      [{ angularDamping: -1, type: 'dynamic' }, 'negative damping'],
      [{ dominance: 128, type: 'dynamic' }, 'dominance out of range'],
      [{ dominance: 1.5, type: 'dynamic' }, 'fractional dominance'],
      [{ gravityScale: Number.NaN, type: 'dynamic' }, 'non-finite gravity scale'],
      [{ ccd: 1, type: 'dynamic' }, 'non-boolean flag'],
      [{ lockRotationY: 'yes', type: 'dynamic' }, 'non-boolean axis lock'],
      [{ lockZ: 1, type: 'dynamic' }, 'non-boolean translation lock'],
    ])('rejects %j (%s)', (raw, _why) => {
      expect(() => RigidBody3DDef.deserialize(raw, 'b')).toThrow();
    });
  });

  describe('collider3DDef', () => {
    it('requires position3d', () => {
      expect(Collider3DDef.requires).toEqual(['position3d']);
    });

    it('round-trips a fully loaded collider through JSON', () => {
      const collider: Collider3D = {
        collisionEvents: true,
        contactForceThreshold: 10,
        friction: 0.4,
        groups: { filter: 0xFFFF, memberships: 0b10 },
        mass: 3,
        offset: { rotation: { w: 0.5, x: 0.5, y: 0.5, z: 0.5 }, x: 1, y: -2, z: 3 },
        parent: eid(4),
        restitution: 0.2,
        sensor: false,
        shape: box,
        solverGroups: { filter: 1, memberships: 1 },
      };
      expect(roundTrip(Collider3DDef, collider)).toEqual(collider);
    });

    it('accepts an offset without a rotation', () => {
      expect(roundTrip(Collider3DDef, { offset: { x: 1, y: 2, z: 3 }, shape: box }).offset).toStrictEqual({ x: 1, y: 2, z: 3 });
    });

    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 5, y: 1, z: -2 };
    const shapes: ColliderShape3D[] = [
      { kind: 'sphere', radius: 3 },
      { borderRadius: 0.5, d: 3, h: 2, kind: 'box', w: 4 },
      { height: 6, kind: 'capsule', radius: 1 },
      { borderRadius: 0.1, height: 4, kind: 'cylinder', radius: 1 },
      { height: 4, kind: 'cylinder', radius: 1 },
      { borderRadius: 0.1, height: 4, kind: 'cone', radius: 1 },
      { a, b, kind: 'segment' },
      { a, b, borderRadius: 0.1, c: { x: 0, y: 3, z: 1 }, kind: 'triangle' },
      { borderRadius: 0.2, kind: 'convex-hull', points: CUBE_POINTS },
      { indices: [0, 1, 2, 2, 1, 3], kind: 'trimesh', vertices: [0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1] },
      { kind: 'polyline', points: [0, 0, 0, 4, 0, 0, 8, 2, 1] },
      { cols: 3, depth: 20, height: 2, heights: [0, 1, 0.5, 2, 1, 0], kind: 'heightfield', rows: 2, width: 30 },
      {
        kind: 'compound',
        parts: [
          { shape: { kind: 'sphere', radius: 1 }, x: 0, y: 0, z: 0 },
          { rotation: { w: 1, x: 0, y: 0, z: 0 }, shape: { d: 1, h: 1, kind: 'box', w: 6 }, x: 2, y: 1, z: -1 },
        ],
      },
    ];

    it.each(shapes.map(shape => [shape.kind, shape] as const))('builds a %s shape and round-trips it', (_kind, shape) => {
      expect(roundTrip(Collider3DDef, { shape }).shape).toEqual(shape);
    });

    it.each([
      [{ shape: { kind: 'hexagon' } }, 'unknown shape kind'],
      [{ shape: { kind: 'circle', radius: 1 } }, 'a 2D shape kind'],
      [{ shape: { kind: 'sphere', radius: -1 } }, 'negative radius'],
      [{ shape: { d: 1, h: 1, kind: 'box', w: -1 } }, 'negative box width'],
      [{ shape: { h: 1, kind: 'box', w: 1 } }, 'box without depth'],
      [{ shape: { d: -1, h: 1, kind: 'box', w: 1 } }, 'negative box depth'],
      [{ shape: { height: -1, kind: 'capsule', radius: 1 } }, 'negative capsule height'],
      [{ shape: { height: 1, kind: 'cylinder', radius: -1 } }, 'negative cylinder radius'],
      [{ shape: { height: -1, kind: 'cone', radius: 1 } }, 'negative cone height'],
      [{ shape: { borderRadius: -1, d: 1, h: 1, kind: 'box', w: 1 } }, 'negative border radius'],
      [{ shape: { a: { x: 0, y: 0 }, b: { x: 1, y: 1, z: 1 }, kind: 'segment' } }, 'segment point without z'],
      [{ shape: { kind: 'convex-hull', points: CUBE_POINTS.slice(0, 9) } }, 'convex hull with three points'],
      [{ shape: { kind: 'convex-hull', points: [...CUBE_POINTS, 1] } }, 'convex hull points not in triples'],
      [{ shape: { kind: 'convex-hull', points: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 2, 3, 0] } }, 'coplanar convex hull'],
      [{ shape: { kind: 'convex-hull', points: [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3] } }, 'collinear convex hull'],
      [{ shape: { kind: 'convex-hull', points: Array.from({ length: 12 }).fill(3) } }, 'coincident convex hull'],
      [{ shape: { kind: 'convex-hull', points: [...CUBE_POINTS.slice(0, 14), Number.NaN] } }, 'convex hull with a NaN'],
      [{ shape: { indices: [], kind: 'trimesh', vertices: [0, 0, 0] } }, 'trimesh with no triangle'],
      [{ shape: { indices: [0, 1], kind: 'trimesh', vertices: [0, 0, 0, 1, 0, 0] } }, 'trimesh index count not a multiple of 3'],
      [{ shape: { indices: [0, 1, 4], kind: 'trimesh', vertices: [0, 0, 0, 1, 0, 0, 0, 0, 1] } }, 'trimesh index past its vertices'],
      [{ shape: { indices: [0, 1, 3], kind: 'trimesh', vertices: [0, 0, 0, 1, 0, 0, 0, 0, 1] } }, 'trimesh index equal to the vertex count'],
      [{ shape: { indices: [0, 1, -1], kind: 'trimesh', vertices: [0, 0, 0, 1, 0, 0, 0, 0, 1] } }, 'trimesh negative index'],
      [{ shape: { indices: [0, 1, 1.5], kind: 'trimesh', vertices: [0, 0, 0, 1, 0, 0, 0, 0, 1] } }, 'trimesh fractional index'],
      [{ shape: { indices: [0, 0, 0], kind: 'trimesh', vertices: [0, 0] } }, 'trimesh vertices not in triples'],
      [{ shape: { indices: [0, 0, 0], kind: 'trimesh' } }, 'trimesh without vertices'],
      [{ shape: { kind: 'polyline', points: [0, 0, 0] } }, 'one-point polyline'],
      [{ shape: { kind: 'polyline', points: [0, 0, 0, 1, 1] } }, 'polyline points not in triples'],
      [{ shape: { cols: 2, depth: 1, height: 1, heights: [0, 1, 2, 3], kind: 'heightfield', rows: 1, width: 1 } }, 'heightfield with one row'],
      [{ shape: { cols: 1, depth: 1, height: 1, heights: [0, 1], kind: 'heightfield', rows: 2, width: 1 } }, 'heightfield with one column'],
      [{ shape: { cols: 2.5, depth: 1, height: 1, heights: [0, 1, 2, 3], kind: 'heightfield', rows: 2, width: 1 } }, 'fractional heightfield columns'],
      [{ shape: { cols: 2, depth: 1, height: 1, heights: [0, 1, 2, 3], kind: 'heightfield', rows: 2.5, width: 1 } }, 'fractional heightfield rows'],
      [{ shape: { cols: 2, depth: 1, height: 1, heights: [], kind: 'heightfield', rows: 0, width: 1 } }, 'heightfield with zero rows'],
      [{ shape: { cols: -2, depth: 1, height: 1, heights: [0, 1, 2, 3], kind: 'heightfield', rows: 2, width: 1 } }, 'heightfield with negative columns'],
      [{ shape: { depth: 1, height: 1, heights: [0, 1, 2, 3], kind: 'heightfield', rows: 2, width: 1 } }, 'heightfield without cols'],
      [{ shape: { cols: 2, depth: 1, height: 1, heights: [0, 1, 2], kind: 'heightfield', rows: 2, width: 1 } }, 'heightfield with too few heights'],
      [{ shape: { cols: 2, depth: 1, height: 1, heights: [0, 1, 2, 3, 4], kind: 'heightfield', rows: 2, width: 1 } }, 'heightfield with too many heights'],
      [{ shape: { cols: 2, depth: 1, height: 1, heights: [0, 1, 2, 3], kind: 'heightfield', rows: 2, width: -1 } }, 'negative heightfield width'],
      [{ shape: { cols: 2, depth: -1, height: 1, heights: [0, 1, 2, 3], kind: 'heightfield', rows: 2, width: 1 } }, 'negative heightfield depth'],
      [{ shape: { kind: 'compound', parts: [] } }, 'empty compound'],
      [
        { shape: { kind: 'compound', parts: [{ shape: { kind: 'compound', parts: [] }, x: 0, y: 0, z: 0 }] } },
        'nested compound',
      ],
      [{ shape: { kind: 'compound', parts: [{ shape: { kind: 'sphere', radius: 1 }, x: 0, y: 0 }] } }, 'compound part without z'],
      [{ shape: { kind: 'compound', parts: [{ rotation: { w: 1, x: 0, y: 0 }, shape: { kind: 'sphere', radius: 1 }, x: 0, y: 0, z: 0 }] } }, 'compound part rotation without z'],
      [{ density: 1, mass: 1, shape: box }, 'density with mass'],
      [{ density: -1, shape: box }, 'negative density'],
      [{ friction: -0.1, shape: box }, 'negative friction'],
      [{ restitution: -0.1, shape: box }, 'negative restitution'],
      [{ contactForceThreshold: -1, shape: box }, 'negative contact force threshold'],
      [{ mass: -1, shape: box }, 'negative mass'],
      [{ groups: { filter: 0x1_0000, memberships: 1 }, shape: box }, 'group mask over 16 bits'],
      [{ groups: { filter: 1 }, shape: box }, 'groups without memberships'],
      [{ offset: { x: 1, y: 2 }, shape: box }, 'offset without z'],
      [{ offset: { rotation: { w: 1, x: 0, y: 0 }, x: 1, y: 2, z: 3 }, shape: box }, 'offset rotation without z'],
      [{ parent: 'a', shape: box }, 'parent that is not an entity id'],
      [{}, 'missing shape'],
    ])('rejects %j (%s)', (raw, _why) => {
      expect(() => Collider3DDef.deserialize(raw, 'c')).toThrow();
    });

    it.each([
      [{ kind: 'convex-hull', points: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 2, 3, 0] }, /one plane/],
      [{ indices: [0, 1, 3], kind: 'trimesh', vertices: [0, 0, 0, 1, 0, 0, 0, 0, 1] }, /vertex index/],
      [{ indices: [0, 1], kind: 'trimesh', vertices: [0, 0, 0, 1, 0, 0] }, /triples/],
      [{ indices: [], kind: 'trimesh', vertices: [0, 0, 0] }, /at least one triangle/],
      [{ cols: 2, depth: 1, height: 1, heights: [0, 1, 2], kind: 'heightfield', rows: 2, width: 1 }, /rows × cols/],
    ])('names the broken rule for %j', (shape, message) => {
      expect(() => Collider3DDef.deserialize({ shape }, 'c')).toThrow(message);
    });

    it('accepts a convex hull whose points are nearly, but not, coplanar', () => {
      expect(() => Collider3DDef.deserialize(
        { shape: { kind: 'convex-hull', points: [0, 0, 0, 10, 0, 0, 0, 10, 0, 10, 10, 0.01] } },
        'c',
      )).not.toThrow();
    });

    it('keeps the arrays of a big shape as plain number arrays', () => {
      const vertices = [0, 0, 0, 1, 0, 0, 0, 0, 1];
      const shape = Collider3DDef.deserialize({ shape: { indices: [0, 1, 2], kind: 'trimesh', vertices } }, 'c').shape;
      expect(shape).toMatchObject({ indices: [0, 1, 2], vertices });
    });
  });

  describe('bodyVelocity3DDef', () => {
    it('round-trips', () => {
      const velocity = { angularX: 0.5, angularY: -1, angularZ: 2, vx: 1.5, vy: -2, vz: 0.25 };
      expect(roundTrip(BodyVelocity3DDef, velocity)).toEqual(velocity);
    });

    it('has its own name, apart from the motion module\'s velocity and the 2D one', () => {
      expect(BodyVelocity3DDef.name).toBe('body-velocity3d');
    });

    it('rejects a missing field', () => {
      expect(() => BodyVelocity3DDef.deserialize({ angularX: 0, angularY: 0, vx: 1, vy: 1, vz: 1 }, 'v')).toThrow();
    });
  });

  describe('externalForce3DDef and externalImpulse3DDef', () => {
    it('round-trip and have distinct names', () => {
      const load = { torqueX: 2, torqueY: -1, torqueZ: 0.5, x: 3, y: -4, z: 5 };
      expect(roundTrip(ExternalForce3DDef, load)).toEqual(load);
      expect(roundTrip(ExternalImpulse3DDef, load)).toEqual(load);
      expect(ExternalForce3DDef.name).not.toBe(ExternalImpulse3DDef.name);
    });

    it('rejects a missing torque', () => {
      expect(() => ExternalForce3DDef.deserialize({ x: 1, y: 1, z: 1 }, 'f')).toThrow();
      expect(() => ExternalImpulse3DDef.deserialize({ x: 1, y: 1, z: 1 }, 'i')).toThrow();
    });
  });

  describe('joint3DDef', () => {
    const ends = { a: eid(1), anchorA: { x: 1, y: 0, z: 0 }, anchorB: { x: -1, y: 0, z: 0 }, b: eid(2) };
    const axis = { x: 0, y: 1, z: 0 };

    const joints: Joint3D[] = [
      { ...ends, contactsEnabled: true, kind: 'fixed', rotation: { w: 0.5, x: 0.5, y: 0.5, z: 0.5 } },
      { ...ends, kind: 'spherical', multibody: true },
      { ...ends, axis, axisB: { x: 1, y: 0, z: 0 }, kind: 'revolute', limits: [-1, 1], motor: { damping: 2, stiffness: 0, velocity: 3 } },
      { ...ends, axis: { x: 1, y: 0, z: 0 }, kind: 'prismatic', limits: [0, 5], motor: { damping: 1, stiffness: 4, target: 2 } },
      { ...ends, kind: 'rope', length: 6, multibody: true },
      { ...ends, damping: 0.5, kind: 'spring', restLength: 3, stiffness: 20 },
    ];

    it.each(joints.map(joint => [joint.kind, joint] as const))('round-trips a %s joint through JSON', (_kind, joint) => {
      expect(roundTrip(Joint3DDef, joint)).toEqual(joint);
    });

    it('keeps only the fields that were given', () => {
      expect(Joint3DDef.deserialize({ ...ends, axis, kind: 'revolute' }, 'j')).toStrictEqual({ ...ends, axis, kind: 'revolute' });
      expect(Joint3DDef.deserialize({ ...ends, kind: 'fixed' }, 'j')).toStrictEqual({ ...ends, kind: 'fixed' });
    });

    it.each([
      [{ kind: 'weld' }, 'unknown kind'],
      [{ kind: 'rope' }, 'rope without a length'],
      [{ kind: 'rope', length: -1 }, 'negative length'],
      [{ kind: 'spring', restLength: 1, stiffness: 1 }, 'spring without damping'],
      [{ kind: 'prismatic' }, 'prismatic without an axis'],
      [{ axis: { x: 0, y: 0, z: 0 }, kind: 'prismatic' }, 'zero prismatic axis'],
      [{ axis: { x: 0, y: 1 }, kind: 'prismatic' }, 'axis without z'],
      [{ kind: 'revolute' }, 'revolute without an axis'],
      [{ axis: { x: 0, y: 0, z: 0 }, kind: 'revolute' }, 'zero revolute axis'],
      [{ axis, axisB: { x: 0, y: 0, z: 0 }, kind: 'revolute' }, 'zero revolute axisB'],
      [{ axis, kind: 'revolute', limits: [1, -1] }, 'limits with min above max'],
      [{ axis, kind: 'revolute', limits: [1] }, 'limits with one bound'],
      [{ axis, kind: 'revolute', motor: { damping: 1 } }, 'motor without stiffness'],
      [{ axis, kind: 'revolute', motor: { damping: -1, stiffness: 1 } }, 'negative motor damping'],
      [{ kind: 'fixed', rotation: { w: 1, x: 0, y: 0 } }, 'fixed rotation without z'],
      [{ a: 'x', kind: 'fixed' }, 'endpoint that is not an entity id'],
    ])('rejects %j (%s)', (extra, _why) => {
      const base = { a: eid(1), anchorA: { x: 0, y: 0, z: 0 }, anchorB: { x: 0, y: 0, z: 0 }, b: eid(2) };
      expect(() => Joint3DDef.deserialize({ ...base, ...extra }, 'j')).toThrow();
    });

    it('rejects a joint from an entity to itself', () => {
      expect(() => Joint3DDef.deserialize({ ...ends, b: ends.a, kind: 'spherical' }, 'j')).toThrow();
    });

    it('rejects a missing anchor, and a 2D anchor', () => {
      expect(() => Joint3DDef.deserialize({ a: ends.a, b: ends.b, kind: 'spherical' }, 'j')).toThrow();
      expect(() => Joint3DDef.deserialize({ ...ends, anchorA: { x: 0, y: 0 }, kind: 'spherical' }, 'j')).toThrow();
    });
  });

  describe('coexistence with the 2D module', () => {
    it('registers every 2D and 3D component in one world with no name clash', () => {
      const world = new EcsWorld();
      const registered = [
        world.registerComponent(PositionDef),
        world.registerComponent(RotationDef),
        world.registerComponent(BodyVelocityDef),
        world.registerComponent(ColliderDef),
        world.registerComponent(ExternalForceDef),
        world.registerComponent(ExternalImpulseDef),
        world.registerComponent(JointDef),
        world.registerComponent(RigidBodyDef),
        world.registerComponent(Position3DDef),
        world.registerComponent(Rotation3DDef),
        world.registerComponent(BodyVelocity3DDef),
        world.registerComponent(Collider3DDef),
        world.registerComponent(ExternalForce3DDef),
        world.registerComponent(ExternalImpulse3DDef),
        world.registerComponent(Joint3DDef),
        world.registerComponent(RigidBody3DDef),
      ];
      expect(new Set(registered)).toHaveProperty('size', 16);
      const crate = world.createEntity();
      world.getStore(RigidBodyDef).set(crate, { type: 'dynamic' });
      world.getStore(RigidBody3DDef).set(crate, { type: 'fixed' });
      expect(world.getStore(RigidBodyDef).get(crate)).toEqual({ type: 'dynamic' });
      expect(world.getStore(RigidBody3DDef).get(crate)).toEqual({ type: 'fixed' });
    });
  });
});
