import type { ComponentDef, TagDef } from '@pierre/ecs';

import { simpleComponent } from '@pierre/ecs';

export { Camera3DDef, OrbitRigDef } from '@pierre/ecs/modules/camera-3d';
export {
  BodyVelocity3DDef,
  Collider3DDef,
  Joint3DDef,
  RigidBody3DDef,
} from '@pierre/ecs/modules/physics-rapier-3d';
export { Position3DDef, Rotation3DDef } from '@pierre/ecs/modules/transform-3d';

/** How an entity is painted: a colour as 0xRRGGBB and an opacity from 0 to 1. Its size comes from its collider. */
export interface Look { color: number; opacity: number }

export const LookDef: ComponentDef<Look> = simpleComponent<Look>('look', { color: 'number', opacity: 'number' });

/** Seconds left of a crate's white flash after a hard hit; 0 when it is not flashing. */
export interface Flash { seconds: number }

export const FlashDef: ComponentDef<Flash> = simpleComponent<Flash>('flash', { seconds: 'number' });

/** A thin bar drawn between two body anchors: the joint does the holding, this entity the picture. */
export interface Rod { length: number }

export const RodDef: ComponentDef<Rod> = simpleComponent<Rod>('rod', { length: 'number' });

export const FLASH_SECONDS = 0.35;

/** A box the player can knock over; the sandbox counts and flashes these. */
export const CrateTag: TagDef = { name: 'crate' };
/** A ball fired by a click. */
export const BallTag: TagDef = { name: 'ball' };
/** Anything dynamic the sensor zone counts: crates and fired balls. */
export const PropTag: TagDef = { name: 'prop' };
/** The orbit camera entity. */
export const CameraTag: TagDef = { name: 'camera-entity' };
/** The point the camera circles: the middle of the crate tower. */
export const TargetTag: TagDef = { name: 'camera-target' };
