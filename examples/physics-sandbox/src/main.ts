import type { GameState } from './game';

import * as RAPIER from '@dimforge/rapier2d-compat';
import { Scheduler, TickRunner } from '@pierre/ecs';
import { createInput, Key, KeyboardProvider } from '@pierre/ecs/modules/input';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';

import { makeState, resetScene, VIEW_H, VIEW_W } from './game';
import { render } from './render';
import { flashSystem, onContactForce, pointerSystem, ropeSystem } from './systems';

const LOGIC_TICK_MS = 1000 / 60;

type SandboxAction = 'reset';

/** Build the sandbox once Rapier's wasm is ready, and return how to stop it. */
function run(container: HTMLElement, canvas: HTMLCanvasElement, hud: HTMLElement): () => void {
  const state = makeState(RAPIER, LOGIC_TICK_MS);
  state.events.on('ContactForce', e => onContactForce(state, e.a, e.b));

  const toCanvas = (event: PointerEvent): void => {
    const box = canvas.getBoundingClientRect();
    state.pointer.x = ((event.clientX - box.left) / box.width) * VIEW_W;
    state.pointer.y = ((event.clientY - box.top) / box.height) * VIEW_H;
  };
  // Pointer capture keeps the drag alive when the pointer leaves the canvas; only the primary pointer counts, so a second finger cannot start a second drag.
  const onDown = (event: PointerEvent): void => {
    if (!event.isPrimary)
      return;
    toCanvas(event);
    canvas.setPointerCapture(event.pointerId);
    state.pointer.down = true;
    state.pointer.pressed = true;
  };
  const onMove = (event: PointerEvent): void => {
    if (event.isPrimary)
      toCanvas(event);
  };
  const onUp = (event: PointerEvent): void => {
    if (!event.isPrimary)
      return;
    toCanvas(event);
    state.pointer.down = false;
    state.pointer.released = true;
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);

  const keyboard = new KeyboardProvider({ preventDefaultCodes: [Key.KeyR] });
  const input = createInput<SandboxAction>({ reset: [Key.KeyR] }, [keyboard]);

  const scheduler = new Scheduler<GameState>()
    .add(pointerSystem)
    .add(state.physics.system({ runAfter: ['pointer'] }))
    .add(ropeSystem)
    .add(flashSystem);

  const tickRunner = new TickRunner<GameState>({
    scheduler,
    source: new FixedIntervalTickSource(LOGIC_TICK_MS),
    getEvents: ctx => ctx.events,
    getWorld: () => state.world,
    onTickComplete: () => input.clearEdges(),
    contextFactory: () => {
      if (input.justPressed('reset')) {
        resetScene(state);
        input.clearEdges();
      }
      return state;
    },
  });
  tickRunner.start();

  const ctx2d = canvas.getContext('2d')!;
  const renderTickSource = new AnimationFrameTickSource();
  const unsubscribeRender = renderTickSource.subscribe(() => render(ctx2d, hud, state));
  renderTickSource.start();

  return (): void => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    input.dispose();
    unsubscribeRender();
    renderTickSource.stop();
    tickRunner.stop();
    state.physics.dispose();
    container.replaceChildren();
  };
}

export function start(container: HTMLElement): () => void {
  container.replaceChildren();
  const canvas = document.createElement('canvas');
  canvas.width = VIEW_W;
  canvas.height = VIEW_H;
  canvas.style.cssText = 'display:block;touch-action:none;cursor:grab';
  const hud = document.createElement('div');
  hud.id = 'hud';
  hud.style.cssText = 'text-align:center;padding:8px 8px 2px;font:14px system-ui;color:#f4e3b5';
  const hint = document.createElement('div');
  hint.style.cssText = 'text-align:center;padding:2px 8px 8px;font:13px system-ui;color:#9fb';
  hint.textContent = 'Drag a crate, a plank or the wrecking ball  ·  click empty space to drop a crate  ·  R resets';
  container.append(canvas, hud, hint);

  let stop: (() => void) | null = null;
  let stopped = false;
  RAPIER.init().then(
    () => {
      if (!stopped)
        stop = run(container, canvas, hud);
    },
    (error: unknown) => {
      hud.textContent = `Rapier failed to start: ${String(error)}`;
    },
  );

  return (): void => {
    stopped = true;
    if (stop)
      stop();
    else
      container.replaceChildren();
  };
}
