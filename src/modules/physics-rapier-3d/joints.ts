import type { Vec3 } from '../math';
import type { Joint3D, JointMotor3D } from './joint';
import type { RapierApi3D, RapierJoint3D, RapierJointData3D, RapierVector3D } from './rapier-api';

import { toRapierRotation } from './shapes';

const IDENTITY = { w: 1, x: 0, y: 0, z: 0 };

/** An axis as a unit vector, so Rapier is never given a length it may read as a scale. */
function unitAxis(axis: Vec3): RapierVector3D {
  const length = Math.hypot(axis.x, axis.y, axis.z);
  if (!(length > 0) || !Number.isFinite(length))
    throw new RangeError('a joint axis must be a non-zero, finite vector.');
  return { x: axis.x / length, y: axis.y / length, z: axis.z / length };
}

/** Build the Rapier joint description of a joint component. */
export function buildJointData(rapier: RapierApi3D, def: Joint3D): RapierJointData3D {
  const { JointData } = rapier;
  switch (def.kind) {
    case 'fixed':
      // Rapier welds frame 1 of body a onto frame 2 of body b, so `rotation` goes on frame 1.
      return JointData.fixed(def.anchorA, toRapierRotation(def.rotation), def.anchorB, IDENTITY);
    case 'spherical':
      return JointData.spherical(def.anchorA, def.anchorB);
    case 'revolute':
      return def.axisB
        ? JointData.revoluteWithAxes(def.anchorA, def.anchorB, unitAxis(def.axis), unitAxis(def.axisB))
        : JointData.revolute(def.anchorA, def.anchorB, unitAxis(def.axis));
    case 'prismatic': {
      const data = JointData.prismatic(def.anchorA, def.anchorB, unitAxis(def.axis));
      // Prismatic limits travel in the description, the only place a multibody joint can take them.
      if (def.limits) {
        data.limitsEnabled = true;
        data.limits = [def.limits[0], def.limits[1]];
      }
      return data;
    }
    case 'rope':
      return JointData.rope(def.length, def.anchorA, def.anchorB);
    case 'spring':
      return JointData.spring(def.restLength, def.stiffness, def.damping, def.anchorA, def.anchorB);
  }
}

function configureMotor(joint: RapierJoint3D, motor: JointMotor3D): void {
  if (motor.target === undefined && motor.velocity !== undefined)
    joint.configureMotorVelocity?.(motor.velocity, motor.damping);
  else
    joint.configureMotor?.(motor.target ?? 0, motor.velocity ?? 0, motor.stiffness, motor.damping);
}

/**
 * Apply what a Rapier joint description cannot carry: contacts between the
 * bodies, revolute limits and the motor. Rapier's multibody joints expose no
 * revolute limits and no motor, so those are left out and named in the result.
 * @returns The options that could not be applied, or `undefined` when all were.
 */
export function configureJoint(joint: RapierJoint3D, def: Joint3D): string | undefined {
  joint.setContactsEnabled(def.contactsEnabled ?? false);
  if (def.kind !== 'revolute' && def.kind !== 'prismatic')
    return undefined;
  const ignored: string[] = [];
  if (def.kind === 'revolute' && def.limits) {
    if (def.multibody)
      ignored.push('limits');
    else
      joint.setLimits?.(def.limits[0], def.limits[1]);
  }
  if (def.motor) {
    if (def.multibody)
      ignored.push('motor');
    else
      configureMotor(joint, def.motor);
  }
  return ignored.length > 0 ? ignored.join(' and ') : undefined;
}
