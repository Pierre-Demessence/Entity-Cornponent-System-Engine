import type { EntityId } from '#index';
import type { Collider, Joint, RigidBody } from './index';
import type { RapierApi2D } from './rapier-api';
import type { RapierPhysicsOptions } from './rapier-physics';

import { EcsWorld } from '#world';

import { PositionDef, RotationDef } from '../transform';
import { BodyVelocityDef, ColliderDef, ExternalForceDef, ExternalImpulseDef, JointDef, RigidBodyDef } from './index';
import { RapierPhysics } from './rapier-physics';

/** Test helpers shared by the module's tests; they take the Rapier namespace, so only test files import `@dimforge`. */

/** One 60 Hz step, in milliseconds. */
export const DT = 1000 / 60;

export const unitBox: Collider = { shape: { h: 1, kind: 'box', w: 1 } };
export const noGravity = { gravity: { x: 0, y: 0 } };

export interface Setup<R extends RapierApi2D> { ecs: EcsWorld; physics: RapierPhysics<R> }

/** An ECS world with every physics component registered, and a `RapierPhysics` over `rapier`. */
export function setup<R extends RapierApi2D>(rapier: R, options?: RapierPhysicsOptions): Setup<R> {
  const ecs = new EcsWorld();
  ecs.registerComponent(PositionDef);
  ecs.registerComponent(RotationDef);
  ecs.registerComponent(RigidBodyDef);
  ecs.registerComponent(ColliderDef);
  ecs.registerComponent(BodyVelocityDef);
  ecs.registerComponent(JointDef);
  ecs.registerComponent(ExternalForceDef);
  ecs.registerComponent(ExternalImpulseDef);
  return { ecs, physics: new RapierPhysics(rapier, options) };
}

export interface Spawn {
  body?: RigidBody;
  collider?: Collider;
  force?: { torque?: number; x?: number; y?: number };
  impulse?: { torque?: number; x?: number; y?: number };
  rotation?: number;
  velocity?: { angular?: number; vx?: number; vy?: number };
  x?: number;
  y?: number;
}

/** Create an entity with the components `spec` names. */
export function spawn(ecs: EcsWorld, spec: Spawn): EntityId {
  const id = ecs.createEntity();
  ecs.getStore(PositionDef).set(id, { x: spec.x ?? 0, y: spec.y ?? 0 });
  if (spec.body)
    ecs.getStore(RigidBodyDef).set(id, spec.body);
  if (spec.collider)
    ecs.getStore(ColliderDef).set(id, spec.collider);
  if (spec.force)
    ecs.getStore(ExternalForceDef).set(id, { torque: spec.force.torque ?? 0, x: spec.force.x ?? 0, y: spec.force.y ?? 0 });
  if (spec.impulse)
    ecs.getStore(ExternalImpulseDef).set(id, { torque: spec.impulse.torque ?? 0, x: spec.impulse.x ?? 0, y: spec.impulse.y ?? 0 });
  if (spec.rotation !== undefined)
    ecs.getStore(RotationDef).set(id, { angle: spec.rotation });
  if (spec.velocity)
    ecs.getStore(BodyVelocityDef).set(id, { angular: spec.velocity.angular ?? 0, vx: spec.velocity.vx ?? 0, vy: spec.velocity.vy ?? 0 });
  return id;
}

/** Create a joint entity between two entities. */
export function spawnJoint(ecs: EcsWorld, joint: Joint): EntityId {
  const id = ecs.createEntity();
  ecs.getStore(JointDef).set(id, joint);
  return id;
}

/** Step `steps` times at 60 Hz. */
export function run<R extends RapierApi2D>(s: Setup<R>, steps: number): void {
  for (let i = 0; i < steps; i++)
    s.physics.step(s.ecs, DT);
}

export function position(ecs: EcsWorld, id: EntityId): { x: number; y: number } {
  return { ...ecs.getStore(PositionDef).get(id)! };
}
