import type { Joint, JointMotor } from './joint';
import type { RapierApi2D, RapierJoint, RapierJointData } from './rapier-api';

/** Build the Rapier joint description of a joint component. */
export function buildJointData(rapier: RapierApi2D, def: Joint): RapierJointData {
  const { JointData } = rapier;
  switch (def.kind) {
    case 'fixed':
      // Rapier welds frame 1 of body a onto frame 2 of body b, so `angle` goes on frame 1.
      return JointData.fixed(def.anchorA, def.angle ?? 0, def.anchorB, 0);
    case 'revolute':
      return JointData.revolute(def.anchorA, def.anchorB);
    case 'prismatic': {
      const data = JointData.prismatic(def.anchorA, def.anchorB, def.axis);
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

function configureMotor(joint: RapierJoint, motor: JointMotor): void {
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
export function configureJoint(joint: RapierJoint, def: Joint): string | undefined {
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
