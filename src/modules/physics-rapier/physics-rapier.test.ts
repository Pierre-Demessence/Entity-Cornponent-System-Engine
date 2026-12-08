import type { Collider, ColliderShape, Joint, RigidBody } from './index';

import { describe, expect, it } from 'vitest';

import { eid } from '#test-utils';

import {
  BodyVelocityDef,
  ColliderDef,
  ExternalForceDef,
  ExternalImpulseDef,
  JointDef,
  RigidBodyDef,
} from './index';

const box: ColliderShape = { h: 2, kind: 'box', w: 4 };

function roundTrip<T>(def: { deserialize: (raw: unknown, label: string) => T; serialize: (value: T) => unknown }, value: T): T {
  return def.deserialize(JSON.parse(JSON.stringify(def.serialize(value))), 'c');
}

describe('@pierre/ecs/modules/physics-rapier components', () => {
  describe('rigidBodyDef', () => {
    it('round-trips every field through JSON', () => {
      const body: RigidBody = {
        angularDamping: 0.5,
        canSleep: false,
        ccd: true,
        dominance: -3,
        gravityScale: 0,
        linearDamping: 0.1,
        lockRotation: true,
        lockX: true,
        lockY: false,
        type: 'kinematic-velocity',
      };
      expect(roundTrip(RigidBodyDef, body)).toEqual(body);
    });

    it('keeps only the fields that were given', () => {
      expect(RigidBodyDef.deserialize({ type: 'fixed' }, 'b')).toStrictEqual({ type: 'fixed' });
    });

    it('requires position', () => {
      expect(RigidBodyDef.requires).toEqual(['position']);
    });

    it.each([
      [{ type: 'static' }, 'unknown type'],
      [{}, 'missing type'],
      [{ angularDamping: -1, type: 'dynamic' }, 'negative damping'],
      [{ dominance: 128, type: 'dynamic' }, 'dominance out of range'],
      [{ dominance: 1.5, type: 'dynamic' }, 'fractional dominance'],
      [{ gravityScale: Number.NaN, type: 'dynamic' }, 'non-finite gravity scale'],
      [{ ccd: 1, type: 'dynamic' }, 'non-boolean flag'],
    ])('rejects %j (%s)', (raw, _why) => {
      expect(() => RigidBodyDef.deserialize(raw, 'b')).toThrow();
    });
  });

  describe('colliderDef', () => {
    it('requires position', () => {
      expect(ColliderDef.requires).toEqual(['position']);
    });

    it('round-trips a fully loaded collider through JSON', () => {
      const collider: Collider = {
        collisionEvents: true,
        contactForceThreshold: 10,
        friction: 0.4,
        groups: { filter: 0xFFFF, memberships: 0b10 },
        mass: 3,
        offset: { angle: 0.5, x: 1, y: -2 },
        parent: eid(4),
        restitution: 0.2,
        sensor: false,
        shape: box,
        solverGroups: { filter: 1, memberships: 1 },
      };
      expect(roundTrip(ColliderDef, collider)).toEqual(collider);
    });

    const shapes: ColliderShape[] = [
      { kind: 'circle', radius: 3 },
      { borderRadius: 0.5, h: 2, kind: 'box', w: 4 },
      { height: 6, kind: 'capsule', radius: 1 },
      { a: { x: 0, y: 0 }, b: { x: 5, y: 1 }, kind: 'segment' },
      { a: { x: 0, y: 0 }, b: { x: 4, y: 0 }, borderRadius: 0.1, c: { x: 0, y: 3 }, kind: 'triangle' },
      { borderRadius: 0.2, kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 3 }] },
      { kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 2 }] },
      { height: 2, heights: [0, 1, 0.5, 2], kind: 'heightfield', width: 30 },
      {
        kind: 'compound',
        parts: [
          { angle: 0, shape: { kind: 'circle', radius: 1 }, x: 0, y: 0 },
          { angle: 0.3, shape: { h: 1, kind: 'box', w: 6 }, x: 2, y: 1 },
        ],
      },
    ];

    it.each(shapes.map(shape => [shape.kind, shape] as const))('builds a %s shape and round-trips it', (_kind, shape) => {
      expect(roundTrip(ColliderDef, { shape }).shape).toEqual(shape);
    });

    it.each([
      [{ shape: { kind: 'hexagon' } }, 'unknown shape kind'],
      [{ shape: { kind: 'circle', radius: -1 } }, 'negative radius'],
      [{ shape: { h: 1, kind: 'box', w: -1 } }, 'negative box width'],
      [{ shape: { height: -1, kind: 'capsule', radius: 1 } }, 'negative capsule height'],
      [{ shape: { borderRadius: -1, h: 1, kind: 'box', w: 1 } }, 'negative border radius'],
      [{ shape: { height: 1, heights: [0, 1], kind: 'heightfield', width: -5 } }, 'negative heightfield width'],
      [{ shape: { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] } }, 'polygon with two points'],
      [{ shape: { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }] } }, 'collinear polygon'],
      [{ shape: { kind: 'polygon', points: [{ x: 3, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 3 }] } }, 'coincident polygon'],
      [{ shape: { kind: 'polyline', points: [{ x: 0, y: 0 }] } }, 'one-point polyline'],
      [{ shape: { height: 1, heights: [1], kind: 'heightfield', width: 1 } }, 'one-sample heightfield'],
      [{ shape: { kind: 'compound', parts: [] } }, 'empty compound'],
      [
        { shape: { kind: 'compound', parts: [{ angle: 0, shape: { kind: 'compound', parts: [] }, x: 0, y: 0 }] } },
        'nested compound',
      ],
      [{ density: 1, mass: 1, shape: box }, 'density with mass'],
      [{ density: -1, shape: box }, 'negative density'],
      [{ friction: -0.1, shape: box }, 'negative friction'],
      [{ restitution: -0.1, shape: box }, 'negative restitution'],
      [{ contactForceThreshold: -1, shape: box }, 'negative contact force threshold'],
      [{ mass: -1, shape: box }, 'negative mass'],
      [{ groups: { filter: 0x1_0000, memberships: 1 }, shape: box }, 'group mask over 16 bits'],
      [{ groups: { filter: 1 }, shape: box }, 'groups without memberships'],
      [{ offset: { x: 1, y: 2 }, shape: box }, 'offset without angle'],
      [{ parent: 'a', shape: box }, 'parent that is not an entity id'],
      [{}, 'missing shape'],
    ])('rejects %j (%s)', (raw, _why) => {
      expect(() => ColliderDef.deserialize(raw, 'c')).toThrow();
    });

    it('accepts a polygon whose points are nearly, but not, collinear', () => {
      expect(() => ColliderDef.deserialize(
        { shape: { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 10, y: 0.01 }, { x: 20, y: 0 }] } },
        'c',
      )).not.toThrow();
    });
  });

  describe('bodyVelocityDef', () => {
    it('round-trips', () => {
      const velocity = { angular: 0.5, vx: 1.5, vy: -2 };
      expect(roundTrip(BodyVelocityDef, velocity)).toEqual(velocity);
    });

    it('has its own name, apart from the motion module\'s velocity', () => {
      expect(BodyVelocityDef.name).toBe('body-velocity');
    });

    it('rejects a missing field', () => {
      expect(() => BodyVelocityDef.deserialize({ vx: 1, vy: 1 }, 'v')).toThrow();
    });
  });

  describe('externalForceDef and externalImpulseDef', () => {
    it('round-trip and have distinct names', () => {
      const load = { torque: 2, x: 3, y: -4 };
      expect(roundTrip(ExternalForceDef, load)).toEqual(load);
      expect(roundTrip(ExternalImpulseDef, load)).toEqual(load);
      expect(ExternalForceDef.name).not.toBe(ExternalImpulseDef.name);
    });

    it('rejects a missing torque', () => {
      expect(() => ExternalForceDef.deserialize({ x: 1, y: 1 }, 'f')).toThrow();
      expect(() => ExternalImpulseDef.deserialize({ x: 1, y: 1 }, 'i')).toThrow();
    });
  });

  describe('jointDef', () => {
    const ends = { a: eid(1), anchorA: { x: 1, y: 0 }, anchorB: { x: -1, y: 0 }, b: eid(2) };

    const joints: Joint[] = [
      { ...ends, angle: 0.5, contactsEnabled: true, kind: 'fixed' },
      { ...ends, kind: 'revolute', limits: [-1, 1], motor: { damping: 2, stiffness: 0, velocity: 3 } },
      { ...ends, axis: { x: 1, y: 0 }, kind: 'prismatic', limits: [0, 5], motor: { damping: 1, stiffness: 4, target: 2 } },
      { ...ends, kind: 'rope', length: 6, multibody: true },
      { ...ends, damping: 0.5, kind: 'spring', restLength: 3, stiffness: 20 },
    ];

    it.each(joints.map(joint => [joint.kind, joint] as const))('round-trips a %s joint through JSON', (_kind, joint) => {
      expect(roundTrip(JointDef, joint)).toEqual(joint);
    });

    it('keeps only the fields that were given', () => {
      expect(JointDef.deserialize({ ...ends, kind: 'revolute' }, 'j')).toStrictEqual({ ...ends, kind: 'revolute' });
    });

    it.each([
      [{ kind: 'weld' }, 'unknown kind'],
      [{ kind: 'rope' }, 'rope without a length'],
      [{ kind: 'rope', length: -1 }, 'negative length'],
      [{ kind: 'spring', restLength: 1, stiffness: 1 }, 'spring without damping'],
      [{ kind: 'prismatic' }, 'prismatic without an axis'],
      [{ axis: { x: 0, y: 0 }, kind: 'prismatic' }, 'zero axis'],
      [{ kind: 'revolute', limits: [1, -1] }, 'limits with min above max'],
      [{ kind: 'revolute', limits: [1] }, 'limits with one bound'],
      [{ kind: 'revolute', motor: { damping: 1 } }, 'motor without stiffness'],
      [{ kind: 'revolute', motor: { damping: -1, stiffness: 1 } }, 'negative motor damping'],
      [{ a: 'x', kind: 'fixed' }, 'endpoint that is not an entity id'],
    ])('rejects %j (%s)', (extra, _why) => {
      const base = { a: eid(1), anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, b: eid(2) };
      expect(() => JointDef.deserialize({ ...base, ...extra }, 'j')).toThrow();
    });

    it('rejects a joint from an entity to itself', () => {
      expect(() => JointDef.deserialize({ ...ends, b: ends.a, kind: 'fixed' }, 'j')).toThrow();
    });

    it('rejects a missing anchor', () => {
      expect(() => JointDef.deserialize({ a: ends.a, b: ends.b, kind: 'fixed' }, 'j')).toThrow();
    });
  });
});
