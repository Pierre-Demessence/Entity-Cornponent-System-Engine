import type { EntityId, SchedulableSystem } from '@pierre/ecs';

import type { GameState } from './game';

import { CrateTag, JointDef, MovableTag, PositionDef, RenderableDef, RotationDef } from './components';
import { FLASH_SECONDS, FlashDef } from './flash';
import { addCrate, CRATE_FILL, FLASH_FILL, VIEW_H, VIEW_W } from './game';

/** Spring that ties the cursor to a grabbed body. Mass-scaled: a crate weighs about 10. */
const DRAG_STIFFNESS = 3500;
const DRAG_DAMPING = 220;
/** A crate counts as moving above this speed, in pixels per second or radians per second. */
const MOVING_SPEED = 4;

/** Where `point` sits in the body's own frame, so a grab keeps hold of the spot that was clicked. */
function toLocal(state: GameState, id: EntityId, point: { x: number; y: number }): { x: number; y: number } {
  const position = state.world.getStore(PositionDef).get(id)!;
  const angle = state.world.getStore(RotationDef).get(id)?.angle ?? 0;
  const dx = point.x - position.x;
  const dy = point.y - position.y;
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

/** What lies under the pointer: a grabbable body, solid scenery, or nothing. */
function pick(state: GameState): { blocked: boolean; target?: EntityId } {
  const movable = state.world.getTag(MovableTag);
  const hits = state.physics.intersectionsWithPoint(state.pointer);
  const target = hits.find(id => movable.has(id));
  return target === undefined ? { blocked: hits.length > 0 } : { blocked: false, target };
}

/** Moves the cursor body with the pointer, grabs a body on press (or drops a crate on empty space), lets go on release. */
export const pointerSystem: SchedulableSystem<GameState> = {
  name: 'pointer',
  run(state) {
    const { cursor, pointer, world } = state;
    if (cursor === null)
      return;
    const inside = pointer.x >= 0 && pointer.x <= VIEW_W && pointer.y >= 0 && pointer.y <= VIEW_H;
    if (inside)
      world.getStore(PositionDef).set(cursor, { x: pointer.x, y: pointer.y });
    // A press while a drag is live (a second finger) is ignored, so no joint is left behind.
    if (pointer.pressed && inside && !state.drag) {
      const { blocked, target } = pick(state);
      if (target === undefined) {
        // Solid scenery under the pointer is not empty space: a crate dropped inside it would be thrown out.
        if (!blocked)
          addCrate(state, pointer.x, pointer.y);
      }
      else {
        const joint = world.createEntity();
        world.getStore(JointDef).set(joint, {
          a: cursor,
          anchorA: { x: 0, y: 0 },
          anchorB: toLocal(state, target, pointer),
          b: target,
          damping: DRAG_DAMPING,
          kind: 'spring',
          restLength: 0,
          stiffness: DRAG_STIFFNESS,
        });
        state.drag = { joint, target };
      }
    }
    if ((pointer.released || !pointer.down) && state.drag) {
      world.destroyEntity(state.drag.joint);
      state.drag = null;
    }
    pointer.pressed = false;
    pointer.released = false;
  },
};

/** Lays each rope's picture between its two anchors, as the bodies have just moved. */
export const ropeSystem: SchedulableSystem<GameState> = {
  name: 'ropes',
  run(state) {
    const positions = state.world.getStore(PositionDef);
    const rotations = state.world.getStore(RotationDef);
    const renderables = state.world.getStore(RenderableDef);
    const world = (id: EntityId, anchor: { x: number; y: number }): { x: number; y: number } => {
      const position = positions.get(id);
      const angle = rotations.get(id)?.angle ?? 0;
      if (!position)
        return anchor;
      return {
        x: position.x + anchor.x * Math.cos(angle) - anchor.y * Math.sin(angle),
        y: position.y + anchor.x * Math.sin(angle) + anchor.y * Math.cos(angle),
      };
    };
    for (const rope of state.ropes) {
      const from = world(rope.a, rope.anchorA);
      const to = world(rope.b, rope.anchorB);
      positions.set(rope.visual, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
      rotations.set(rope.visual, { angle: Math.atan2(to.y - from.y, to.x - from.x) });
      renderables.set(rope.visual, { anchor: 'center', fill: '#b9c2d6', h: 3, kind: 'rect', w: Math.hypot(to.x - from.x, to.y - from.y) });
    }
  },
};

/** Fades a crate's white flash back to its own colour. */
export const flashSystem: SchedulableSystem<GameState> = {
  name: 'flash',
  run(state) {
    const flashes = state.world.getStore(FlashDef);
    const renderables = state.world.getStore(RenderableDef);
    const seconds = state.dtMs / 1000;
    for (const id of state.world.getTag(CrateTag)) {
      const flash = flashes.get(id);
      const look = renderables.get(id);
      if (!flash || !look || flash.seconds <= 0)
        continue;
      const left = Math.max(0, flash.seconds - seconds);
      flashes.set(id, { seconds: left });
      renderables.set(id, { ...look, fill: left > 0 ? FLASH_FILL : CRATE_FILL } as typeof look);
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
    const velocity = body.linvel();
    if (Math.hypot(velocity.x, velocity.y) > MOVING_SPEED || Math.abs(body.angvel()) > MOVING_SPEED / 20)
      moving++;
  }
  return moving;
}

/** How many crates sit in the basket. */
export function countInBasket(state: GameState): number {
  if (state.basket === null)
    return 0;
  const crates = state.world.getTag(CrateTag);
  return state.physics.intersectingWith(state.basket).filter(id => crates.has(id)).length;
}
