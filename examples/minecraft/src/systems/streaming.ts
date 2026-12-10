import type { SchedulableSystem } from '@pierre/ecs';

import type { GameState } from '../game';

import { Position3DDef } from '../components';
import { placeAtSpawn } from '../game';

/**
 * Streams the world's data around the player: unloads the chunk columns left
 * behind, starts the generation of the nearest missing ones, and applies those
 * finished, within the streamer's budgets. Then, if the player is held at spawn
 * and the spawn chunk's data has arrived, places them on its surface.
 */
export const streamingSystem: SchedulableSystem<GameState> = {
  name: 'streaming',
  runAfter: ['movement'],
  run(ctx) {
    const pos = ctx.playerId == null ? undefined : ctx.world.getStore(Position3DDef).get(ctx.playerId);
    ctx.world.dataStreamer.update(pos ? [pos] : []);
    placeAtSpawn(ctx);
  },
};
