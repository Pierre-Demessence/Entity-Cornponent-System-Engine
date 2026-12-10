import type { GameState, StarfighterAction, StarfighterEvent } from './game';

import { EventBus, Scheduler, TickRunner } from '@pierre/ecs';
import { makeCameraRigSystem } from '@pierre/ecs/modules/camera-3d';
import { makeCooldownSystem } from '@pierre/ecs/modules/cooldown';
import { createInput, Key, KeyboardProvider, Pointer, PointerProvider } from '@pierre/ecs/modules/input';
import { makeLifetimeSystem } from '@pierre/ecs/modules/lifetime';
import { makeVelocityIntegration3DSystem } from '@pierre/ecs/modules/motion-3d';
import { makeSeededRng } from '@pierre/ecs/modules/rng';
import { makeSpawner } from '@pierre/ecs/modules/spawner';
import { AnimationFrameTickSource, FixedIntervalTickSource } from '@pierre/ecs/modules/tick';
import { createViewport } from '@pierre/ecs/modules/viewport';

import { CameraTag, ShipTag, TargetTag } from './components';
import { AIM_DEADZONE, makeWorld, resetGame, resizeView, TARGET_CAP, TARGET_SPAWN_MS } from './game';
import { makeRenderer } from './render';
import { bulletSystem, shipBoundsSystem, shipSystem, targetSystem, weaponSystem } from './systems';

const LOGIC_TICK_MS = 1000 / 60;

/** Design size, game units: what the viewport shows until the container has a size of its own. */
const DESIGN_W = 1280;
const DESIGN_H = 720;

export function start(container: HTMLElement): () => void {
  container.innerHTML = '';
  container.style.position = 'relative';
  container.style.overflow = 'hidden';
  container.style.background = '#05070d';

  // `resize` mode makes the canvas fill the container at one CSS pixel per unit
  // and keeps its CSS size, so the scene centre (where the nose points) stays
  // under the centred reticle at any pixel ratio.
  const vp = createViewport({ height: DESIGN_H, mode: 'resize', parent: container, width: DESIGN_W });
  const renderer = makeRenderer(vp.canvas, vp);
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.cursor = 'none';

  // Top HUD bar (score + controls hint), overlaid on the scene.
  const hud = document.createElement('div');
  hud.style.cssText
    = 'position:absolute;left:0;top:0;width:100%;display:flex;justify-content:space-between;'
      + 'padding:8px 14px;font:13px system-ui;color:#9fb4d6;text-shadow:0 1px 2px #000;'
      + 'pointer-events:none;box-sizing:border-box;';
  const scoreLabel = document.createElement('span');
  scoreLabel.textContent = 'Score: 0';
  const hint = document.createElement('span');
  hint.textContent = 'W/S throttle · A/D roll · move reticle to steer · LMB/Space fire · R reset';
  hud.append(scoreLabel, hint);
  container.append(hud);

  // Steering HUD: a fixed reference ring (with a faint inner deadzone) plus a
  // free-floating reticle. Where the reticle sits relative to the ring sets
  // the continuous turn rate — recentre it to fly straight.
  const ring = document.createElement('div');
  ring.style.cssText
    = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border:1px solid rgba(120,160,210,0.35);'
      + 'border-radius:50%;pointer-events:none;box-sizing:border-box;';
  const deadzone = document.createElement('div');
  deadzone.style.cssText
    = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border:1px dashed rgba(120,160,210,0.22);'
      + 'border-radius:50%;pointer-events:none;box-sizing:border-box;';
  const reticle = document.createElement('div');
  reticle.style.cssText
    = 'position:absolute;left:50%;top:50%;width:14px;height:14px;margin:-9px 0 0 -9px;'
      + 'border:2px solid #9cf6ff;border-radius:50%;pointer-events:none;box-shadow:0 0 6px #37e0ff;';
  const crosshair = document.createElement('div');
  crosshair.textContent = '+';
  crosshair.style.cssText
    = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:#9cf6ff;opacity:0.85;'
      + 'font:22px/1 monospace;pointer-events:none;';
  container.append(ring, deadzone, reticle, crosshair);

  let ringRadius = Math.min(vp.width, vp.height) * 0.16;
  const layoutRing = (): void => {
    const d = ringRadius * 2;
    ring.style.width = `${d}px`;
    ring.style.height = `${d}px`;
    const dz = ringRadius * AIM_DEADZONE * 2;
    deadzone.style.width = `${dz}px`;
    deadzone.style.height = `${dz}px`;
  };
  layoutRing();

  const world = makeWorld();
  const events = new EventBus<StarfighterEvent>();

  const keyboard = new KeyboardProvider({
    preventDefaultCodes: [Key.KeyW, Key.KeyA, Key.KeyS, Key.KeyD, Key.KeyR, Key.Space],
  });
  // Free-cursor steering: the pointer is reported relative to the view centre
  // and stays where you leave it — the ship keeps turning until you bring the
  // reticle back to the deadzone. No pointer lock.
  const pointer = new PointerProvider({
    buttons: [0],
    target: renderer.domElement,
    project: (ev, target) => {
      const rect = target.getBoundingClientRect();
      return { x: ev.clientX - rect.left - rect.width / 2, y: ev.clientY - rect.top - rect.height / 2 };
    },
  });
  const input = createInput<StarfighterAction>(
    {
      fire: [Key.Space, Pointer.LeftButton],
      reset: [Key.KeyR],
      rollLeft: [Key.KeyA],
      rollRight: [Key.KeyD],
      throttleDown: [Key.KeyS],
      throttleUp: [Key.KeyW],
    },
    [keyboard, pointer],
  );

  const state: GameState = {
    aimX: 0,
    aimY: 0,
    angVel: { x: 0, y: 0, z: 0 },
    cameraId: null,
    dtMs: LOGIC_TICK_MS,
    events,
    input,
    playerId: null,
    rng: makeSeededRng(0x5EED),
    score: 0,
    speed: 0,
    viewport: { h: vp.height, w: vp.width },
    world,
    targetSpawner: makeSpawner(() => TARGET_SPAWN_MS, {
      active: () => state.world.getTag(TargetTag).size < TARGET_CAP,
    }),
  };

  resetGame(state);

  // The reticle is the pointer clamped to the ring; its offset is the aim.
  const readAim = (): void => {
    let dx = pointer.state.x;
    let dy = pointer.state.y;
    const len = Math.hypot(dx, dy);
    if (len > ringRadius) {
      dx *= ringRadius / len;
      dy *= ringRadius / len;
    }
    state.aimX = dx / ringRadius;
    state.aimY = -dy / ringRadius; // screen-down is +Y; invert so up = +
  };
  vp.onResize(() => {
    renderer.resize(vp);
    resizeView(state, vp.width, vp.height);
    ringRadius = Math.min(vp.width, vp.height) * 0.16;
    layoutRing();
  });

  const scheduler = new Scheduler<GameState>()
    .add(makeCooldownSystem<GameState>())
    .add(shipSystem)
    .add(weaponSystem)
    .add(makeVelocityIntegration3DSystem<GameState>({ name: 'motion', runAfter: ['weapon'] }))
    .add(makeLifetimeSystem<GameState>({ runAfter: ['motion'] }))
    .add(shipBoundsSystem)
    .add(bulletSystem)
    .add(targetSystem);

  const tickSource = new FixedIntervalTickSource(LOGIC_TICK_MS);
  const tickRunner = new TickRunner<GameState>({
    scheduler,
    source: tickSource,
    getEvents: ctx => ctx.events,
    getWorld: () => state.world,
    onTickComplete: () => input.clearEdges(),
    contextFactory: () => {
      readAim();
      if (state.input.justPressed('reset'))
        resetGame(state);
      return state;
    },
  });
  tickRunner.start();

  const refreshScore = (): void => {
    scoreLabel.textContent = `Score: ${state.score}`;
  };
  const unsubScore = events.on('TargetDestroyed', refreshScore);

  // Posed per frame with the frame's own dt, so the smoothing matches the display rate.
  const cameraRig = makeCameraRigSystem({ cameraTag: CameraTag, targetTag: ShipTag });
  const renderTickSource = new AnimationFrameTickSource();
  const unsubRender = renderTickSource.subscribe(({ deltaMs }) => {
    cameraRig.run({ dtMs: deltaMs, world: state.world });
    reticle.style.transform = `translate(${state.aimX * ringRadius}px, ${-state.aimY * ringRadius}px)`;
    renderer.render(state);
  });
  renderTickSource.start();

  return (): void => {
    unsubScore();
    unsubRender();
    renderTickSource.stop();
    tickRunner.stop();
    input.dispose();
    renderer.dispose();
    vp.dispose();
    container.innerHTML = '';
  };
}
