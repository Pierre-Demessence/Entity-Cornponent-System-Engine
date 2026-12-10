import type { FlappyAction, GameState } from './game';

import { EventBus, Scheduler, TickRunner } from '@pierre/ecs';
import { createInput, Key, KeyboardProvider, Pointer, PointerProvider } from '@pierre/ecs/modules/input';
import { makeSpawner } from '@pierre/ecs/modules/spawner';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import { makeWorld, PIPE_SPAWN_MS, resetGame, SCREEN_H, SCREEN_W } from './game';
import { render } from './render';
import {
  collisionSystem,
  flapSystem,
  gravitySystem,
  motionSystem,
  pipeRecycleSystem,
  pipeSpawnSystem,
  scoreSystem,
} from './systems';

const LOGIC_TICK_MS = 1000 / 60;

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';
  const vp = createViewport({ height: SCREEN_H, parent: container, width: SCREEN_W });
  const { canvas } = vp;
  canvas.style.display = 'block';
  canvas.style.cursor = 'pointer';
  const hint = document.createElement('div');
  hint.style.cssText = 'text-align:center;padding:8px;font:13px system-ui;color:#9fb';
  hint.textContent = 'Click / Space / ↑ flap  ·  R restart';
  container.append(hint);

  const ctx2d = canvas.getContext('2d')!;
  const world = makeWorld();

  const scheduler = new Scheduler<GameState>()
    .add(flapSystem)
    .add(gravitySystem)
    .add(motionSystem)
    .add(pipeSpawnSystem)
    .add(scoreSystem)
    .add(pipeRecycleSystem)
    .add(collisionSystem);

  const keyboard = new KeyboardProvider({
    preventDefaultCodes: [Key.Space, Key.ArrowUp, Key.KeyR],
  });
  const pointer = new PointerProvider({ buttons: [0], project: vp.projectPointer, target: canvas });
  const input = createInput<FlappyAction>(
    {
      flap: [Key.Space, Key.ArrowUp, Pointer.LeftButton],
      reset: [Key.KeyR, Pointer.LeftButton],
    },
    [keyboard, pointer],
  );

  const state: GameState = {
    best: 0,
    birdId: null,
    dead: false,
    dtMs: LOGIC_TICK_MS,
    events: new EventBus<never>(),
    input,
    pipeSpawner: makeSpawner(() => PIPE_SPAWN_MS),
    score: 0,
    started: false,
    world,
  };

  resetGame(state);

  const tickRunner = new TickRunner<GameState>({
    scheduler,
    source: new FixedIntervalTickSource(LOGIC_TICK_MS),
    getEvents: ctx => ctx.events,
    getWorld: () => state.world,
    onTickComplete: () => input.clearEdges(),
    contextFactory: () => {
      if (state.dead && input.justPressed('reset')) {
        resetGame(state);
        input.clearEdges(); // the restarting tap is not also the first flap
      }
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
