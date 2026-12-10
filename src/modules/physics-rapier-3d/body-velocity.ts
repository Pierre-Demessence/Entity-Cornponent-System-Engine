import type { ComponentDef } from '#index';

import { simpleComponent } from '#index';

/**
 * Velocity of a body: `vx` / `vy` / `vz` per second, and the angular velocity
 * as `angularX` / `angularY` / `angularZ`, the axis-angle vector in radians per
 * second. It is the simulation's own velocity: the step writes it back after
 * solving, and edits to it reach the body. It is separate from `Velocity3DDef`,
 * which the `motion-3d` integrator would also move.
 */
export interface BodyVelocity3D {
  angularX: number;
  angularY: number;
  angularZ: number;
  vx: number;
  vy: number;
  vz: number;
}

/** Component def for {@link BodyVelocity3D}. */
export const BodyVelocity3DDef: ComponentDef<BodyVelocity3D> = simpleComponent<BodyVelocity3D>(
  'body-velocity3d',
  {
    angularX: 'number',
    angularY: 'number',
    angularZ: 'number',
    vx: 'number',
    vy: 'number',
    vz: 'number',
  },
);
