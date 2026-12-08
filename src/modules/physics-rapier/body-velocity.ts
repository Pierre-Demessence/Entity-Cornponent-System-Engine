import type { ComponentDef } from '#index';

import { simpleComponent } from '#index';

/**
 * Velocity of a body: `vx` / `vy` per second, `angular` in radians per second.
 * It is the simulation's own velocity: the step writes it back after solving,
 * and edits to it reach the body. It is separate from `VelocityDef`, which the
 * `motion` integrator would also move.
 */
export interface BodyVelocity { angular: number; vx: number; vy: number }

/** Component def for {@link BodyVelocity}. */
export const BodyVelocityDef: ComponentDef<BodyVelocity> = simpleComponent<BodyVelocity>(
  'body-velocity',
  { angular: 'f32', vx: 'f32', vy: 'f32' },
);
