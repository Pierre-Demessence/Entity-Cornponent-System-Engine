import type { EntityId } from '#index';
import type { ColliderGroups } from './collider';
import type { PhysicsPoint } from './point';

/** Filters shared by every spatial query of `RapierPhysics`. */
export interface PhysicsQueryOptions {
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
  groups?: ColliderGroups;
  /** Also hit sensors. Default false. */
  sensors?: boolean;
}

/** Where a shape sits for a shape query. */
export interface PhysicsShapePose {
  /** Radians. Default 0. */
  angle?: number;
  x: number;
  y: number;
}

/** The nearest collider a ray hit. */
export interface PhysicsRayHit {
  /** How far along the ray the hit is, in game units. */
  distance: number;
  /** The entity whose collider was hit. */
  entity: EntityId;
  /** The surface normal at the hit, pointing out of the collider. */
  normal: PhysicsPoint;
  /** Where the ray hit. */
  point: PhysicsPoint;
}

/** The first collider a moving shape touched. */
export interface PhysicsShapeHit {
  /** How far the shape moved before touching, in game units. */
  distance: number;
  /** The entity whose collider was hit. */
  entity: EntityId;
}
