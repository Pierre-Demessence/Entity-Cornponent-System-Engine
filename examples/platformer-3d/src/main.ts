import type { GameState, Platformer3DEvent, PlatformerAction } from './game';

import { EventBus, Scheduler, TickRunner } from '@pierre/ecs';
import { addLookDelta, makeCameraRigSystem } from '@pierre/ecs/modules/camera-3d';
import { createInput, Key, KeyboardProvider, MouseLookProvider } from '@pierre/ecs/modules/input';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import { CameraTag, PlayerTag, Position3DDef } from './components';
import { CAMERA_MOUSE_SENSITIVITY, cameraRig, makeWorld, resetGame, RESPAWN_Y, VIEW_H, VIEW_W } from './game';
import { makeRenderer } from './render';
import {
  inputSystem,
  kinematics3dSystem,
  pickupSystem,
} from './systems';

const LOGIC_TICK_MS = 1000 / 60;

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';

  // The viewport owns the canvas's size; three.js is told it after each change (a new pixel ratio, say).
  const vp = createViewport({ height: VIEW_H, parent: container, width: VIEW_W });
  const renderer = makeRenderer(vp.canvas, vp);
  vp.onResize(() => renderer.resize(vp));
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.margin = '0 auto';

  const hud = document.createElement('div');
  hud.style.cssText
    = 'display:flex;justify-content:space-between;padding:6px 12px;font:13px system-ui;color:#ccc;background:#12161b;';
  const score = document.createElement('span');
  score.textContent = 'Score: 0';
  const hint = document.createElement('span');
  hint.textContent = 'WASD move · Space jump · click to capture mouse, then move to rotate camera (Esc to release)';
  hud.append(score, hint);

  container.append(renderer.domElement, hud);

  const world = makeWorld();
  const events = new EventBus<Platformer3DEvent>();

  const keyboard = new KeyboardProvider({
    preventDefaultCodes: [
      Key.KeyW,
      Key.KeyA,
      Key.KeyS,
      Key.KeyD,
      Key.Space,
      Key.ArrowLeft,
      Key.ArrowRight,
      Key.ArrowUp,
      Key.ArrowDown,
    ],
  });
  const input = createInput<PlatformerAction>(
    {
      back: [Key.KeyS, Key.ArrowDown],
      forward: [Key.KeyW, Key.ArrowUp],
      jump: [Key.Space],
      left: [Key.KeyA, Key.ArrowLeft],
      right: [Key.KeyD, Key.ArrowRight],
    },
    [keyboard],
  );

  const state: GameState = {
    cameraId: null,
    dtMs: LOGIC_TICK_MS,
    events,
    input,
    playerId: null,
    score: 0,
    world,
  };

  resetGame(state);

  // Pointer lock: clicking the canvas captures the cursor so the user can spin
  // the camera indefinitely without hitting the screen edge, and it swaps in a
  // grab hand while released. Esc (browser-handled) releases it.
  const look = new MouseLookProvider({
    cursor: { locked: 'none', unlocked: 'grab' },
    sensitivity: CAMERA_MOUSE_SENSITIVITY,
    target: renderer.domElement,
  });
  look.subscribe(({ x }) => {
    const rig = cameraRig(state);
    if (rig)
      addLookDelta(rig, x, 0);
  });
  const onCaptureClick = (): void => {
    look.requestLock();
  };
  renderer.domElement.addEventListener('click', onCaptureClick);

  const scheduler = new Scheduler<GameState>()
    .add(inputSystem)
    .add(kinematics3dSystem)
    .add(pickupSystem);

  const tickSource = new FixedIntervalTickSource(LOGIC_TICK_MS);
  const tickRunner = new TickRunner<GameState>({
    scheduler,
    source: tickSource,
    contextFactory: () => state,
    getEvents: ctx => ctx.events,
    getWorld: () => state.world,
    onTickComplete: () => input.clearEdges(),
    onBeforeFlush: () => {
      if (state.playerId != null) {
        const pos = world.getStore(Position3DDef).get(state.playerId);
        if (pos && pos.y < RESPAWN_Y) {
          events.emit({ type: 'PlayerFell' });
          resetGame(state);
        }
      }
    },
  });
  tickRunner.start();

  const refreshScore = (): void => {
    score.textContent = `Score: ${state.score}`;
  };
  const unsubCollected = events.on('CoinCollected', refreshScore);
  const unsubFell = events.on('PlayerFell', refreshScore);

  // Posed per frame with the frame's own dt, so the smoothing matches the display rate.
  const cameraRigSystem = makeCameraRigSystem({ cameraTag: CameraTag, targetTag: PlayerTag });
  const renderTickSource = new AnimationFrameTickSource();
  const unsubRender = renderTickSource.subscribe(({ deltaMs }) => {
    cameraRigSystem.run({ dtMs: deltaMs, world: state.world });
    renderer.render(state);
  });
  renderTickSource.start();

  return (): void => {
    renderer.domElement.removeEventListener('click', onCaptureClick);
    look.dispose();
    unsubCollected();
    unsubFell();
    input.dispose();
    unsubRender();
    renderTickSource.stop();
    tickRunner.stop();
    renderer.dispose();
    vp.dispose();
    container.innerHTML = '';
  };
}
