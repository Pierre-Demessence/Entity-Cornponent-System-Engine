import type { TagDef } from '@pierre/ecs';

export {
  BodyVelocityDef,
  ColliderDef,
  JointDef,
  RigidBodyDef,
} from '@pierre/ecs/modules/physics-rapier';
export { RenderableDef } from '@pierre/ecs/modules/render-canvas2d';
export { PositionDef, RotationDef } from '@pierre/ecs/modules/transform';

/** A box the player can drop, drag and knock over; the sandbox counts and flashes these. */
export const CrateTag: TagDef = { name: 'crate' };
/** Anything dynamic the mouse can grab: crates, bridge planks and the wrecking ball. */
export const MovableTag: TagDef = { name: 'movable' };
