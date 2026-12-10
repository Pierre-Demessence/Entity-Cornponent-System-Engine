import type { OrbitRig } from '@pierre/ecs/modules/camera-3d';
import type { Viewport } from '@pierre/ecs/modules/viewport';

import type { GameState } from './game';

import * as RAPIER from '@dimforge/rapier3d-compat';
import { TickRunner } from '@pierre/ecs';
import { addLookDelta, addOrbitZoom } from '@pierre/ecs/modules/camera-3d';
import { createInput, Key, KeyboardProvider } from '@pierre/ecs/modules/input';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import { OrbitRigDef } from './components';
import { makeState, resetScene, VIEW_H, VIEW_W } from './game';
import { createPressTracker } from './press';
import { makeRenderer } from './render';
import { countBalls, countInZone, countMoving, makeScheduler, onContactForce } from './systems';

const LOGIC_TICK_MS = 1000 / 60;
/** Radians of orbit per pixel dragged. */
const ORBIT_SENSITIVITY = 0.006;
/** Units of zoom per wheel notch. */
const ZOOM_STEP = 1.5;
/** A press that moves less than this many pixels is a click, not an orbit. */
const CLICK_SLOP = 5;

type SandboxAction = 'reset';

/** Build the sandbox once Rapier's wasm is ready, and return how to stop it. */
function run(container: HTMLElement, vp: Viewport, hud: HTMLElement): () => void {
  const { canvas } = vp;
  const state = makeState(RAPIER, LOGIC_TICK_MS);
  state.events.on('ContactForce', e => onContactForce(state, e.a, e.b));

  const rig = (): OrbitRig => state.world.getStore(OrbitRigDef).get(state.camera!)!;

  // A press that stays put fires a ball; one that moves turns the camera. Only the primary pointer counts, so a second finger starts nothing, and only a mouse's main button, so a right click opens no menu and fires nothing.
  const press = createPressTracker(CLICK_SLOP);
  const onDown = (event: PointerEvent): void => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0))
      return;
    canvas.setPointerCapture(event.pointerId);
    press.start(event.pointerId, event.clientX, event.clientY);
  };
  const onMove = (event: PointerEvent): void => {
    const drag = press.move(event.pointerId, event.clientX, event.clientY);
    if (drag && state.camera !== null)
      addLookDelta(rig(), drag.dx * ORBIT_SENSITIVITY, drag.dy * ORBIT_SENSITIVITY);
  };
  const onUp = (event: PointerEvent): void => {
    if (press.end(event.pointerId, event.type === 'pointercancel'))
      state.shot = vp.projectPointer(event);
  };
  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    if (state.camera !== null)
      addOrbitZoom(rig(), Math.sign(event.deltaY) * ZOOM_STEP);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  const keyboard = new KeyboardProvider({ preventDefaultCodes: [Key.KeyR] });
  const input = createInput<SandboxAction>({ reset: [Key.KeyR] }, [keyboard]);

  const renderer = makeRenderer(vp);
  const tickRunner = new TickRunner<GameState>({
    scheduler: makeScheduler(state),
    source: new FixedIntervalTickSource(LOGIC_TICK_MS),
    getEvents: ctx => ctx.events,
    getWorld: () => state.world,
    onTickComplete: () => input.clearEdges(),
    contextFactory: () => {
      if (input.justPressed('reset')) {
        resetScene(state);
        // Entity ids start again, so the renderer must not match them to the old scene's meshes.
        renderer.reset();
        input.clearEdges();
      }
      return state;
    },
  });
  tickRunner.start();

  const renderTickSource = new AnimationFrameTickSource();
  const unsubscribeRender = renderTickSource.subscribe(() => {
    renderer.render(state);
    hud.textContent = `moving: ${countMoving(state)}  ·  in zone: ${countInZone(state)}  ·  impacts: ${state.impacts}  ·  balls: ${countBalls(state)}`;
  });
  renderTickSource.start();

  return (): void => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    canvas.removeEventListener('wheel', onWheel);
    input.dispose();
    unsubscribeRender();
    renderTickSource.stop();
    tickRunner.stop();
    renderer.dispose();
    state.physics.dispose();
    container.replaceChildren();
  };
}

export function start(container: HTMLElement): () => void {
  container.replaceChildren();
  const hud = document.createElement('div');
  hud.id = 'hud';
  hud.style.cssText = 'text-align:center;padding:8px 8px 2px;font:14px system-ui;color:#f4e3b5';
  const hint = document.createElement('div');
  hint.style.cssText = 'text-align:center;padding:2px 8px 8px;font:13px system-ui;color:#9fb';
  hint.textContent = 'Click to fire a ball  ·  drag to orbit  ·  wheel to zoom  ·  R resets';
  // The viewport measures its parent, so the stage has a size of its own: the design's shape, as wide as the page allows.
  const stage = document.createElement('div');
  stage.style.cssText = `position:relative;width:100%;aspect-ratio:${VIEW_W} / ${VIEW_H}`;
  container.append(hud, hint, stage);

  const vp = createViewport({ height: VIEW_H, mode: 'fit', parent: stage, width: VIEW_W });
  vp.canvas.style.touchAction = 'none';
  vp.canvas.style.cursor = 'crosshair';

  let stop: (() => void) | null = null;
  let stopped = false;
  RAPIER.init().then(
    () => {
      if (!stopped)
        stop = run(container, vp, hud);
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
    vp.dispose();
  };
}
