import type { ComponentDef, EntityId } from '#index';
import type { Quat, Vec3 } from '../math';

import { asBoolean, asEntityId, asNumber, asObject } from '#validation';

import {
  asNonNegative,
  asOneOf,
  asQuat,
  asVec3,
  compact,
  optional,
  optionalBoolean,
  optionalNumber,
} from './validate';

/** A motor that drives a joint towards a `velocity`, a `target`, or both. */
export interface JointMotor3D {
  damping: number;
  stiffness: number;
  /** Target position: radians for a revolute joint, units for a prismatic one. */
  target?: number;
  /** Target speed: radians or units per second. */
  velocity?: number;
}

/** The lower and upper bound of a joint's travel: `[min, max]`. */
export type JointLimits3D = readonly [min: number, max: number];

/** The fields every kind of {@link Joint3D} has: its two bodies, where it attaches on each, and how they interact. */
export interface JointBase3D {
  /** The first body's entity. */
  a: EntityId;
  /** Where the joint attaches on body `a`, in its local frame. */
  anchorA: Vec3;
  /** Where the joint attaches on body `b`, in its local frame. */
  anchorB: Vec3;
  /** The second body's entity. */
  b: EntityId;
  /** Whether the two bodies still collide with each other. Default false. */
  contactsEnabled?: boolean;
  /**
   * Solve the joint with the reduced-coordinate solver: stiffer for chains,
   * but it refuses loops. Default false.
   */
  multibody?: boolean;
}

/**
 * A joint between the bodies of two entities, on an entity of its own. It
 * exists while both bodies do; removing the joint's entity removes it.
 *
 * - `fixed` — welds the bodies; `rotation` is the orientation of body `b`
 *   relative to body `a` that the weld holds.
 * - `spherical` — a ball and socket: the anchors stay together, the bodies turn freely.
 * - `revolute` — a hinge about `axis` (in body `a`'s frame; `axisB` is the same
 *   axis in body `b`'s, `axis` by default), with optional `limits` (radians) and `motor`.
 * - `prismatic` — a slider along `axis`, with optional `limits` (units) and `motor`.
 * - `rope` — keeps the anchors no further apart than `length`.
 * - `spring` — pulls the anchors towards `restLength` apart.
 */
export type Joint3D
  = | (JointBase3D & { kind: 'fixed'; rotation?: Quat })
    | (JointBase3D & { kind: 'spherical' })
    | (JointBase3D & { kind: 'revolute'; axis: Vec3; axisB?: Vec3; limits?: JointLimits3D; motor?: JointMotor3D })
    | (JointBase3D & { kind: 'prismatic'; axis: Vec3; limits?: JointLimits3D; motor?: JointMotor3D })
    | (JointBase3D & { kind: 'rope'; length: number })
    | (JointBase3D & { kind: 'spring'; damping: number; restLength: number; stiffness: number });

const JOINT_KINDS = ['fixed', 'spherical', 'revolute', 'prismatic', 'rope', 'spring'] as const;

function parseLimits(raw: unknown, label: string): JointLimits3D {
  if (!Array.isArray(raw) || raw.length !== 2)
    throw new TypeError(`${label} must be a [min, max] pair.`);
  const min = asNumber(raw[0], `${label}[0]`);
  const max = asNumber(raw[1], `${label}[1]`);
  if (min > max)
    throw new RangeError(`${label} must have min <= max, got [${min}, ${max}].`);
  return [min, max];
}

function parseMotor(raw: unknown, label: string): JointMotor3D {
  const obj = asObject(raw, label);
  return compact({
    damping: asNonNegative(obj.damping, `${label}.damping`),
    stiffness: asNonNegative(obj.stiffness, `${label}.stiffness`),
    target: optionalNumber(obj, 'target', label),
    velocity: optionalNumber(obj, 'velocity', label),
  });
}

function parseAxis(raw: unknown, label: string): Vec3 {
  const axis = asVec3(raw, label);
  if (axis.x === 0 && axis.y === 0 && axis.z === 0)
    throw new RangeError(`${label} must not be the zero vector.`);
  return axis;
}

function validate(raw: unknown, label: string): Joint3D {
  const obj = asObject(raw, label);
  const kind = asOneOf(obj.kind, `${label}.kind`, JOINT_KINDS);
  const a = asEntityId(obj.a, `${label}.a`);
  const b = asEntityId(obj.b, `${label}.b`);
  if (a === b)
    throw new RangeError(`${label} must join two different entities.`);
  const base = {
    a,
    anchorA: asVec3(obj.anchorA, `${label}.anchorA`),
    anchorB: asVec3(obj.anchorB, `${label}.anchorB`),
    b,
    contactsEnabled: optionalBoolean(obj, 'contactsEnabled', label),
    multibody: optional(obj.multibody, `${label}.multibody`, asBoolean),
  };
  switch (kind) {
    case 'fixed':
      return compact({ ...base, kind, rotation: optional(obj.rotation, `${label}.rotation`, asQuat) });
    case 'spherical':
      return compact({ ...base, kind });
    case 'revolute':
      return compact({
        ...base,
        axis: parseAxis(obj.axis, `${label}.axis`),
        axisB: optional(obj.axisB, `${label}.axisB`, parseAxis),
        kind,
        limits: optional(obj.limits, `${label}.limits`, parseLimits),
        motor: optional(obj.motor, `${label}.motor`, parseMotor),
      });
    case 'prismatic':
      return compact({
        ...base,
        axis: parseAxis(obj.axis, `${label}.axis`),
        kind,
        limits: optional(obj.limits, `${label}.limits`, parseLimits),
        motor: optional(obj.motor, `${label}.motor`, parseMotor),
      });
    case 'rope':
      return compact({ ...base, kind, length: asNonNegative(obj.length, `${label}.length`) });
    case 'spring':
      return compact({
        ...base,
        damping: asNonNegative(obj.damping, `${label}.damping`),
        kind,
        restLength: asNonNegative(obj.restLength, `${label}.restLength`),
        stiffness: asNonNegative(obj.stiffness, `${label}.stiffness`),
      });
  }
}

/** Component def for {@link Joint3D}. */
export const Joint3DDef: ComponentDef<Joint3D> = {
  name: 'joint3d',
  deserialize: validate,
  serialize: value => structuredClone(value),
};
