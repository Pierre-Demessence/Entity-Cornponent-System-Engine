import type { EntityId, SchedulableSystem } from '@pierre/ecs';
import type { Vec3 } from '@pierre/ecs/modules/math';

import type { GameState } from './game';

import { Scheduler } from '@pierre/ecs';
import { getCameraPose, screenPointToRay } from '@pierre/ecs/modules/camera-3d';
import { quatLookRotation, quatRotate, vec3Add, vec3Length, vec3Scale, vec3Sub } from '@pierre/ecs/modules/math';

import {
  BallTag,
  Camera3DDef,
  CrateTag,
  FLASH_SECONDS,
  FlashDef,
  Position3DDef,
  PropTag,
  RodDef,
  Rotation3DDef,
} from './components';
import { addBall, BALL_RADIUS, BALL_SPEED, cameraRigSystem, VOID_Y } from './game';

/** A crate counts as moving above this speed, in units per second or radians per second. */
const MOVING_SPEED = 0.1;
const MOVING_SPIN = 0.2;

/** Fires a ball along the ray through the clicked pixel. */
export const shotSystem: SchedulableSystem<GameState> = {
  name: 'shot',
  runAfter: ['camera-rig'],
  run(state) {
    const { camera, shot, world } = state;
    state.shot = null;
    if (!shot || camera === null)
      return;
    const lens = world.getStore(Camera3DDef).get(camera);
    if (!lens)
      return;
    const ray = screenPointToRay(shot.x, shot.y, lens, getCameraPose(world, camera));
    // Start a little ahead of the lens. Zoomed right in beside a prop, the ball can start inside it and be pushed out hard; the camera's 4-unit minimum distance keeps that rare.
    addBall(state, vec3Add(ray.origin, vec3Scale(ray.dir, 1 + BALL_RADIUS)), vec3Scale(ray.dir, BALL_SPEED));
  },
};

/** Removes whatever fell out of the world. */
export const voidSystem: SchedulableSystem<GameState> = {
  name: 'void',
  run(state) {
    const positions = state.world.getStore(Position3DDef);
    for (const id of [...state.world.getTag(PropTag)]) {
      if ((positions.get(id)?.y ?? 0) < VOID_Y)
        state.world.destroyEntity(id);
    }
  },
};

/** Lays each rod's picture between its two anchors, as the bodies have just moved. */
export const rodSystem: SchedulableSystem<GameState> = {
  name: 'rods',
  run(state) {
    const positions = state.world.getStore(Position3DDef);
    const rotations = state.world.getStore(Rotation3DDef);
    const rods = state.world.getStore(RodDef);
    const anchorInWorld = (id: EntityId, anchor: Vec3): Vec3 => {
      const position = positions.get(id);
      const rotation = rotations.get(id);
      if (!position)
        return anchor;
      return vec3Add(position, rotation ? quatRotate(rotation, anchor) : anchor);
    };
    for (const rod of state.rods) {
      const from = anchorInWorld(rod.a, rod.anchorA);
      const to = anchorInWorld(rod.b, rod.anchorB);
      const along = vec3Sub(to, from);
      positions.set(rod.visual, vec3Scale(vec3Add(from, to), 0.5));
      rotations.set(rod.visual, quatLookRotation(along));
      rods.set(rod.visual, { length: vec3Length(along) });
    }
  },
};

/** Fades a crate's white flash back to its own colour. */
export const flashSystem: SchedulableSystem<GameState> = {
  name: 'flash',
  run(state) {
    const flashes = state.world.getStore(FlashDef);
    const seconds = state.dtMs / 1000;
    for (const id of state.world.getTag(CrateTag)) {
      const flash = flashes.get(id);
      if (flash && flash.seconds > 0)
        flashes.set(id, { seconds: Math.max(0, flash.seconds - seconds) });
    }
  },
};

/** Counts a hard hit and flashes the crates in it; a crate already flashing does not count again. */
export function onContactForce(state: GameState, a: EntityId, b: EntityId): void {
  const crates = state.world.getTag(CrateTag);
  const flashes = state.world.getStore(FlashDef);
  let fresh = false;
  for (const id of [a, b]) {
    const flash = flashes.get(id);
    if (!crates.has(id) || !flash)
      continue;
    if (flash.seconds <= 0)
      fresh = true;
    flashes.set(id, { seconds: FLASH_SECONDS });
  }
  if (fresh)
    state.impacts++;
}

/** How many crates are still moving. */
export function countMoving(state: GameState): number {
  let moving = 0;
  for (const id of state.world.getTag(CrateTag)) {
    const body = state.physics.body(id);
    if (!body)
      continue;
    const v = body.linvel();
    const w = body.angvel();
    if (Math.hypot(v.x, v.y, v.z) > MOVING_SPEED || Math.hypot(w.x, w.y, w.z) > MOVING_SPIN)
      moving++;
  }
  return moving;
}

/** How many crates and balls lie in the zone. */
export function countInZone(state: GameState): number {
  if (state.zone === null)
    return 0;
  const props = state.world.getTag(PropTag);
  return state.physics.intersectingWith(state.zone).filter(id => props.has(id)).length;
}

/** The fired balls still in the scene. */
export function countBalls(state: GameState): number {
  return [...state.world.getTag(BallTag)].length;
}

/** Every system of the sandbox in tick order: camera, click, physics, then what reads the bodies' new poses. */
export function makeScheduler(state: GameState): Scheduler<GameState> {
  return new Scheduler<GameState>()
    .add(cameraRigSystem)
    .add(shotSystem)
    .add(state.physics.system({ runAfter: ['shot'] }))
    .add(rodSystem)
    .add(flashSystem)
    .add(voidSystem);
}
