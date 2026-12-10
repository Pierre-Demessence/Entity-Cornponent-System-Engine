import type { EntityId } from '#index';
import type { Vec3 } from '../math';

/** Two colliders started touching (or, for a sensor, overlapping). `a` and `b` are the colliders' entities. */
export interface CollisionStarted3D {
  a: EntityId;
  b: EntityId;
  /** Whether either collider is a sensor. */
  sensor: boolean;
  type: 'CollisionStarted';
}

/** Two colliders stopped touching (or, for a sensor, overlapping). */
export interface CollisionEnded3D {
  a: EntityId;
  b: EntityId;
  /** Whether either collider is a sensor. */
  sensor: boolean;
  type: 'CollisionEnded';
}

/** The force between two colliders passed a collider's `contactForceThreshold` in one step. */
export interface ContactForce3D {
  a: EntityId;
  b: EntityId;
  /** Direction of the strongest single contact force. */
  maxForceDirection: Vec3;
  /** Magnitude of the strongest single contact force. */
  maxForceMagnitude: number;
  /** Sum of every contact force between the two colliders. */
  totalForce: Vec3;
  totalForceMagnitude: number;
  type: 'ContactForce';
}

/** Everything `RapierPhysics3D` can emit. */
export type PhysicsEvent3D = CollisionEnded3D | CollisionStarted3D | ContactForce3D;

/**
 * Where `RapierPhysics3D` sends its events: anything with an `emit`, such as an
 * `EventBus<PhysicsEvent3D>` the game flushes itself.
 */
export interface PhysicsEventSink3D {
  emit: (event: PhysicsEvent3D) => void;
}
