import type { ComponentDef } from '#index';

import { simpleComponent } from '#index';

/**
 * A force `x` / `y` / `z` and a torque `torqueX` / `torqueY` / `torqueZ`, as
 * applied by {@link ExternalForce3DDef} and {@link ExternalImpulse3DDef}.
 */
export interface ExternalLoad3D {
  torqueX: number;
  torqueY: number;
  torqueZ: number;
  x: number;
  y: number;
  z: number;
}

const LOAD_FIELDS = {
  torqueX: 'number',
  torqueY: 'number',
  torqueZ: 'number',
  x: 'number',
  y: 'number',
  z: 'number',
} as const;

/**
 * Component def for a force applied to the body on every step while the
 * component is present: a constant push, not a one-off.
 */
export const ExternalForce3DDef: ComponentDef<ExternalLoad3D> = simpleComponent<ExternalLoad3D>(
  'external-force3d',
  LOAD_FIELDS,
);

/**
 * Component def for an impulse applied to the body once, at the next step; the
 * step then removes the component.
 */
export const ExternalImpulse3DDef: ComponentDef<ExternalLoad3D> = simpleComponent<ExternalLoad3D>(
  'external-impulse3d',
  LOAD_FIELDS,
);
