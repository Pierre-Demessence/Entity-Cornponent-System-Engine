import type { SchedulableSystem } from '@pierre/ecs';

import type { GameState } from '../game';

import { Position3DDef } from '../components';
import { placeAtSpawn } from '../game';
import { reloadStaleMeshes } from '../mesh-streamer';

/**
 * Streams the world around the player: the data first (chunk columns left
 * behind are unloaded, the nearest missing ones generated, finished ones applied
 * within the streamer's budgets), then the meshes of the columns whose
 * neighbourhood has its data and light, then a new mesh for every column an edit
 * changed. If the player is held at spawn and the spawn chunk's data has
 * arrived, it places them on its surface. Last, the light of the chunks the data
 * streamer loaded or unloaded: one job a tick, and only when it fits in the
 * tick's 4 ms, since one job is the most expensive piece of the tick. A long backlog (the
 * world just opened or reset) is lit faster, whatever the time.
 */
export const streamingSystem: SchedulableSystem<GameState> = {
  name: 'streaming',
  runAfter: ['movement'],
  run(ctx) {
    const start = performance.now();
    const world = ctx.world;
    const pos = ctx.playerId == null ? undefined : world.getStore(Position3DDef).get(ctx.playerId);
    const sources = pos ? [pos] : [];
    world.dataStreamer.update(sources);
    world.meshStreamer.update(sources);
    reloadStaleMeshes(world);
    placeAtSpawn(ctx);
    world.lightQueue.tick(world.lightPerTick, start + world.lightTickMs);
  },
};
