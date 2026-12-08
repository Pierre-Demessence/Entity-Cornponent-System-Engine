import type { ComponentDef, EntityId } from '#index';
import type { PhysicsPoint } from './point';

import { asBoolean, asEntityId, asNumber, asObject } from '#validation';

import {
  asNonNegative,
  asOneOf,
  asPoint,
  compact,
  optional,
  optionalBoolean,
  optionalNumber,
} from './validate';

/** A motor that drives a joint towards a `velocity`, a `target`, or both. */
export interface JointMotor {
  damping: number;
  stiffness: number;
  /** Target position: radians for a revolute joint, units for a prismatic one. */
  target?: number;
  /** Target speed: radians or units per second. */
  velocity?: number;
}

/** The lower and upper bound of a joint's travel: `[min, max]`. */
export type JointLimits = readonly [min: number, max: number];

/** The fields every kind of {@link Joint} has: its two bodies, where it attaches on each, and how they interact. */
export interface JointBase {
  /** The first body's entity. */
  a: EntityId;
  /** Where the joint attaches on body `a`, in its local frame. */
  anchorA: PhysicsPoint;
  /** Where the joint attaches on body `b`, in its local frame. */
  anchorB: PhysicsPoint;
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
 * - `fixed` — welds the bodies; `angle` is the rotation between the frames.
 * - `revolute` — a hinge, with optional `limits` (radians) and `motor`.
 * - `prismatic` — a slider along `axis`, with optional `limits` (units) and `motor`.
 * - `rope` — keeps the anchors no further apart than `length`.
 * - `spring` — pulls the anchors towards `restLength` apart.
 */
export type Joint
  = | (JointBase & { kind: 'fixed'; angle?: number })
    | (JointBase & { kind: 'revolute'; limits?: JointLimits; motor?: JointMotor })
    | (JointBase & { kind: 'prismatic'; axis: PhysicsPoint; limits?: JointLimits; motor?: JointMotor })
    | (JointBase & { kind: 'rope'; length: number })
    | (JointBase & { kind: 'spring'; damping: number; restLength: number; stiffness: number });

const JOINT_KINDS = ['fixed', 'revolute', 'prismatic', 'rope', 'spring'] as const;

function parseLimits(raw: unknown, label: string): JointLimits {
  if (!Array.isArray(raw) || raw.length !== 2)
    throw new TypeError(`${label} must be a [min, max] pair.`);
  const min = asNumber(raw[0], `${label}[0]`);
  const max = asNumber(raw[1], `${label}[1]`);
  if (min > max)
    throw new RangeError(`${label} must have min <= max, got [${min}, ${max}].`);
  return [min, max];
}

function parseMotor(raw: unknown, label: string): JointMotor {
  const obj = asObject(raw, label);
  return compact({
    damping: asNonNegative(obj.damping, `${label}.damping`),
    stiffness: asNonNegative(obj.stiffness, `${label}.stiffness`),
    target: optionalNumber(obj, 'target', label),
    velocity: optionalNumber(obj, 'velocity', label),
  });
}

function parseAxis(raw: unknown, label: string): PhysicsPoint {
  const axis = asPoint(raw, label);
  if (axis.x === 0 && axis.y === 0)
    throw new RangeError(`${label} must not be the zero vector.`);
  return axis;
}

function validate(raw: unknown, label: string): Joint {
  const obj = asObject(raw, label);
  const kind = asOneOf(obj.kind, `${label}.kind`, JOINT_KINDS);
  const a = asEntityId(obj.a, `${label}.a`);
  const b = asEntityId(obj.b, `${label}.b`);
  if (a === b)
    throw new RangeError(`${label} must join two different entities.`);
  const base = {
    a,
    anchorA: asPoint(obj.anchorA, `${label}.anchorA`),
    anchorB: asPoint(obj.anchorB, `${label}.anchorB`),
    b,
    contactsEnabled: optionalBoolean(obj, 'contactsEnabled', label),
    multibody: optional(obj.multibody, `${label}.multibody`, asBoolean),
  };
  switch (kind) {
    case 'fixed':
      return compact({ ...base, angle: optionalNumber(obj, 'angle', label), kind });
    case 'revolute':
      return compact({
        ...base,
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

/** Component def for {@link Joint}. */
export const JointDef: ComponentDef<Joint> = {
  name: 'joint',
  deserialize: validate,
  serialize: value => structuredClone(value),
};
