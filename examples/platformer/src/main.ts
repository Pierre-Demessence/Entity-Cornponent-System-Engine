import type { EntityId } from '@pierre/ecs';

import type { GameState, PlatformerAction, PlatformerEvent } from './game';

import { EventBus, Scheduler, TickRunner } from '@pierre/ecs';
import { createInput, Key, KeyboardProvider } from '@pierre/ecs/modules/input';
import { makeKinematicsSystem } from '@pierre/ecs/modules/kinematics';
import { ContinuousHashGrid2D } from '@pierre/ecs/modules/spatial';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import { PositionDef, StaticBodyTag } from './components';
import {
  CELL_SIZE,
  cellsForAabb,
  GRAVITY,
  makeWorld,
  MAX_FALL_SPEED,
  resetGame,
  RESPAWN_Y,
  SCREEN_H,
  SCREEN_W,
} from './game';
import { render } from './render';
import {
  inputSystem,
  pickupSystem,
} from './systems';

const LOGIC_TICK_MS = 1000 / 60;

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';
  const vp = createViewport({ height: SCREEN_H, parent: container, width: SCREEN_W });
  const { canvas } = vp;
  canvas.style.display = 'block';
  canvas.style.background = '#111';
  const hint = document.createElement('div');
  hint.style.cssText = 'text-align:center;padding:8px;font:13px system-ui;color:#888';
  hint.textContent = '← → move  ·  Space / ↑ jump  ·  Fall off to respawn';
  container.append(hint);

  const ctx2d = canvas.getContext('2d')!;
  const world = makeWorld();
  const grid = new ContinuousHashGrid2D(CELL_SIZE);
  const events = new EventBus<PlatformerEvent>();
  const kinematicsSystem = makeKinematicsSystem<GameState>({
    gravity: GRAVITY,
    runAfter: ['input'],
    staticTag: StaticBodyTag,
    terminalVelocity: MAX_FALL_SPEED,
    broadphase: (ctx, x, y, w, h) => {
      const out = new Set<EntityId>();
      for (const c of cellsForAabb(x, y, w, h)) {
        const ids = ctx.grid.grid.getAt(c.x, c.y);
        if (!ids)
          continue;
        for (const id of ids) out.add(id);
      }
      return out;
    },
  });

  const scheduler = new Scheduler<GameState>()
    .add(inputSystem)
    .add(kinematicsSystem)
    .add(pickupSystem);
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
    ],
  });
  const input = createInput<PlatformerAction>(
    {
      jump: [Key.Space, Key.ArrowUp, Key.KeyW],
      left: [Key.ArrowLeft, Key.KeyA],
      right: [Key.ArrowRight, Key.KeyD],
    },
    [keyboard],
  );

  const state: GameState = {
    dtMs: LOGIC_TICK_MS,
    events,
    grid,
    input,
    playerId: null,
    score: 0,
    world,
  };

  resetGame(state);

  const tickRunner = new TickRunner<GameState>({
    scheduler,
    source: tickSource,
    contextFactory: () => state,
    getEvents: ctx => ctx.events,
    getWorld: () => state.world,
    onTickComplete: () => input.clearEdges(),
    onBeforeFlush: () => {
      // Respawn if player fell out of the world. Emit + reset before the
      // flush so the PlayerFell event drains in this tick.
      if (state.playerId != null) {
        const pos = world.getStore(PositionDef).get(state.playerId);
        if (pos && pos.y > RESPAWN_Y) {
          events.emit({ type: 'PlayerFell' });
          resetGame(state);
        }
      }
    },
  });
  tickRunner.start();

  // F3 opens the debug overlay. Development only: the dynamic import keeps the module out of a production bundle.
  let drawDebug: ((ctx: CanvasRenderingContext2D) => void) | undefined;
  let disposeDebug: (() => void) | undefined;
  let stopped = false;
  if (import.meta.env.DEV) {
    void import('@pierre/ecs/modules/debug').then(({ createDebugOverlay, drawColliderShapes, drawGizmos, Gizmos }) => {
      if (stopped)
        return;
      const gizmos = new Gizmos();
      scheduler.add({
        name: 'debug-gizmos',
        runAfter: ['kinematics'],
        run: (ctx) => {
          gizmos.advance(ctx.dtMs);
          if (gizmos.isGroupEnabled('colliders'))
            drawColliderShapes(gizmos, ctx.world);
        },
      });
      const overlay = createDebugOverlay({ gizmos, scheduler, getWorld: () => state.world });
      drawDebug = ctx => drawGizmos(ctx, gizmos);
      disposeDebug = () => {
        overlay.dispose();
        scheduler.remove('debug-gizmos');
      };
    });
  }

  const renderTickSource = new AnimationFrameTickSource();
  const unsubscribeRender = renderTickSource.subscribe(() => {
    ctx2d.setTransform(vp.resolution, 0, 0, vp.resolution, 0, 0);
    render(ctx2d, state, drawDebug);
  });
  renderTickSource.start();

  return (): void => {
    stopped = true;
    disposeDebug?.();
    input.dispose();
    unsubscribeRender();
    renderTickSource.stop();
    tickRunner.stop();
    vp.dispose();
    container.innerHTML = '';
  };
}
