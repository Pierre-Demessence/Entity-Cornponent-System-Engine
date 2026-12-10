import type { SchedulableSystem } from '@pierre/ecs';

import type { GameState } from '../game';

import { Position3DDef } from '../components';
import { placeAtSpawn } from '../game';
import { reloadStaleMeshes } from '../mesh-streamer';

/**
 * Streams the world around the player: the data first (chunk columns left
 * behind are unloaded, the nearest missing ones generated, finished ones applied
 * within the streamer's budgets), then the meshes of the columns whose
 * neighbourhood has its data, then a new mesh for every column an edit changed.
 * Last, if the player is held at spawn and the spawn chunk's data has arrived,
 * places them on its surface.
 */
export const streamingSystem: SchedulableSystem<GameState> = {
  name: 'streaming',
  runAfter: ['movement'],
  run(ctx) {
    const pos = ctx.playerId == null ? undefined : ctx.world.getStore(Position3DDef).get(ctx.playerId);
    const sources = pos ? [pos] : [];
    ctx.world.dataStreamer.update(sources);
    ctx.world.meshStreamer.update(sources);
    reloadStaleMeshes(ctx.world);
    placeAtSpawn(ctx);
  },
};
