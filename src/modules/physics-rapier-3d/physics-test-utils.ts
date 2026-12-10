import type { EntityId } from '#index';
import type { Quat, Vec3 } from '../math';
import type { BodyVelocity3D, Collider3D, ExternalLoad3D, Joint3D, RigidBody3D } from './index';
import type { RapierApi3D } from './rapier-api';
import type { RapierPhysics3DOptions } from './rapier-physics';

import { EcsWorld } from '#world';

import { Position3DDef, Rotation3DDef } from '../transform-3d';
import {
  BodyVelocity3DDef,
  Collider3DDef,
  ExternalForce3DDef,
  ExternalImpulse3DDef,
  Joint3DDef,
  RigidBody3DDef,
} from './index';
import { RapierPhysics3D } from './rapier-physics';

/** Test helpers shared by the module's tests; they take the Rapier namespace, so only test files import `@dimforge`. */

/** One 60 Hz step, in milliseconds. */
export const DT = 1000 / 60;

export const unitBox: Collider3D = { shape: { d: 1, h: 1, kind: 'box', w: 1 } };
export const noGravity = { gravity: { x: 0, y: 0, z: 0 } };

export interface Setup<R extends RapierApi3D> { ecs: EcsWorld; physics: RapierPhysics3D<R> }

/** An ECS world with every physics component registered, and a `RapierPhysics3D` over `rapier`. */
export function setup<R extends RapierApi3D>(rapier: R, options?: RapierPhysics3DOptions): Setup<R> {
  const ecs = new EcsWorld();
  ecs.registerComponent(Position3DDef);
  ecs.registerComponent(Rotation3DDef);
  ecs.registerComponent(RigidBody3DDef);
  ecs.registerComponent(Collider3DDef);
  ecs.registerComponent(BodyVelocity3DDef);
  ecs.registerComponent(Joint3DDef);
  ecs.registerComponent(ExternalForce3DDef);
  ecs.registerComponent(ExternalImpulse3DDef);
  return { ecs, physics: new RapierPhysics3D(rapier, options) };
}

const NO_LOAD: ExternalLoad3D = { torqueX: 0, torqueY: 0, torqueZ: 0, x: 0, y: 0, z: 0 };

export interface Spawn {
  body?: RigidBody3D;
  collider?: Collider3D;
  force?: Partial<ExternalLoad3D>;
  impulse?: Partial<ExternalLoad3D>;
  rotation?: Quat;
  velocity?: Partial<BodyVelocity3D>;
  x?: number;
  y?: number;
  z?: number;
}

/** Create an entity with the components `spec` names. */
export function spawn(ecs: EcsWorld, spec: Spawn): EntityId {
  const id = ecs.createEntity();
  ecs.getStore(Position3DDef).set(id, { x: spec.x ?? 0, y: spec.y ?? 0, z: spec.z ?? 0 });
  if (spec.body)
    ecs.getStore(RigidBody3DDef).set(id, spec.body);
  if (spec.collider)
    ecs.getStore(Collider3DDef).set(id, spec.collider);
  if (spec.force)
    ecs.getStore(ExternalForce3DDef).set(id, { ...NO_LOAD, ...spec.force });
  if (spec.impulse)
    ecs.getStore(ExternalImpulse3DDef).set(id, { ...NO_LOAD, ...spec.impulse });
  if (spec.rotation)
    ecs.getStore(Rotation3DDef).set(id, { ...spec.rotation });
  if (spec.velocity)
    ecs.getStore(BodyVelocity3DDef).set(id, { angularX: 0, angularY: 0, angularZ: 0, vx: 0, vy: 0, vz: 0, ...spec.velocity });
  return id;
}

/** Create a joint entity between two entities. */
export function spawnJoint(ecs: EcsWorld, joint: Joint3D): EntityId {
  const id = ecs.createEntity();
  ecs.getStore(Joint3DDef).set(id, joint);
  return id;
}

/** Step `steps` times at 60 Hz. */
export function run<R extends RapierApi3D>(s: Setup<R>, steps: number): void {
  for (let i = 0; i < steps; i++)
    s.physics.step(s.ecs, DT);
}

export function position(ecs: EcsWorld, id: EntityId): Vec3 {
  return { ...ecs.getStore(Position3DDef).get(id)! };
}
