import type { ComponentDef } from '#index';

import { asObject } from '#validation';

import {
  asIntegerInRange,
  asOneOf,
  compact,
  optional,
  optionalBoolean,
  optionalNonNegative,
  optionalNumber,
} from './validate';

/**
 * How a body moves:
 * - `dynamic` — solved by the simulation.
 * - `fixed` — never moves.
 * - `kinematic-position` — follows `Position3DDef` / `Rotation3DDef`, pushing what it meets.
 * - `kinematic-velocity` — driven by `BodyVelocity3DDef`, pushing what it meets.
 */
export type RigidBodyType3D = 'dynamic' | 'fixed' | 'kinematic-position' | 'kinematic-velocity';

const RIGID_BODY_TYPES: readonly RigidBodyType3D[] = ['dynamic', 'fixed', 'kinematic-position', 'kinematic-velocity'];

/** Rapier accepts dominance groups from -127 to 127. */
const DOMINANCE_RANGE = asIntegerInRange(-127, 127);

/** Rigid-body settings of an entity; the colliders carry its shape. */
export interface RigidBody3D {
  /** Dampens angular velocity over time. Default 0. */
  angularDamping?: number;
  /** When false the body never falls asleep. Default true. */
  canSleep?: boolean;
  /** Continuous collision detection, so a fast body does not tunnel through thin walls. Default false. */
  ccd?: boolean;
  /** Higher groups win contacts: a body never gets pushed by a lower group. Default 0. */
  dominance?: number;
  /** Multiplies the world gravity for this body. Default 1. */
  gravityScale?: number;
  /** Dampens linear velocity over time. Default 0. */
  linearDamping?: number;
  /** The body cannot rotate about any axis; the same as setting `lockRotationX`, `lockRotationY` and `lockRotationZ`. */
  lockRotation?: boolean;
  /** The body cannot rotate about the x axis. */
  lockRotationX?: boolean;
  /** The body cannot rotate about the y axis. */
  lockRotationY?: boolean;
  /** The body cannot rotate about the z axis. */
  lockRotationZ?: boolean;
  /** The body cannot move along x. */
  lockX?: boolean;
  /** The body cannot move along y. */
  lockY?: boolean;
  /** The body cannot move along z. */
  lockZ?: boolean;
  type: RigidBodyType3D;
}

function validate(raw: unknown, label: string): RigidBody3D {
  const obj = asObject(raw, label);
  return compact({
    angularDamping: optionalNonNegative(obj, 'angularDamping', label),
    canSleep: optionalBoolean(obj, 'canSleep', label),
    ccd: optionalBoolean(obj, 'ccd', label),
    dominance: optional(obj.dominance, `${label}.dominance`, DOMINANCE_RANGE),
    gravityScale: optionalNumber(obj, 'gravityScale', label),
    linearDamping: optionalNonNegative(obj, 'linearDamping', label),
    lockRotation: optionalBoolean(obj, 'lockRotation', label),
    lockRotationX: optionalBoolean(obj, 'lockRotationX', label),
    lockRotationY: optionalBoolean(obj, 'lockRotationY', label),
    lockRotationZ: optionalBoolean(obj, 'lockRotationZ', label),
    lockX: optionalBoolean(obj, 'lockX', label),
    lockY: optionalBoolean(obj, 'lockY', label),
    lockZ: optionalBoolean(obj, 'lockZ', label),
    type: asOneOf(obj.type, `${label}.type`, RIGID_BODY_TYPES),
  });
}

/**
 * Component def for {@link RigidBody3D}. An entity with this component, a
 * `Collider3DDef` and a `Position3DDef` is simulated by `RapierPhysics3D`.
 */
export const RigidBody3DDef: ComponentDef<RigidBody3D> = {
  name: 'rigid-body3d',
  deserialize: validate,
  requires: ['position3d'],
  serialize: value => compact({ ...value }),
};
