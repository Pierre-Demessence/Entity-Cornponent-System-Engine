import type { ComponentStoreLike, EcsWorld, EntityId, SchedulableSystem } from '#index';
import type { BodyVelocity } from './body-velocity';
import type { Collider } from './collider';
import type { Joint } from './joint';
import type { PhysicsPoint } from './point';
import type {
  RapierApi2D,
  RapierCollider,
  RapierJoint,
  RapierRigidBody,
  RapierRigidBodyDesc,
  RapierWorld,
} from './rapier-api';
import type { RigidBody } from './rigid-body';

import { formatEntityId } from '#index';

import { PositionDef, RotationDef } from '../transform';
import { BodyVelocityDef } from './body-velocity';
import { ColliderDef } from './collider';
import { JointDef } from './joint';
import { buildJointData, configureJoint } from './joints';
import { RigidBodyDef } from './rigid-body';
import { applyMaterial, buildShapeDesc } from './shapes';
import { structurallyEqual } from './snapshot';

/** What {@link RapierPhysics.system} reads from the tick context. */
export interface RapierPhysicsTickCtx {
  /** Milliseconds this step simulates. Run the system under a fixed tick. */
  dtMs: number;
  world: EcsWorld;
}

/** Options for {@link RapierPhysics.system}. */
export interface RapierPhysicsSystemOptions {
  /** System name. Default `'physics'`. */
  name?: string;
  /** Scheduler phase, when the scheduler uses phases. */
  phase?: string;
  runAfter?: readonly string[];
  runBefore?: readonly string[];
}

/** Options for {@link RapierPhysics}. */
export interface RapierPhysicsOptions {
  /** Gravity in units per second squared. Default: `9.81 × lengthUnit` downward (+y). */
  gravity?: PhysicsPoint;
  /** Game units per metre, which Rapier's tolerances and default gravity follow. Default 1. */
  lengthUnit?: number;
  /**
   * Write positions through `world.move(PositionDef, …)`, so a spatial index
   * enabled on `PositionDef` (`world.enableSpatial`) stays correct. Default false.
   */
  positionIndexed?: boolean;
}

/** Everything the module tracks for one entity's body. */
interface BodyRecord {
  angle: number;
  angular: number;
  body: RapierRigidBody;
  /** The `RigidBodyDef` value the body was last built or updated from. */
  def: RigidBody;
  /** Whether the entity had `RotationDef` / `BodyVelocityDef` at the last step; a component that appears later is a baseline, not an edit. */
  hasRotation: boolean;
  hasVelocity: boolean;
  vx: number;
  vy: number;
  x: number;
  y: number;
}

/** Everything the module tracks for one entity's collider. */
interface ColliderRecord {
  /** Entity pose the body-less collider was last placed at: `x`, `y` and `angle`. */
  angle: number;
  /** The body the collider is attached to, or `undefined` for a fixed, body-less collider. */
  body: RapierRigidBody | undefined;
  /** Absent when Rapier refused the shape; nothing is retried until the def or the body changes. */
  collider: RapierCollider | undefined;
  def: Collider;
  x: number;
  y: number;
}

/** Everything the module tracks for one joint entity. */
interface JointRecord {
  bodyA: RapierRigidBody;
  bodyB: RapierRigidBody;
  def: Joint;
  /** Absent when the joint was refused; a refused multibody joint is retried each step, anything else when the def or a body changes. */
  joint: RapierJoint | undefined;
  /** Why a multibody joint was skipped, until the joint that blocked it goes away. */
  refusal: string | undefined;
}

/** The component stores a step reads, resolved once per step. */
interface Stores {
  body: ComponentStoreLike<RigidBody> | undefined;
  collider: ComponentStoreLike<Collider> | undefined;
  joint: ComponentStoreLike<Joint> | undefined;
  position: ComponentStoreLike<{ x: number; y: number }>;
  rotation: ComponentStoreLike<{ angle: number }> | undefined;
  velocity: ComponentStoreLike<BodyVelocity> | undefined;
}

const DEFAULT_GRAVITY = 9.81;

function warn(message: string): void {
  console.warn(`[physics-rapier] ${message}`);
}

/**
 * Runs Rapier's 2D physics over the entities of an {@link EcsWorld}: bodies,
 * colliders and joints are described by components, and the step writes poses
 * and velocities back into `PositionDef`, `RotationDef` and `BodyVelocityDef`.
 *
 * Generic over the Rapier namespace it was given, so {@link world},
 * {@link body} and {@link collider} keep that build's own types and expose
 * Rapier's full API as an escape hatch.
 */
export class RapierPhysics<R extends RapierApi2D> {
  private readonly bodies = new Map<EntityId, BodyRecord>();
  private readonly colliders = new Map<EntityId, ColliderRecord>();
  private disposed = false;
  private ecs: EcsWorld | undefined;
  private readonly entityOfBodyHandle = new Map<number, EntityId>();
  private readonly entityOfColliderHandle = new Map<number, EntityId>();
  private readonly gravity: PhysicsPoint;
  private readonly joints = new Map<EntityId, JointRecord>();
  private readonly lengthUnit: number;
  private readonly positionIndexed: boolean;
  /** The Rapier namespace this instance was given. */
  readonly rapier: R;
  private rapierWorld: RapierWorld;

  /**
   * @param rapier The initialised Rapier 2D namespace (`await RAPIER.init()` first).
   */
  constructor(rapier: R, options: RapierPhysicsOptions = {}) {
    this.rapier = rapier;
    this.lengthUnit = options.lengthUnit ?? 1;
    this.gravity = options.gravity ?? { x: 0, y: DEFAULT_GRAVITY * this.lengthUnit };
    this.positionIndexed = options.positionIndexed ?? false;
    this.rapierWorld = this.createRapierWorld();
  }

  private applyBodyDef(record: BodyRecord, def: RigidBody): void {
    const { body } = record;
    if (def.type !== record.def.type)
      body.setBodyType(this.bodyType(def.type), true);
    body.setGravityScale(def.gravityScale ?? 1, true);
    body.setLinearDamping(def.linearDamping ?? 0);
    body.setAngularDamping(def.angularDamping ?? 0);
    body.enableCcd(def.ccd ?? false);
    body.setDominanceGroup(def.dominance ?? 0);
    body.lockRotations(def.lockRotation ?? false, true);
    body.setEnabledTranslations(!(def.lockX ?? false), !(def.lockY ?? false), true);
    record.def = structuredClone(def);
  }

  /** The Rapier body of an entity, typed as the caller's Rapier build; `undefined` before the first step or when it has none. */
  body(id: EntityId): ReturnType<InstanceType<R['World']>['getRigidBody']> | undefined {
    return this.bodies.get(id)?.body as ReturnType<InstanceType<R['World']>['getRigidBody']> | undefined;
  }

  private bodyDesc(def: RigidBody, pose: { angle: number; x: number; y: number }, velocity: { angular: number; vx: number; vy: number }): RapierRigidBodyDesc {
    const { RigidBodyDesc } = this.rapier;
    const created = def.type === 'dynamic'
      ? RigidBodyDesc.dynamic()
      : def.type === 'fixed'
        ? RigidBodyDesc.fixed()
        : def.type === 'kinematic-position' ? RigidBodyDesc.kinematicPositionBased() : RigidBodyDesc.kinematicVelocityBased();
    const desc = created
      .setTranslation(pose.x, pose.y)
      .setRotation(pose.angle)
      .setLinvel(velocity.vx, velocity.vy)
      .setAngvel(velocity.angular)
      .setGravityScale(def.gravityScale ?? 1)
      .setLinearDamping(def.linearDamping ?? 0)
      .setAngularDamping(def.angularDamping ?? 0)
      .setCcdEnabled(def.ccd ?? false)
      .setCanSleep(def.canSleep ?? true)
      .setDominanceGroup(def.dominance ?? 0)
      .enabledTranslations(!(def.lockX ?? false), !(def.lockY ?? false));
    return def.lockRotation ? desc.lockRotations() : desc;
  }

  /** A fixed collider has no body; its pose is the entity's, shifted and turned by the collider's offset. */
  private bodylessPose(def: Collider, pose: { angle: number; x: number; y: number }): { angle: number; x: number; y: number } {
    const offset = def.offset;
    if (!offset)
      return pose;
    const cos = Math.cos(pose.angle);
    const sin = Math.sin(pose.angle);
    return {
      angle: pose.angle + offset.angle,
      x: pose.x + offset.x * cos - offset.y * sin,
      y: pose.y + offset.x * sin + offset.y * cos,
    };
  }

  private bodyType(type: RigidBody['type']): number {
    const types = this.rapier.RigidBodyType;
    switch (type) {
      case 'dynamic': return types.Dynamic;
      case 'fixed': return types.Fixed;
      case 'kinematic-position': return types.KinematicPositionBased;
      case 'kinematic-velocity': return types.KinematicVelocityBased;
    }
  }

  /** The Rapier collider of an entity, typed as the caller's Rapier build; `undefined` when it has none. */
  collider(id: EntityId): ReturnType<InstanceType<R['World']>['getCollider']> | undefined {
    return this.colliders.get(id)?.collider as ReturnType<InstanceType<R['World']>['getCollider']> | undefined;
  }

  /**
   * `carried` is the angle and motion of the body this one replaces: the new
   * body starts from them, while the record keeps mirroring the components so
   * values the old body had stopped writing are not taken for edits.
   */
  private createBody(id: EntityId, def: RigidBody, stores: Stores, carried?: BodyVelocity & { angle: number }): void {
    const rotation = stores.rotation?.get(id);
    const velocity = stores.velocity?.get(id);
    const position = stores.position.get(id)!;
    const pose = { angle: rotation?.angle ?? carried?.angle ?? 0, x: position.x, y: position.y };
    const motion = carried ?? velocity ?? { angular: 0, vx: 0, vy: 0 };
    const body = this.rapierWorld.createRigidBody(this.bodyDesc(def, pose, motion));
    const mirrored = velocity ?? motion;
    this.bodies.set(id, {
      angle: pose.angle,
      angular: mirrored.angular,
      body,
      def: structuredClone(def),
      hasRotation: rotation !== undefined,
      hasVelocity: velocity !== undefined,
      vx: mirrored.vx,
      vy: mirrored.vy,
      x: pose.x,
      y: pose.y,
    });
    this.entityOfBodyHandle.set(body.handle, id);
  }

  private createCollider(id: EntityId, def: Collider, body: RapierRigidBody | undefined, stores: Stores): void {
    const pose = this.poseOf(id, stores);
    const record: ColliderRecord = {
      angle: pose.angle,
      body,
      collider: undefined,
      def: structuredClone(def),
      x: pose.x,
      y: pose.y,
    };
    this.colliders.set(id, record);
    try {
      const desc = buildShapeDesc(this.rapier, def.shape);
      if (desc === null) {
        warn(`entity ${formatEntityId(id)}: Rapier refused the ${def.shape.kind} shape; the collider is skipped.`);
        return;
      }
      applyMaterial(desc, def);
      if (body) {
        if (def.offset)
          desc.setTranslation(def.offset.x, def.offset.y).setRotation(def.offset.angle);
      }
      else {
        const placed = this.bodylessPose(def, pose);
        desc.setTranslation(placed.x, placed.y).setRotation(placed.angle);
      }
      record.collider = this.rapierWorld.createCollider(desc, body);
      this.entityOfColliderHandle.set(record.collider.handle, id);
    }
    catch (error) {
      warn(`entity ${formatEntityId(id)}: Rapier failed to build the ${def.shape.kind} shape; the collider is skipped. ${String(error)}`);
    }
  }

  /** `warned` is set when the joint was already refused for this reason, so a retry stays quiet. */
  private createJoint(id: EntityId, def: Joint, bodyA: RapierRigidBody, bodyB: RapierRigidBody, warned = false): void {
    const record: JointRecord = { bodyA, bodyB, def: structuredClone(def), joint: undefined, refusal: undefined };
    this.joints.set(id, record);
    record.refusal = def.multibody ? this.multibodyRefusal(bodyA, bodyB) : undefined;
    if (record.refusal) {
      if (!warned)
        warn(`entity ${formatEntityId(id)}: the multibody ${def.kind} joint is skipped, because ${record.refusal}.`);
      return;
    }
    try {
      const data = buildJointData(this.rapier, def);
      record.joint = def.multibody
        ? this.rapierWorld.createMultibodyJoint(data, bodyA, bodyB, true)
        : this.rapierWorld.createImpulseJoint(data, bodyA, bodyB, true);
      const ignored = configureJoint(record.joint, def);
      if (ignored)
        warn(`entity ${formatEntityId(id)}: Rapier's multibody joints take no ${ignored}; the ${def.kind} joint ignores it.`);
    }
    catch (error) {
      // The Rapier joint, if it was created, stays in the record so removing the entity still frees it.
      warn(`entity ${formatEntityId(id)}: Rapier failed to build the ${def.kind} joint; it is skipped or left unconfigured. ${String(error)}`);
    }
  }

  private createRapierWorld(): RapierWorld {
    const world = new this.rapier.World(this.gravity);
    world.lengthUnit = this.lengthUnit;
    return world;
  }

  /** Free every Rapier object. The world is not usable afterwards, and nor is {@link step}. */
  dispose(): void {
    if (this.disposed)
      return;
    this.dropAll();
    this.disposed = true;
  }

  private dropAll(): void {
    this.bodies.clear();
    this.colliders.clear();
    this.joints.clear();
    this.entityOfBodyHandle.clear();
    this.entityOfColliderHandle.clear();
    this.rapierWorld.free();
    this.ecs = undefined;
  }

  /** The entity a Rapier collider handle belongs to, or `undefined` when it is not one of ours. */
  entityOfCollider(handle: number): EntityId | undefined {
    return this.entityOfColliderHandle.get(handle);
  }

  /**
   * The Rapier joint of a joint entity, typed as the caller's Rapier build:
   * an impulse joint, or a multibody joint when the `JointDef` has `multibody`.
   * `undefined` while it waits for its bodies or was skipped.
   */
  joint(id: EntityId): ReturnType<InstanceType<R['World']>['createImpulseJoint']> | ReturnType<InstanceType<R['World']>['createMultibodyJoint']> | undefined {
    return this.joints.get(id)?.joint as ReturnType<InstanceType<R['World']>['createImpulseJoint']> | ReturnType<InstanceType<R['World']>['createMultibodyJoint']> | undefined;
  }

  /**
   * Why Rapier would refuse a multibody joint from `bodyA` to `bodyB`, or `undefined` when it would not.
   * Rapier does not return an error for these: it panics inside its wasm, and the world is unusable
   * afterwards, so they are caught here before the joint is created.
   */
  private multibodyRefusal(bodyA: RapierRigidBody, bodyB: RapierRigidBody): string | undefined {
    const links = [...this.joints.values()].filter(record => record.def.multibody && record.joint);
    if (links.some(record => record.bodyB === bodyB))
      return 'its second body already hangs from another multibody joint';
    const reached = new Set([bodyA]);
    const queue = [bodyA];
    for (const body of queue) {
      for (const record of links) {
        const next = record.bodyA === body ? record.bodyB : record.bodyB === body ? record.bodyA : undefined;
        if (next && !reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }
    return reached.has(bodyB) ? 'its bodies are already linked by multibody joints, and a loop is not allowed' : undefined;
  }

  private poseOf(id: EntityId, stores: Stores): { angle: number; x: number; y: number } {
    const position = stores.position.get(id)!;
    return { angle: stores.rotation?.get(id)?.angle ?? 0, x: position.x, y: position.y };
  }

  /** Push the edits game code made to poses and velocities since the last step, into the bodies. */
  private pushBodyEdits(id: EntityId, record: BodyRecord, stores: Stores): void {
    const { body } = record;
    const position = stores.position.get(id)!;
    const rotation = stores.rotation?.get(id);
    const kinematic = record.def.type === 'kinematic-position';
    if (position.x !== record.x || position.y !== record.y) {
      const to = { x: position.x, y: position.y };
      if (kinematic)
        body.setNextKinematicTranslation(to);
      else
        body.setTranslation(to, true);
      record.x = position.x;
      record.y = position.y;
    }
    if (rotation && !record.hasRotation) {
      // `RotationDef` appeared: take it as the baseline instead of snapping the body to its value.
      record.angle = rotation.angle;
    }
    else if (rotation && rotation.angle !== record.angle) {
      if (kinematic)
        body.setNextKinematicRotation(rotation.angle);
      else
        body.setRotation(rotation.angle, true);
      record.angle = rotation.angle;
    }
    record.hasRotation = rotation !== undefined;
    const velocity = stores.velocity?.get(id);
    if (velocity && !record.hasVelocity) {
      record.vx = velocity.vx;
      record.vy = velocity.vy;
      record.angular = velocity.angular;
    }
    else if (velocity && (velocity.vx !== record.vx || velocity.vy !== record.vy || velocity.angular !== record.angular)) {
      body.setLinvel({ x: velocity.vx, y: velocity.vy }, true);
      body.setAngvel(velocity.angular, true);
      record.vx = velocity.vx;
      record.vy = velocity.vy;
      record.angular = velocity.angular;
    }
    record.hasVelocity = velocity !== undefined;
  }

  private pushColliderEdits(id: EntityId, record: ColliderRecord, stores: Stores): void {
    if (record.body || !record.collider)
      return;
    const pose = this.poseOf(id, stores);
    if (pose.x === record.x && pose.y === record.y && pose.angle === record.angle)
      return;
    const placed = this.bodylessPose(record.def, pose);
    record.collider.setTranslation({ x: placed.x, y: placed.y });
    record.collider.setRotation(placed.angle);
    record.x = pose.x;
    record.y = pose.y;
    record.angle = pose.angle;
  }

  private reconcileBodies(stores: Stores): void {
    for (const [id, record] of this.bodies) {
      if (!stores.body?.has(id) || !stores.position.has(id))
        this.removeBody(id, record);
    }
    if (!stores.body)
      return;
    for (const [id, def] of stores.body.entries()) {
      if (!stores.position.has(id))
        continue;
      const record = this.bodies.get(id);
      if (!record) {
        this.createBody(id, def, stores);
        continue;
      }
      if (!structurallyEqual(def, record.def)) {
        // Rapier has no setter for `canSleep`, so that one change rebuilds the body.
        if ((def.canSleep ?? true) !== (record.def.canSleep ?? true)) {
          // The old Rapier body knows the real motion: a sleeping body's components still hold its last written, stale values.
          const velocity = stores.velocity?.get(id);
          const edited = velocity !== undefined && (velocity.vx !== record.vx || velocity.vy !== record.vy || velocity.angular !== record.angular);
          const linvel = record.body.linvel();
          const carried = edited
            ? { angle: record.body.rotation(), angular: velocity.angular, vx: velocity.vx, vy: velocity.vy }
            : { angle: record.body.rotation(), angular: record.body.angvel(), vx: linvel.x, vy: linvel.y };
          this.removeBody(id, record);
          this.createBody(id, def, stores, carried);
          continue;
        }
        this.applyBodyDef(record, def);
      }
      this.pushBodyEdits(id, record, stores);
    }
  }

  private reconcileColliders(stores: Stores): void {
    for (const [id, record] of this.colliders) {
      if (!stores.collider?.has(id) || !stores.position.has(id))
        this.removeCollider(id, record);
    }
    if (!stores.collider)
      return;
    for (const [id, def] of stores.collider.entries()) {
      if (!stores.position.has(id))
        continue;
      const body = this.bodies.get(id)?.body;
      const record = this.colliders.get(id);
      if (record && record.body === body && structurallyEqual(def, record.def)) {
        this.pushColliderEdits(id, record, stores);
        continue;
      }
      if (record)
        this.removeCollider(id, record);
      this.createCollider(id, def, body, stores);
    }
  }

  /** A joint exists while both its bodies do; until then it waits. */
  private reconcileJoints(stores: Stores): void {
    for (const [id, record] of this.joints) {
      if (!stores.joint?.has(id))
        this.removeJoint(id, record);
    }
    if (!stores.joint)
      return;
    for (const [id, def] of stores.joint.entries()) {
      const bodyA = this.bodies.get(def.a)?.body;
      const bodyB = this.bodies.get(def.b)?.body;
      const record = this.joints.get(id);
      if (!bodyA || !bodyB) {
        if (record)
          this.removeJoint(id, record);
        continue;
      }
      if (record && record.bodyA === bodyA && record.bodyB === bodyB && structurallyEqual(def, record.def)) {
        // A refused multibody joint gets another chance once the joint that blocked it is gone.
        if (!record.refusal || this.multibodyRefusal(bodyA, bodyB))
          continue;
        this.removeJoint(id, record);
        this.createJoint(id, def, bodyA, bodyB, true);
        continue;
      }
      if (record)
        this.removeJoint(id, record);
      this.createJoint(id, def, bodyA, bodyB);
    }
  }

  private removeBody(id: EntityId, record: BodyRecord): void {
    // Rapier removes a body's colliders and joints with it, so their records go too and are rebuilt if still wanted.
    for (const [colliderId, colliderRecord] of this.colliders) {
      if (colliderRecord.body === record.body)
        this.removeCollider(colliderId, colliderRecord, false);
    }
    for (const [jointId, jointRecord] of this.joints) {
      if (jointRecord.bodyA === record.body || jointRecord.bodyB === record.body)
        this.removeJoint(jointId, jointRecord, false);
    }
    this.rapierWorld.removeRigidBody(record.body);
    this.entityOfBodyHandle.delete(record.body.handle);
    this.bodies.delete(id);
  }

  private removeCollider(id: EntityId, record: ColliderRecord, free = true): void {
    if (record.collider) {
      if (free)
        this.rapierWorld.removeCollider(record.collider, true);
      this.entityOfColliderHandle.delete(record.collider.handle);
    }
    this.colliders.delete(id);
  }

  private removeJoint(id: EntityId, record: JointRecord, free = true): void {
    if (record.joint && free) {
      if (record.def.multibody)
        this.rapierWorld.removeMultibodyJoint(record.joint, true);
      else
        this.rapierWorld.removeImpulseJoint(record.joint, true);
    }
    this.joints.delete(id);
  }

  /**
   * Drop every Rapier object and the Rapier world itself; the next step
   * rebuilds them from the components. Call it after `clearAll()` or
   * `loadJSON()`, which replace entities without the module seeing it.
   */
  reset(): void {
    if (this.disposed)
      throw new Error('RapierPhysics: reset() after dispose().');
    this.dropAll();
    this.rapierWorld = this.createRapierWorld();
  }

  /**
   * Advance the simulation by `dtMs`: build and update bodies and colliders
   * from the components, push the edits game code made, step Rapier, and write
   * poses and velocities back.
   */
  step(ecs: EcsWorld, dtMs: number): void {
    if (this.disposed)
      throw new Error('RapierPhysics: step() after dispose().');
    if (!Number.isFinite(dtMs) || dtMs <= 0)
      throw new RangeError(`RapierPhysics: step() needs a positive dtMs, got ${dtMs}.`);
    if (this.ecs !== undefined && this.ecs !== ecs)
      this.reset();
    this.ecs = ecs;
    const stores = this.storesOf(ecs);
    this.reconcileBodies(stores);
    this.reconcileColliders(stores);
    this.reconcileJoints(stores);
    this.rapierWorld.timestep = dtMs / 1000;
    this.rapierWorld.step();
    this.writeBack(ecs, stores);
  }

  private storesOf(ecs: EcsWorld): Stores {
    const find = <T>(name: string): ComponentStoreLike<T> | undefined =>
      ecs.getStoreByName(name) as ComponentStoreLike<T> | undefined;
    const position = find<{ x: number; y: number }>(PositionDef.name);
    if (!position)
      throw new Error(`RapierPhysics: component "${PositionDef.name}" is not registered.`);
    return {
      body: find<RigidBody>(RigidBodyDef.name),
      collider: find<Collider>(ColliderDef.name),
      joint: find<Joint>(JointDef.name),
      position,
      rotation: find<{ angle: number }>(RotationDef.name),
      velocity: find<BodyVelocity>(BodyVelocityDef.name),
    };
  }

  /**
   * A system that runs {@link step} with the tick context's `dtMs` and `world`.
   * Run it under a fixed tick: Rapier is steadier with a constant timestep.
   */
  system(options: RapierPhysicsSystemOptions = {}): SchedulableSystem<RapierPhysicsTickCtx> {
    return {
      name: options.name ?? 'physics',
      phase: options.phase,
      runAfter: options.runAfter,
      runBefore: options.runBefore,
      run: ctx => this.step(ctx.world, ctx.dtMs),
    };
  }

  /** The Rapier world. A new object after {@link reset}, so read it again rather than keeping it. */
  get world(): InstanceType<R['World']> {
    return this.rapierWorld as InstanceType<R['World']>;
  }

  /** Copy the pose and velocity of every awake moving body into its entity's components. */
  private writeBack(ecs: EcsWorld, stores: Stores): void {
    // Collected first: a throw while writing (a missing spatial index) must not unwind through Rapier's wasm.
    const active: RapierRigidBody[] = [];
    this.rapierWorld.forEachActiveRigidBody(body => active.push(body));
    for (const body of active) {
      const id = this.entityOfBodyHandle.get(body.handle);
      const record = id === undefined ? undefined : this.bodies.get(id);
      if (id === undefined || !record || record.def.type === 'fixed')
        continue;
      const translation = body.translation();
      if (this.positionIndexed) {
        ecs.move(PositionDef, id, { x: translation.x, y: translation.y });
      }
      else {
        const position = stores.position.getMut(id)!;
        position.x = translation.x;
        position.y = translation.y;
      }
      // Read back from the store: it holds f32, and what it holds is what counts as "unedited".
      const written = stores.position.get(id)!;
      record.x = written.x;
      record.y = written.y;

      const rotation = stores.rotation?.getMut(id);
      if (rotation)
        rotation.angle = body.rotation();
      record.angle = rotation ? rotation.angle : body.rotation();

      const linvel = body.linvel();
      const angvel = body.angvel();
      const velocity = stores.velocity?.getMut(id);
      if (velocity) {
        velocity.vx = linvel.x;
        velocity.vy = linvel.y;
        velocity.angular = angvel;
      }
      record.vx = velocity ? velocity.vx : linvel.x;
      record.vy = velocity ? velocity.vy : linvel.y;
      record.angular = velocity ? velocity.angular : angvel;
    }
  }
}
