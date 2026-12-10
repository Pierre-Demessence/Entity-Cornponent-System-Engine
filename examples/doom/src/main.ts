import type { DoomAction, DoomEvent, GameState } from './game';

import { EventBus, Scheduler, TickRunner } from '@pierre/ecs';
import { addLookDelta, makeCameraRigSystem } from '@pierre/ecs/modules/camera-3d';
import { makeCooldownSystem } from '@pierre/ecs/modules/cooldown';
import { createInput, Key, KeyboardProvider, MouseLookProvider, Pointer, PointerProvider } from '@pierre/ecs/modules/input';
import { makeLifetimeSystem } from '@pierre/ecs/modules/lifetime';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import { CameraTag, HealthDef, PlayerTag, Position3DDef } from './components';
import {
  HITSCAN_AMMO_START,
  makeWorld,
  MOUSE_SENSITIVITY,
  playerLook,
  resetGame,
  RESPAWN_Y,
  respawnPlayer,
  ROCKET_AMMO_START,
  VIEW_H,
  VIEW_W,
} from './game';
import { makeRenderer } from './render';
import { aiSystem, elevatorSystem, inputSystem, kinematics3dSystem, pickupSystem, projectileMotionSystem, projectileSystem, weaponSystem } from './systems';

const LOGIC_TICK_MS = 1000 / 60;

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';

  // The viewport owns the canvas's size; three.js is told it after each change (a new pixel ratio, say).
  const vp = createViewport({ height: VIEW_H, parent: container, width: VIEW_W });
  const renderer = makeRenderer(vp.canvas, vp);
  vp.onResize(() => renderer.resize(vp));
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.cursor = 'crosshair';

  const hint = document.createElement('div');
  hint.style.cssText = 'text-align:center;padding:6px;font:13px system-ui;color:#9aa6b2;';
  hint.textContent = 'Click to capture · WASD move · Space jump · LMB fire · 1/2 weapon · R restart · Esc release';
  container.append(renderer.domElement, hint);

  // Fixed crosshair over the canvas centre.
  container.style.position = 'relative';
  const crosshair = document.createElement('div');
  crosshair.textContent = '+';
  crosshair.style.cssText
    = `position:absolute;left:50%;top:${VIEW_H / 2}px;transform:translate(-50%,-50%);color:#fff;opacity:0.6;font:20px/1 monospace;pointer-events:none;`;
  container.append(crosshair);

  // HUD: a health bar + the current weapon's ammo count, bottom-centre.
  const hud = document.createElement('div');
  hud.style.cssText
    = 'position:absolute;left:0;bottom:42px;width:100%;display:flex;justify-content:center;'
      + 'gap:24px;align-items:center;pointer-events:none;font:700 16px system-ui;'
      + 'color:#eaf6ff;text-shadow:0 1px 2px #000;';
  const healthBar = document.createElement('div');
  healthBar.style.cssText
    = 'width:220px;height:18px;border:2px solid #2a3340;background:#1a1f27;border-radius:3px;overflow:hidden;';
  const healthFill = document.createElement('div');
  healthFill.style.cssText = 'height:100%;width:100%;background:linear-gradient(90deg,#C24A3A,#E8C84A,#49D17A);';
  healthBar.append(healthFill);
  const ammoLabel = document.createElement('span');
  hud.append(healthBar, ammoLabel);
  container.append(hud);

  // Death overlay.
  const deathOverlay = document.createElement('div');
  deathOverlay.style.cssText
    = 'position:absolute;left:0;top:0;width:100%;height:'
      + `${VIEW_H}px;display:none;place-items:center;background:rgba(40,8,8,0.55);`
      + 'color:#ffd0d0;font:700 30px system-ui;text-align:center;pointer-events:none;';
  deathOverlay.innerHTML
    = 'You died<br><span style="font-size:15px;font-weight:400;color:#e0a0a0">Press R to restart</span>';
  container.append(deathOverlay);

  const world = makeWorld();
  const events = new EventBus<DoomEvent>();

  const keyboard = new KeyboardProvider({
    preventDefaultCodes: [Key.KeyW, Key.KeyA, Key.KeyS, Key.KeyD, Key.Space, Key.KeyR, Key.Digit1, Key.Digit2],
  });
  // Pointer lock: the LMB press captures the cursor, then the mouse drives
  // the camera rig's yaw + pitch. Esc (browser-handled) releases it.
  const look = new MouseLookProvider({
    sensitivity: MOUSE_SENSITIVITY,
    target: renderer.domElement,
  });
  const pointer = new PointerProvider({ buttons: [0], target: renderer.domElement });
  const input = createInput<DoomAction>(
    {
      back: [Key.KeyS],
      fire: [Pointer.LeftButton],
      forward: [Key.KeyW],
      jump: [Key.Space],
      left: [Key.KeyA],
      reset: [Key.KeyR],
      right: [Key.KeyD],
      weapon1: [Key.Digit1],
      weapon2: [Key.Digit2],
    },
    [keyboard, pointer],
  );

  const state: GameState = {
    ammo: [HITSCAN_AMMO_START, ROCKET_AMMO_START],
    cameraId: null,
    dead: false,
    dtMs: LOGIC_TICK_MS,
    events,
    input,
    look: look.state,
    playerId: null,
    tracer: null,
    weapon: 0,
    world,
  };

  resetGame(state);

  look.subscribe(({ x, y }) => {
    const rig = playerLook(state);
    if (rig)
      addLookDelta(rig, x, y);
  });
  // Requesting the lock needs the click's own user gesture, so it stays a DOM
  // handler; the weapon ignores `fire` until the lock is granted.
  const onMouseDown = (e: MouseEvent): void => {
    if (e.button === 0 && !look.state.locked)
      look.requestLock();
  };
  renderer.domElement.addEventListener('mousedown', onMouseDown);

  const scheduler = new Scheduler<GameState>()
    .add(makeCooldownSystem<GameState>())
    .add(inputSystem)
    .add(weaponSystem)
    .add(aiSystem)
    .add(elevatorSystem)
    .add(kinematics3dSystem)
    .add(projectileMotionSystem)
    .add(projectileSystem)
    .add(makeLifetimeSystem<GameState>({ runAfter: ['projectile'] }))
    .add(pickupSystem);

  const tickSource = new FixedIntervalTickSource(LOGIC_TICK_MS);
  const tickRunner = new TickRunner<GameState>({
    scheduler,
    source: tickSource,
    getEvents: ctx => ctx.events,
    getWorld: () => state.world,
    onTickComplete: () => input.clearEdges(),
    contextFactory: () => {
      if (state.input.justPressed('reset'))
        resetGame(state);
      return state;
    },
    onBeforeFlush: () => {
      if (state.playerId == null)
        return;
      const p = world.getStore(Position3DDef).get(state.playerId);
      if (p && p.y < RESPAWN_Y)
        respawnPlayer(state);
    },
  });
  tickRunner.start();

  // Posed per frame, not per logic tick, so mouse look shows on the next frame.
  const cameraRig = makeCameraRigSystem<GameState>({ cameraTag: CameraTag, targetTag: PlayerTag });
  const renderTickSource = new AnimationFrameTickSource();
  const unsubscribeRender = renderTickSource.subscribe(() => {
    cameraRig.run(state);
    renderer.render(state);
    const ph = state.playerId == null ? null : world.getStore(HealthDef).get(state.playerId);
    const hp = ph ? Math.max(0, ph.hp) : 0;
    const max = ph ? ph.max : 1;
    healthFill.style.width = `${(hp / max) * 100}%`;
    ammoLabel.textContent = `${state.weapon === 0 ? 'BULLETS' : 'ROCKETS'} ${state.ammo[state.weapon] ?? 0}`;
    deathOverlay.style.display = state.dead ? 'grid' : 'none';
  });
  renderTickSource.start();

  return (): void => {
    input.dispose();
    look.dispose();
    renderer.domElement.removeEventListener('mousedown', onMouseDown);
    unsubscribeRender();
    renderTickSource.stop();
    tickRunner.stop();
    renderer.dispose();
    vp.dispose();
    container.innerHTML = '';
  };
}
