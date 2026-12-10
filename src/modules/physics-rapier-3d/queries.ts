import type { EntityId } from '#index';
import type { Quat, Vec3 } from '../math';
import type { ColliderGroups3D } from './collider';

/** Filters shared by every spatial query of `RapierPhysics3D`. */
export interface PhysicsQueryOptions3D {
  /**
   * An entity to skip: its collider, and every collider on its body, so a
   * character does not hit itself.
   */
  exclude?: EntityId;
  /**
   * Only hit colliders this filter lets through, using the same rule as
   * contacts: the query's `filter` must match the collider's `memberships`, and
   * the collider's `filter` the query's `memberships`.
   */
  groups?: ColliderGroups3D;
  /** Also hit sensors. Default false. */
  sensors?: boolean;
}

/** Where a shape sits for a shape query. */
export interface PhysicsShapePose3D {
  /** The shape's orientation. Need not be a unit quaternion; an all-zero one counts as none. Default: no turn. */
  rotation?: Quat;
  x: number;
  y: number;
  z: number;
}

/** The nearest collider a ray hit. */
export interface PhysicsRayHit3D {
  /** How far along the ray the hit is, in game units. */
  distance: number;
  /** The entity whose collider was hit. */
  entity: EntityId;
  /** The surface normal at the hit, pointing out of the collider. Zero when the ray starts inside one. */
  normal: Vec3;
  /** Where the ray hit. */
  point: Vec3;
}

/** The first collider a moving shape touched. */
export interface PhysicsShapeHit3D {
  /** How far the shape moved before touching, in game units. */
  distance: number;
  /** The entity whose collider was hit. */
  entity: EntityId;
}
