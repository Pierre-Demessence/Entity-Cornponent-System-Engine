import type { ComponentDef } from '#index';

import { simpleComponent } from '#index';

/** A force `x` / `y` and a `torque`, as applied by {@link ExternalForceDef} and {@link ExternalImpulseDef}. */
export interface ExternalLoad { torque: number; x: number; y: number }

/**
 * Component def for a force applied to the body on every step while the
 * component is present: a constant push, not a one-off.
 */
export const ExternalForceDef: ComponentDef<ExternalLoad> = simpleComponent<ExternalLoad>(
  'external-force',
  { torque: 'number', x: 'number', y: 'number' },
);

/**
 * Component def for an impulse applied to the body once, at the next step; the
 * step then removes the component.
 */
export const ExternalImpulseDef: ComponentDef<ExternalLoad> = simpleComponent<ExternalLoad>(
  'external-impulse',
  { torque: 'number', x: 'number', y: 'number' },
);
