import type { GameState } from './game';

import { Scheduler, TickRunner } from '@pierre/ecs';
import { makeVelocityIntegrationSystem } from '@pierre/ecs/modules/motion';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import { makeWorld, resetGame, SCREEN_H, SCREEN_W } from './game';
import { render } from './render';
import { workerSystem } from './systems';

const LOGIC_TICK_MS = 1000 / 60;

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';
  const vp = createViewport({ height: SCREEN_H, parent: container, width: SCREEN_W });
  const { canvas } = vp;
  canvas.style.display = 'block';
  canvas.style.background = '#0e0b08';
  const caption = document.createElement('div');
  caption.style.cssText = 'text-align:center;padding:8px;font:13px system-ui;color:#a8977f';
  caption.textContent = 'GOAP: each worker plans get-axe → chop → deliver. After the first log it keeps the axe, so the planner drops GetAxe.';
  container.append(caption);

  const ctx2d = canvas.getContext('2d')!;
  const world = makeWorld();

  const state: GameState = {
    activeWorker: null,
    dtMs: LOGIC_TICK_MS,
    elapsedMs: 0,
    treeOccupant: [],
    workers: [],
    world,
  };

  resetGame(state);

  const motionSystem = makeVelocityIntegrationSystem<GameState>({
    name: 'motion',
    boundary: { bounds: { height: SCREEN_H, width: SCREEN_W }, mode: 'clamp' },
    runAfter: ['worker'],
  });

  const scheduler = new Scheduler<GameState>().add(workerSystem).add(motionSystem);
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
    vp.dispose();
    container.innerHTML = '';
  };
}
