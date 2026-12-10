import type { SchedulableSystem } from '@pierre/ecs';
import type { Gizmos } from '@pierre/ecs/modules/debug';

import type { GameState } from './game';

/**
 * Feeds Rapier's debug lines into the gizmos each tick, after the physics step.
 * Type-only imports keep the debug module out of a production bundle; main.ts
 * loads it with a guarded dynamic import. `debugRender` is skipped while the
 * `physics` group is off, so the overlay costs nothing until it is shown.
 */
export function physicsDebugSystem(gizmos: Gizmos): SchedulableSystem<GameState> {
  return {
    name: 'debug-physics',
    runAfter: ['physics'],
    run(state) {
      gizmos.advance(state.dtMs);
      if (!gizmos.isGroupEnabled('physics'))
        return;
      const { colors, vertices } = state.physics.world.debugRender();
      gizmos.lineBuffers({ colors, vertices }, { dims: 2, group: 'physics' });
    },
  };
}
