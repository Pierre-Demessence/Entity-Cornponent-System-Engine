import type { GameState } from './game';

import { Scheduler, TickRunner } from '@pierre/ecs';
import { PointerProvider } from '@pierre/ecs/modules/input';
import { makeVelocityIntegrationSystem } from '@pierre/ecs/modules/motion';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import { makeWorld, resetGame, SCREEN_H, SCREEN_W } from './game';
import { render } from './render';
import { critterSystem } from './systems';

const LOGIC_TICK_MS = 1000 / 60;

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';
  const vp = createViewport({ height: SCREEN_H, parent: container, width: SCREEN_W });
  const { canvas } = vp;
  canvas.style.display = 'block';
  canvas.style.background = '#0b120c';
  const caption = document.createElement('div');
  caption.style.cssText = 'text-align:center;padding:8px;font:13px system-ui;color:#8fa694';
  caption.textContent = 'Move the cursor to scare the critters · they graze when hungry (green), sleep at nests when tired (blue), else wander';
  container.append(caption);

  const ctx2d = canvas.getContext('2d')!;
  const world = makeWorld();
  const pointer = new PointerProvider({ project: vp.projectPointer, target: canvas });

  const state: GameState = {
    activeCritter: null,
    critters: [],
    dtMs: LOGIC_TICK_MS,
    elapsedMs: 0,
    foodIds: [],
    pointer: pointer.state,
    world,
  };

  resetGame(state);

  const motionSystem = makeVelocityIntegrationSystem<GameState>({
    name: 'motion',
    boundary: { bounds: { height: SCREEN_H, width: SCREEN_W }, mode: 'clamp' },
    runAfter: ['critter'],
  });

  const scheduler = new Scheduler<GameState>().add(critterSystem).add(motionSystem);
  const tickSource = new FixedIntervalTickSource(LOGIC_TICK_MS);

  const tickRunner = new TickRunner<GameState>({
    scheduler,
    source: tickSource,
    getWorld: () => state.world,
    contextFactory: (info) => {
      state.dtMs = info.deltaMs ?? LOGIC_TICK_MS;
      state.elapsedMs += state.dtMs;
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
    unsubscribeRender();
    renderTickSource.stop();
    tickRunner.stop();
    pointer.dispose();
    vp.dispose();
    container.innerHTML = '';
  };
}
