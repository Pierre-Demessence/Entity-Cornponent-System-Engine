import type { GameState, InvadersAction } from './game';

import { EventBus, Scheduler, TickRunner } from '@pierre/ecs';
import { makeCooldownSystem } from '@pierre/ecs/modules/cooldown';
import { createInput, Key, KeyboardProvider, Pointer, PointerProvider } from '@pierre/ecs/modules/input';
import { makeLifetimeSystem } from '@pierre/ecs/modules/lifetime';
import { makeParticleSystem } from '@pierre/ecs/modules/particles';
import { makeSpawner } from '@pierre/ecs/modules/spawner';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import {
  beatInterval,
  BOMB_INTERVAL_MS,
  makeWorld,
  MOTHERSHIP_MAX_MS,
  MOTHERSHIP_MIN_MS,
  resetGame,
  SCREEN_H,
  SCREEN_W,
} from './game';
import { render } from './render';
import {
  bombSystem,
  collisionSystem,
  fleetSystem,
  inputSystem,
  mothershipSystem,
  motionSystem,
  recycleSystem,
  waveSystem,
} from './systems';

const LOGIC_TICK_MS = 1000 / 60;
const HIGH_SCORE_KEY = 'pierre-ecs-space-invaders-highscore';

function loadBest(): number {
  try {
    const raw = localStorage.getItem(HIGH_SCORE_KEY);
    const value = raw == null ? 0 : Number.parseInt(raw, 10);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  catch {
    return 0;
  }
}

function saveBest(value: number): void {
  try {
    localStorage.setItem(HIGH_SCORE_KEY, String(value));
  }
  catch {
    // Ignore storage failures (private mode, quota); the score just won't persist.
  }
}

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';
  const vp = createViewport({ height: SCREEN_H, parent: container, width: SCREEN_W });
  const { canvas } = vp;
  canvas.style.display = 'block';
  canvas.style.cursor = 'pointer';
  const hint = document.createElement('div');
  hint.style.cssText = 'text-align:center;padding:8px;font:13px system-ui;color:#9fb';
  hint.textContent = '← → / A D move  ·  Space fire  ·  R restart';
  container.append(hint);

  const ctx2d = canvas.getContext('2d')!;
  const world = makeWorld();

  const scheduler = new Scheduler<GameState>()
    .add(makeCooldownSystem<GameState>())
    .add(inputSystem)
    .add(fleetSystem)
    .add(bombSystem)
    .add(mothershipSystem)
    .add(motionSystem)
    .add(collisionSystem)
    .add(recycleSystem)
    .add(makeParticleSystem<GameState>({ runAfter: ['motion'] }))
    .add(makeLifetimeSystem<GameState>({ runAfter: ['motion'] }))
    .add(waveSystem);

  const keyboard = new KeyboardProvider({
    preventDefaultCodes: [Key.Space, Key.ArrowLeft, Key.ArrowRight, Key.KeyR],
  });
  // Pointer: hold to fire and steer toward that half of the canvas; tap to restart.
  const pointer = new PointerProvider({ buttons: [0], project: vp.projectPointer, target: canvas });
  const input = createInput<InvadersAction>(
    {
      fire: [Key.Space, Key.ArrowUp, Pointer.LeftButton],
      left: [Key.ArrowLeft, Key.KeyA],
      reset: [Key.KeyR, Pointer.LeftButton],
      right: [Key.ArrowRight, Key.KeyD],
      steer: [Pointer.LeftButton],
    },
    [keyboard, pointer],
  );

  const state: GameState = {
    best: loadBest(),
    bombSpawner: makeSpawner(() => BOMB_INTERVAL_MS - Math.min(state.wave - 1, 5) * 80 + Math.random() * 400),
    dead: false,
    dtMs: LOGIC_TICK_MS,
    events: new EventBus<never>(),
    fleetBeat: makeSpawner(() => beatInterval(state)),
    fleetDir: 1,
    input,
    lives: 3,
    mothershipSpawner: makeSpawner(() => MOTHERSHIP_MIN_MS + Math.random() * (MOTHERSHIP_MAX_MS - MOTHERSHIP_MIN_MS)),
    playerId: null,
    pointer: pointer.state,
    score: 0,
    started: false,
    wave: 1,
    won: false,
    world,
  };

  resetGame(state);
  let savedBest = state.best;

  const tickRunner = new TickRunner<GameState>({
    scheduler,
    source: new FixedIntervalTickSource(LOGIC_TICK_MS),
    getEvents: ctx => ctx.events,
    getWorld: () => state.world,
    contextFactory: () => {
      if (state.dead && input.justPressed('reset'))
        resetGame(state);
      return state;
    },
    onTickComplete: () => {
      if (state.best > savedBest) {
        savedBest = state.best;
        saveBest(savedBest);
      }
      input.clearEdges();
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
