import type { EntityId } from '#index';
import type { PhysicsPoint } from './point';

/** Two colliders started touching (or, for a sensor, overlapping). `a` and `b` are the colliders' entities. */
export interface CollisionStarted {
  a: EntityId;
  b: EntityId;
  /** Whether either collider is a sensor. */
  sensor: boolean;
  type: 'CollisionStarted';
}

/** Two colliders stopped touching (or, for a sensor, overlapping). */
export interface CollisionEnded {
  a: EntityId;
  b: EntityId;
  /** Whether either collider is a sensor. */
  sensor: boolean;
  type: 'CollisionEnded';
}

/** The force between two colliders passed a collider's `contactForceThreshold` in one step. */
export interface ContactForce {
  a: EntityId;
  b: EntityId;
  /** Direction of the strongest single contact force. */
  maxForceDirection: PhysicsPoint;
  /** Magnitude of the strongest single contact force. */
  maxForceMagnitude: number;
  /** Sum of every contact force between the two colliders. */
  totalForce: PhysicsPoint;
  totalForceMagnitude: number;
  type: 'ContactForce';
}

/** Everything `RapierPhysics` can emit. */
export type PhysicsEvent = CollisionEnded | CollisionStarted | ContactForce;

/**
 * Where `RapierPhysics` sends its events: anything with an `emit`, such as an
 * `EventBus<PhysicsEvent>` the game flushes itself.
 */
export interface PhysicsEventSink {
  emit: (event: PhysicsEvent) => void;
}
