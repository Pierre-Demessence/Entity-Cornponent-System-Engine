import type { AsteroidsAction, AsteroidsEvent, GameState } from './game';

import { EventBus, Scheduler, TickRunner } from '@pierre/ecs';
import { makeAttachSystem } from '@pierre/ecs/modules/attach';
import { makeCooldownSystem } from '@pierre/ecs/modules/cooldown';
import { createInput, Key, KeyboardProvider } from '@pierre/ecs/modules/input';
import { makeLifetimeSystem } from '@pierre/ecs/modules/lifetime';
import { makeVelocityIntegrationSystem } from '@pierre/ecs/modules/motion';
import { makeParticleSystem } from '@pierre/ecs/modules/particles';
import { ContinuousHashGrid2D, makeGridSyncOnMove } from '@pierre/ecs/modules/spatial';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import {
  CELL_SIZE,
  despawn,
  makeWorld,
  resetGame,
  SCREEN_H,
  SCREEN_W,
} from './game';
import { render } from './render';
import {
  collisionSystem,
  inputSystem,
  thrustFlameSystem,
} from './systems';

const LOGIC_TICK_MS = 1000 / 60;

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';
  const vp = createViewport({ height: SCREEN_H, parent: container, width: SCREEN_W });
  const { canvas } = vp;
  canvas.style.display = 'block';
  canvas.style.background = '#000';
  const hint = document.createElement('div');
  hint.style.cssText = 'text-align:center;padding:8px;font:13px system-ui;color:#888';
  hint.textContent = '← → rotate  ·  ↑ thrust  ·  Space fire  ·  R restart';
  container.append(hint);

  const ctx2d = canvas.getContext('2d')!;
  const world = makeWorld();
  const grid = new ContinuousHashGrid2D(CELL_SIZE);
  const events = new EventBus<AsteroidsEvent>();
  const motionSystem = makeVelocityIntegrationSystem<GameState>({
    name: 'movement',
    boundary: { bounds: { height: SCREEN_H, width: SCREEN_W }, mode: 'wrap' },
    onMove: makeGridSyncOnMove({ cellSize: CELL_SIZE, grid: grid.grid }),
  });
  const lifetimeSystem = makeLifetimeSystem<GameState>({
    onExpire: despawn,
    runAfter: ['movement'],
  });
  const cooldownSystem = makeCooldownSystem<GameState>();
  const scheduler = new Scheduler<GameState>()
    .add(cooldownSystem)
    .add(inputSystem)
    .add(motionSystem)
    .add(makeParticleSystem<GameState>({ runAfter: ['movement'] }))
    .add(lifetimeSystem)
    .add(collisionSystem)
    .add(makeAttachSystem<GameState>({ runAfter: ['movement'] }))
    .add(thrustFlameSystem);
  const tickSource = new FixedIntervalTickSource(LOGIC_TICK_MS);

  const keyboard = new KeyboardProvider({
    preventDefaultCodes: [
      Key.ArrowLeft,
      Key.ArrowRight,
      Key.ArrowUp,
      Key.KeyA,
      Key.KeyD,
      Key.KeyW,
      Key.Space,
      Key.KeyR,
    ],
  });
  const input = createInput<AsteroidsAction>(
    {
      fire: [Key.Space],
      reset: [Key.KeyR],
      rotateLeft: [Key.ArrowLeft, Key.KeyA],
      rotateRight: [Key.ArrowRight, Key.KeyD],
      thrust: [Key.ArrowUp, Key.KeyW],
    },
    [keyboard],
  );

  const state: GameState = {
    dead: false,
    dtMs: LOGIC_TICK_MS,
    events,
    grid,
    input,
    score: 0,
    shipId: null,
    world,
  };

  resetGame(state);

  const tickRunner = new TickRunner<GameState>({
    scheduler,
    source: tickSource,
    getEvents: ctx => ctx.events,
    getWorld: () => state.world,
    onTickComplete: () => input.clearEdges(),
    contextFactory: () => {
      if (state.dead && input.justPressed('reset'))
        resetGame(state);
      return state;
    },
  });
  tickRunner.start();

  const renderTickSource = new AnimationFrameTickSource();
  const unsubscribeRender = renderTickSource.subscribe(() => {
    ctx2d.setTransform(vp.resolution, 0, 0, vp.resolution, 0, 0);
    render(ctx2d, state);
  });
  renderTickSource.start();

  return (): void => {
    input.dispose();
    unsubscribeRender();
    renderTickSource.stop();
    tickRunner.stop();
    vp.dispose();
    container.innerHTML = '';
  };
}
