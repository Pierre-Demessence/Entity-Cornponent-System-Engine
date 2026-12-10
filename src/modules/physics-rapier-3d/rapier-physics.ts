import type { ComponentStoreLike, EcsWorld, EntityId, SchedulableSystem } from '#index';
import type { Quat, Vec3 } from '../math';
import type { BodyVelocity3D } from './body-velocity';
import type { Collider3D, ColliderShape3D } from './collider';
import type { PhysicsEvent3D, PhysicsEventSink3D } from './events';
import type { ExternalLoad3D } from './external-force';
import type { Joint3D } from './joint';
import type { PhysicsQueryOptions3D, PhysicsRayHit3D, PhysicsShapeHit3D, PhysicsShapePose3D } from './queries';
import type {
  RapierApi3D,
  RapierCollider3D,
  RapierColliderDesc3D,
  RapierEventQueue3D,
  RapierJoint3D,
  RapierRigidBody3D,
  RapierRigidBodyDesc3D,
  RapierWorld3D,
} from './rapier-api';
import type { RigidBody3D } from './rigid-body';

import { formatEntityId } from '#index';

import { QUAT_IDENTITY, quatMul, quatNormalize, quatRotate } from '../math';
import { Position3DDef, Rotation3DDef } from '../transform-3d';
import { BodyVelocity3DDef } from './body-velocity';
import { Collider3DDef } from './collider';
import { ExternalForce3DDef, ExternalImpulse3DDef } from './external-force';
import { Joint3DDef } from './joint';
import { buildJointData, configureJoint } from './joints';
import { RigidBody3DDef } from './rigid-body';
import { applyMaterial, buildShapeDesc, packGroups, toRapierRotation } from './shapes';
import { snapshot, structurallyEqual } from './snapshot';

/** What {@link RapierPhysics3D.system} reads from the tick context. */
export interface RapierPhysics3DTickCtx {
  /** Milliseconds this step simulates. Run the system under a fixed tick. */
  dtMs: number;
  world: EcsWorld;
}

/** Options for {@link RapierPhysics3D.system}. */
export interface RapierPhysics3DSystemOptions {
  /** System name. Default `'physics'`. */
  name?: string;
  /** Scheduler phase, when the scheduler uses phases. */
  phase?: string;
  runAfter?: readonly string[];
  runBefore?: readonly string[];
}

/** Options for {@link RapierPhysics3D}. */
export interface RapierPhysics3DOptions {
  /**
   * Where collision and contact-force events go, for colliders with
   * `collisionEvents` or a `contactForceThreshold`. Fixed at construction;
   * with none, no event is built. Events are emitted at the end of the step.
   */
  events?: PhysicsEventSink3D;
  /** Gravity in units per second squared. Default: `9.81 × lengthUnit` downward (−y). */
  gravity?: Vec3;
  /** Game units per metre, which Rapier's tolerances and default gravity follow. Default 1. */
  lengthUnit?: number;
  /**
   * Write positions through `world.move(Position3DDef, …)`, so a spatial index
   * enabled on `Position3DDef` (`world.enableSpatial`) stays correct. Default false.
   */
  positionIndexed?: boolean;
}

/** Everything the module tracks for one entity's body. */
interface BodyRecord {
  body: RapierRigidBody3D;
  /** The `RigidBody3DDef` value the body was last built or updated from. */
  def: RigidBody3D;
  /** Whether `ExternalForce3DDef` was applied to the body, so it is reset when the component goes. */
  hasForce: boolean;
  /** Whether the entity had `Rotation3DDef` / `BodyVelocity3DDef` at the last step; a component that appears later is a baseline, not an edit. */
  hasRotation: boolean;
  hasVelocity: boolean;
  /** The pose and velocity the components held when the module last read or wrote them: a difference is an edit. */
  position: Vec3;
  rotation: Quat;
  velocity: BodyVelocity3D;
}

/** Everything the module tracks for one entity's collider. */
interface ColliderRecord {
  /** The body the collider is attached to, or `undefined` for a `fixed` or `waiting` collider. */
  body: RapierRigidBody3D | undefined;
  /** Absent when waiting, or when Rapier refused the shape; nothing is retried until the def or the body changes. */
  collider: RapierCollider3D | undefined;
  def: Collider3D;
  /**
   * `own`: on the entity's own body. `parent`: on `def.parent`'s body, with the entity's pose an output.
   * `fixed`: body-less, at the entity's pose. `waiting`: wants a parent body that does not exist yet.
   */
  mode: 'fixed' | 'own' | 'parent' | 'waiting';
  /**
   * The entity pose last seen: for a `fixed` collider the pose it was placed at,
   * for a `parent` collider the pose last written to it.
   */
  position: Vec3;
  /** The collider's world pose when it was last written to the entity; a `parent` collider only. */
  rawPosition: Vec3;
  rawRotation: Quat;
  rotation: Quat;
}

/** Where a collider belongs this step: see {@link ColliderRecord.mode}. */
interface Attachment {
  body: RapierRigidBody3D | undefined;
  mode: ColliderRecord['mode'];
}

/** Everything the module tracks for one joint entity. */
interface JointRecord {
  bodyA: RapierRigidBody3D;
  bodyB: RapierRigidBody3D;
  def: Joint3D;
  /** Absent when the joint was refused; a refused multibody joint is retried each step, anything else when the def or a body changes. */
  joint: RapierJoint3D | undefined;
  /** Why a multibody joint was skipped, until the joint that blocked it goes away. */
  refusal: string | undefined;
}

/** The component stores a step reads, resolved once per step. */
interface Stores {
  body: ComponentStoreLike<RigidBody3D> | undefined;
  collider: ComponentStoreLike<Collider3D> | undefined;
  force: ComponentStoreLike<ExternalLoad3D> | undefined;
  impulse: ComponentStoreLike<ExternalLoad3D> | undefined;
  joint: ComponentStoreLike<Joint3D> | undefined;
  position: ComponentStoreLike<Vec3>;
  rotation: ComponentStoreLike<Quat> | undefined;
  velocity: ComponentStoreLike<BodyVelocity3D> | undefined;
}

const DEFAULT_GRAVITY = 9.81;

const ZERO_VELOCITY: Readonly<BodyVelocity3D> = Object.freeze({ angularX: 0, angularY: 0, angularZ: 0, vx: 0, vy: 0, vz: 0 });

function warn(message: string): void {
  console.warn(`[physics-rapier-3d] ${message}`);
}

function sameQuat(a: Quat, b: Quat): boolean {
  return a.w === b.w && a.x === b.x && a.y === b.y && a.z === b.z;
}

function samePosition(a: Vec3, b: Vec3): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function sameVelocity(a: BodyVelocity3D, b: BodyVelocity3D): boolean {
  return a.vx === b.vx && a.vy === b.vy && a.vz === b.vz
    && a.angularX === b.angularX && a.angularY === b.angularY && a.angularZ === b.angularZ;
}

/** Which rotation axes a body may turn about: `lockRotation` locks all three, the per-axis flags one each. */
function rotationsEnabled(def: RigidBody3D): [boolean, boolean, boolean] {
  const all = def.lockRotation ?? false;
  return [!(all || (def.lockRotationX ?? false)), !(all || (def.lockRotationY ?? false)), !(all || (def.lockRotationZ ?? false))];
}

/**
 * Runs Rapier's 3D physics over the entities of an {@link EcsWorld}: bodies,
 * colliders and joints are described by components, and the step writes poses and
 * velocities back into `Position3DDef`, `Rotation3DDef` and `BodyVelocity3DDef`.
 *
 * Generic over the Rapier namespace it was given, so {@link world},
 * {@link body} and {@link collider} keep that build's own types and expose
 * Rapier's full API as an escape hatch.
 */
export class RapierPhysics3D<R extends RapierApi3D> {
  private readonly bodies = new Map<EntityId, BodyRecord>();
  private readonly colliders = new Map<EntityId, ColliderRecord>();
  private disposed = false;
  private ecs: EcsWorld | undefined;
  private readonly entityOfBodyHandle = new Map<number, EntityId>();
  private readonly entityOfColliderHandle = new Map<number, EntityId>();
  private eventQueue: RapierEventQueue3D | undefined;
  private readonly events: PhysicsEventSink3D | undefined;
  /** Entities whose body carries an `ExternalForce3DDef` load, to reset it when the component goes. */
  private readonly forced = new Set<EntityId>();
  private readonly gravity: Vec3;
  private readonly joints = new Map<EntityId, JointRecord>();
  private readonly lengthUnit: number;
  private readonly positionIndexed: boolean;
  /** The Rapier namespace this instance was given. */
  readonly rapier: R;
  private rapierWorld: RapierWorld3D;
  /** Entities already warned that their `parent` is ignored, so a rebuild stays quiet. */
  private readonly warnedParent = new Set<EntityId>();

  /**
   * @param rapier The initialised Rapier 3D namespace (`await RAPIER.init()` first).
   */
  constructor(rapier: R, options: RapierPhysics3DOptions = {}) {
    this.rapier = rapier;
    this.lengthUnit = options.lengthUnit ?? 1;
    this.gravity = options.gravity ?? { x: 0, y: -DEFAULT_GRAVITY * this.lengthUnit, z: 0 };
    this.positionIndexed = options.positionIndexed ?? false;
    this.events = options.events;
    this.rapierWorld = this.createRapierWorld();
    this.eventQueue = this.createEventQueue();
  }

  private applyBodyDef(record: BodyRecord, def: RigidBody3D): void {
    const { body } = record;
    if (def.type !== record.def.type)
      body.setBodyType(this.bodyType(def.type), true);
    body.setGravityScale(def.gravityScale ?? 1, true);
    body.setLinearDamping(def.linearDamping ?? 0);
    body.setAngularDamping(def.angularDamping ?? 0);
    body.enableCcd(def.ccd ?? false);
    body.setDominanceGroup(def.dominance ?? 0);
    body.setEnabledRotations(...rotationsEnabled(def), true);
    body.setEnabledTranslations(!(def.lockX ?? false), !(def.lockY ?? false), !(def.lockZ ?? false), true);
    record.def = snapshot(def);
  }

  /** Ask Rapier for the events the collider's def wants, when there is a sink to send them to. */
  private applyEvents(desc: RapierColliderDesc3D, def: Collider3D): void {
    if (!this.events)
      return;
    const { ActiveEvents } = this.rapier;
    const flags = (def.collisionEvents ? ActiveEvents.COLLISION_EVENTS : 0)
      | (def.contactForceThreshold !== undefined ? ActiveEvents.CONTACT_FORCE_EVENTS : 0);
    if (flags !== 0)
      desc.setActiveEvents(flags);
    if (def.contactForceThreshold !== undefined)
      desc.setContactForceEventThreshold(def.contactForceThreshold);
  }

  /** Push `ExternalForce3DDef` into the bodies for this step, and apply and remove each `ExternalImpulse3DDef`. */
  private applyLoads(stores: Stores): void {
    for (const id of this.forced) {
      if (!stores.force?.has(id))
        this.clearForce(id);
    }
    if (stores.force) {
      for (const [id, load] of stores.force.entries()) {
        const record = this.bodies.get(id);
        if (!record)
          continue;
        const { torqueX, torqueY, torqueZ, x, y, z } = load;
        // Rapier keeps added forces until reset, so each step starts from zero and adds the current load.
        record.body.resetForces(false);
        record.body.resetTorques(false);
        if (x !== 0 || y !== 0 || z !== 0)
          record.body.addForce({ x, y, z }, true);
        if (torqueX !== 0 || torqueY !== 0 || torqueZ !== 0)
          record.body.addTorque({ x: torqueX, y: torqueY, z: torqueZ }, true);
        record.hasForce = true;
        this.forced.add(id);
      }
    }
    if (!stores.impulse)
      return;
    const spent: EntityId[] = [];
    for (const [id, load] of stores.impulse.entries()) {
      const record = this.bodies.get(id);
      if (!record)
        continue;
      const { torqueX, torqueY, torqueZ, x, y, z } = load;
      if (x !== 0 || y !== 0 || z !== 0)
        record.body.applyImpulse({ x, y, z }, true);
      if (torqueX !== 0 || torqueY !== 0 || torqueZ !== 0)
        record.body.applyTorqueImpulse({ x: torqueX, y: torqueY, z: torqueZ }, true);
      spent.push(id);
    }
    for (const id of spent)
      stores.impulse.delete(id);
  }

  private assertLive(): void {
    if (this.disposed)
      throw new Error('RapierPhysics3D: a query after dispose().');
  }

  /** Where a collider belongs: its own body, else its parent's, else nowhere (fixed, or waiting for the parent). */
  private attachmentOf(id: EntityId, def: Collider3D): Attachment {
    const own = this.bodies.get(id)?.body;
    if (own)
      return { body: own, mode: 'own' };
    if (def.parent === undefined)
      return { body: undefined, mode: 'fixed' };
    const parent = this.bodies.get(def.parent)?.body;
    return parent ? { body: parent, mode: 'parent' } : { body: undefined, mode: 'waiting' };
  }

  /** The Rapier body of an entity, typed as the caller's Rapier build; `undefined` before the first step or when it has none. */
  body(id: EntityId): ReturnType<InstanceType<R['World']>['getRigidBody']> | undefined {
    return this.bodies.get(id)?.body as ReturnType<InstanceType<R['World']>['getRigidBody']> | undefined;
  }

  private bodyDesc(def: RigidBody3D, position: Vec3, rotation: Quat, velocity: BodyVelocity3D): RapierRigidBodyDesc3D {
    const { RigidBodyDesc } = this.rapier;
    const created = def.type === 'dynamic'
      ? RigidBodyDesc.dynamic()
      : def.type === 'fixed'
        ? RigidBodyDesc.fixed()
        : def.type === 'kinematic-position' ? RigidBodyDesc.kinematicPositionBased() : RigidBodyDesc.kinematicVelocityBased();
    return created
      .setTranslation(position.x, position.y, position.z)
      .setRotation(toRapierRotation(rotation))
      .setLinvel(velocity.vx, velocity.vy, velocity.vz)
      .setAngvel({ x: velocity.angularX, y: velocity.angularY, z: velocity.angularZ })
      .setGravityScale(def.gravityScale ?? 1)
      .setLinearDamping(def.linearDamping ?? 0)
      .setAngularDamping(def.angularDamping ?? 0)
      .setCcdEnabled(def.ccd ?? false)
      .setCanSleep(def.canSleep ?? true)
      .setDominanceGroup(def.dominance ?? 0)
      .enabledRotations(...rotationsEnabled(def))
      .enabledTranslations(!(def.lockX ?? false), !(def.lockY ?? false), !(def.lockZ ?? false));
  }

  /** A fixed collider has no body; its pose is the entity's, shifted and turned by the collider's offset. */
  private bodylessPose(def: Collider3D, position: Vec3, rotation: Quat): { position: Vec3; rotation: Quat } {
    const offset = def.offset;
    const unit = quatNormalize(rotation);
    if (!offset)
      return { position, rotation: unit };
    const shifted = quatRotate(unit, offset);
    return {
      position: { x: position.x + shifted.x, y: position.y + shifted.y, z: position.z + shifted.z },
      rotation: offset.rotation ? quatMul(unit, quatNormalize(offset.rotation)) : unit,
    };
  }

  private bodyType(type: RigidBody3D['type']): number {
    const types = this.rapier.RigidBodyType;
    switch (type) {
      case 'dynamic': return types.Dynamic;
      case 'fixed': return types.Fixed;
      case 'kinematic-position': return types.KinematicPositionBased;
      case 'kinematic-velocity': return types.KinematicVelocityBased;
    }
  }

  /**
   * Cast a ray and return the nearest collider it hits, or `null` for a miss.
   * Queries see the world as of the last step, and report only the colliders
   * this module owns. A ray that starts inside a collider hits it at distance 0.
   * @param origin Where the ray starts.
   * @param direction Any non-zero vector; it is normalised.
   * @param maxDistance How far to look, in game units; `Infinity` is allowed.
   */
  castRay(origin: Vec3, direction: Vec3, maxDistance: number, options?: PhysicsQueryOptions3D): PhysicsRayHit3D | null {
    const dir = this.unitDirection(direction);
    this.checkDistance(maxDistance);
    this.requireFinite('the ray origin', origin.x, origin.y, origin.z);
    const filter = this.queryFilter(options);
    const hit = this.rapierWorld.castRayAndGetNormal(
      new this.rapier.Ray({ x: origin.x, y: origin.y, z: origin.z }, dir),
      maxDistance,
      true,
      filter.flags,
      filter.groups,
      filter.collider,
      filter.body,
      filter.predicate,
    );
    const entity = hit ? this.entityOfColliderHandle.get(hit.collider.handle) : undefined;
    if (!hit || entity === undefined)
      return null;
    const distance = hit.timeOfImpact;
    return {
      distance,
      entity,
      normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z },
      point: { x: origin.x + dir.x * distance, y: origin.y + dir.y * distance, z: origin.z + dir.z * distance },
    };
  }

  /**
   * Slide a shape along `direction` and return the first collider it touches,
   * or `null` when it travels `maxDistance` freely. A shape that starts in
   * contact hits at distance 0.
   */
  castShape(shape: ColliderShape3D, from: PhysicsShapePose3D, direction: Vec3, maxDistance: number, options?: PhysicsQueryOptions3D): PhysicsShapeHit3D | null {
    const dir = this.unitDirection(direction);
    this.checkDistance(maxDistance);
    this.requirePose(from);
    const desc = this.queryShape(shape);
    const filter = this.queryFilter(options);
    const hit = this.shapeQuery(shape, () => this.rapierWorld.castShape(
      { x: from.x, y: from.y, z: from.z },
      toRapierRotation(from.rotation),
      dir,
      desc.shape,
      0,
      maxDistance,
      true,
      filter.flags,
      filter.groups,
      filter.collider,
      filter.body,
      filter.predicate,
    ));
    const entity = hit ? this.entityOfColliderHandle.get(hit.collider.handle) : undefined;
    return hit && entity !== undefined ? { distance: hit.time_of_impact, entity } : null;
  }

  private checkDistance(maxDistance: number): void {
    if (!(maxDistance >= 0))
      throw new RangeError(`RapierPhysics3D: a query distance must be 0 or more, got ${maxDistance}.`);
  }

  private clearForce(id: EntityId): void {
    this.forced.delete(id);
    const record = this.bodies.get(id);
    if (!record?.hasForce)
      return;
    record.body.resetForces(false);
    record.body.resetTorques(false);
    record.hasForce = false;
  }

  /** The Rapier collider of an entity, typed as the caller's Rapier build; `undefined` when it has none. */
  collider(id: EntityId): ReturnType<InstanceType<R['World']>['getCollider']> | undefined {
    return this.colliders.get(id)?.collider as ReturnType<InstanceType<R['World']>['getCollider']> | undefined;
  }

  /** The entities whose colliders touch the collider of `id` right now, as of the last step. Sensors are not included: see {@link intersectingWith}. */
  contactsWith(id: EntityId): EntityId[] {
    this.assertLive();
    const collider = this.colliders.get(id)?.collider;
    if (!collider)
      return [];
    // Collected before they are looked at: Rapier must not be re-entered from inside its own callback.
    const candidates: RapierCollider3D[] = [];
    this.rapierWorld.contactPairsWith(collider, other => candidates.push(other));
    const touching: EntityId[] = [];
    for (const other of candidates) {
      let touches = false;
      this.rapierWorld.contactPair(collider, other, (manifold) => {
        touches ||= manifold.numContacts() > 0;
      });
      const entity = this.entityOfColliderHandle.get(other.handle);
      if (touches && entity !== undefined)
        touching.push(entity);
    }
    return touching;
  }

  /**
   * `carried` is the orientation and motion of the body this one replaces: the
   * new body starts from them, while the record keeps mirroring the components
   * so values the old body had stopped writing are not taken for edits.
   */
  private createBody(id: EntityId, def: RigidBody3D, stores: Stores, carried?: { rotation: Quat; velocity: BodyVelocity3D }): void {
    const rotation = stores.rotation?.get(id);
    const velocity = stores.velocity?.get(id);
    const position = stores.position.get(id)!;
    const turn = rotation ?? carried?.rotation ?? QUAT_IDENTITY;
    const motion = carried?.velocity ?? velocity ?? ZERO_VELOCITY;
    const body = this.rapierWorld.createRigidBody(this.bodyDesc(def, position, turn, motion));
    this.bodies.set(id, {
      body,
      def: snapshot(def),
      hasForce: false,
      hasRotation: rotation !== undefined,
      hasVelocity: velocity !== undefined,
      position: { x: position.x, y: position.y, z: position.z },
      rotation: { w: turn.w, x: turn.x, y: turn.y, z: turn.z },
      velocity: { ...(velocity ?? motion) },
    });
    this.entityOfBodyHandle.set(body.handle, id);
  }

  private createCollider(id: EntityId, def: Collider3D, attachment: Attachment, stores: Stores): void {
    const { body, mode } = attachment;
    const { position, rotation } = this.poseOf(id, stores);
    const record: ColliderRecord = {
      body,
      collider: undefined,
      def: snapshot(def),
      mode,
      position,
      rawPosition: { x: Number.NaN, y: Number.NaN, z: Number.NaN },
      rawRotation: { w: Number.NaN, x: Number.NaN, y: Number.NaN, z: Number.NaN },
      rotation,
    };
    this.colliders.set(id, record);
    if (mode === 'waiting')
      return;
    if (mode === 'own' && def.parent !== undefined && !this.warnedParent.has(id)) {
      this.warnedParent.add(id);
      warn(`entity ${formatEntityId(id)}: it has a body of its own, so its collider ignores \`parent\`.`);
    }
    try {
      const desc = buildShapeDesc(this.rapier, def.shape);
      if (desc === null) {
        warn(`entity ${formatEntityId(id)}: Rapier refused the ${def.shape.kind} shape; the collider is skipped.`);
        return;
      }
      applyMaterial(desc, def);
      // Rapier's default only senses pairs that include a dynamic body; a sensor should see any body.
      if (def.sensor)
        desc.setActiveCollisionTypes(this.rapier.ActiveCollisionTypes.ALL);
      this.applyEvents(desc, def);
      if (body) {
        if (def.offset)
          desc.setTranslation(def.offset.x, def.offset.y, def.offset.z).setRotation(toRapierRotation(def.offset.rotation));
      }
      else {
        const placed = this.bodylessPose(def, position, rotation);
        desc.setTranslation(placed.position.x, placed.position.y, placed.position.z).setRotation(placed.rotation);
      }
      record.collider = this.rapierWorld.createCollider(desc, body);
      this.entityOfColliderHandle.set(record.collider.handle, id);
    }
    catch (error) {
      warn(`entity ${formatEntityId(id)}: Rapier failed to build the ${def.shape.kind} shape; the collider is skipped. ${String(error)}`);
    }
  }

  private createEventQueue(): RapierEventQueue3D | undefined {
    return this.events ? new this.rapier.EventQueue(true) : undefined;
  }

  /** `warned` is set when the joint was already refused for this reason, so a retry stays quiet. */
  private createJoint(id: EntityId, def: Joint3D, bodyA: RapierRigidBody3D, bodyB: RapierRigidBody3D, warned = false): void {
    const record: JointRecord = { bodyA, bodyB, def: snapshot(def), joint: undefined, refusal: undefined };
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

  private createRapierWorld(): RapierWorld3D {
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

  /** Turn what Rapier queued during the step into events, dropping those of colliders that are gone. */
  private drainEvents(): PhysicsEvent3D[] {
    const queue = this.eventQueue;
    const events: PhysicsEvent3D[] = [];
    if (!queue)
      return events;
    queue.drainCollisionEvents((handle1, handle2, started) => {
      const a = this.entityOfColliderHandle.get(handle1);
      const b = this.entityOfColliderHandle.get(handle2);
      if (a === undefined || b === undefined)
        return;
      const sensor = (this.colliders.get(a)?.def.sensor ?? false) || (this.colliders.get(b)?.def.sensor ?? false);
      events.push({ a, b, sensor, type: started ? 'CollisionStarted' : 'CollisionEnded' });
    });
    queue.drainContactForceEvents((event) => {
      const a = this.entityOfColliderHandle.get(event.collider1());
      const b = this.entityOfColliderHandle.get(event.collider2());
      if (a === undefined || b === undefined)
        return;
      const total = event.totalForce();
      const direction = event.maxForceDirection();
      events.push({
        a,
        b,
        maxForceDirection: { x: direction.x, y: direction.y, z: direction.z },
        maxForceMagnitude: event.maxForceMagnitude(),
        totalForce: { x: total.x, y: total.y, z: total.z },
        totalForceMagnitude: event.totalForceMagnitude(),
        type: 'ContactForce',
      });
    });
    return events;
  }

  private dropAll(): void {
    this.bodies.clear();
    this.colliders.clear();
    this.joints.clear();
    this.entityOfBodyHandle.clear();
    this.entityOfColliderHandle.clear();
    this.forced.clear();
    this.warnedParent.clear();
    this.eventQueue?.free();
    this.eventQueue = undefined;
    this.rapierWorld.free();
    this.ecs = undefined;
  }

  /** Send every event even if the sink throws on one; the first error is rethrown afterwards. */
  private emitAll(events: PhysicsEvent3D[]): void {
    let failure: { error: unknown } | undefined;
    for (const event of events) {
      try {
        this.events?.emit(event);
      }
      catch (error) {
        failure ??= { error };
      }
    }
    if (failure)
      throw failure.error;
  }

  private entitiesOf(colliders: RapierCollider3D[]): EntityId[] {
    const entities: EntityId[] = [];
    for (const collider of colliders) {
      const entity = this.entityOfColliderHandle.get(collider.handle);
      if (entity !== undefined)
        entities.push(entity);
    }
    return entities;
  }

  /** The entity a Rapier collider handle belongs to, or `undefined` when it is not one of ours. */
  entityOfCollider(handle: number): EntityId | undefined {
    return this.entityOfColliderHandle.get(handle);
  }

  /** The entities whose colliders overlap the collider of `id`, where either is a sensor, as of the last step. */
  intersectingWith(id: EntityId): EntityId[] {
    this.assertLive();
    const collider = this.colliders.get(id)?.collider;
    if (!collider)
      return [];
    const candidates: RapierCollider3D[] = [];
    this.rapierWorld.intersectionPairsWith(collider, other => candidates.push(other));
    return this.entitiesOf(candidates.filter(other => this.rapierWorld.intersectionPair(collider, other)));
  }

  /** The entities of the colliders that contain `point`, as of the last step. */
  intersectionsWithPoint(point: Vec3, options?: PhysicsQueryOptions3D): EntityId[] {
    this.requireFinite('the query point', point.x, point.y, point.z);
    const filter = this.queryFilter(options);
    const found: RapierCollider3D[] = [];
    this.rapierWorld.intersectionsWithPoint(
      { x: point.x, y: point.y, z: point.z },
      (collider) => {
        found.push(collider);
        return true;
      },
      filter.flags,
      filter.groups,
      filter.collider,
      filter.body,
      filter.predicate,
    );
    return this.entitiesOf(found);
  }

  /** The entities of the colliders that overlap `shape` placed at `at`, as of the last step. */
  intersectionsWithShape(shape: ColliderShape3D, at: PhysicsShapePose3D, options?: PhysicsQueryOptions3D): EntityId[] {
    this.requirePose(at);
    const desc = this.queryShape(shape);
    const filter = this.queryFilter(options);
    const found: RapierCollider3D[] = [];
    this.shapeQuery(shape, () => this.rapierWorld.intersectionsWithShape(
      { x: at.x, y: at.y, z: at.z },
      toRapierRotation(at.rotation),
      desc.shape,
      (collider) => {
        found.push(collider);
        return true;
      },
      filter.flags,
      filter.groups,
      filter.collider,
      filter.body,
      filter.predicate,
    ));
    return this.entitiesOf(found);
  }

  /**
   * The Rapier joint of a joint entity, typed as the caller's Rapier build:
   * an impulse joint, or a multibody joint when the `Joint3DDef` has `multibody`.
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
  private multibodyRefusal(bodyA: RapierRigidBody3D, bodyB: RapierRigidBody3D): string | undefined {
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

  private poseOf(id: EntityId, stores: Stores): { position: Vec3; rotation: Quat } {
    const position = stores.position.get(id)!;
    const rotation = stores.rotation?.get(id) ?? QUAT_IDENTITY;
    return {
      position: { x: position.x, y: position.y, z: position.z },
      rotation: { w: rotation.w, x: rotation.x, y: rotation.y, z: rotation.z },
    };
  }

  /** Push the edits game code made to poses and velocities since the last step, into the bodies. */
  private pushBodyEdits(id: EntityId, record: BodyRecord, stores: Stores): void {
    const { body } = record;
    const position = stores.position.get(id)!;
    const rotation = stores.rotation?.get(id);
    const kinematic = record.def.type === 'kinematic-position';
    if (!samePosition(position, record.position)) {
      const to = { x: position.x, y: position.y, z: position.z };
      if (kinematic)
        body.setNextKinematicTranslation(to);
      else
        body.setTranslation(to, true);
      record.position = to;
    }
    if (rotation && !record.hasRotation) {
      // `Rotation3DDef` appeared: take it as the baseline instead of snapping the body to its value.
      record.rotation = { w: rotation.w, x: rotation.x, y: rotation.y, z: rotation.z };
    }
    else if (rotation && !sameQuat(rotation, record.rotation)) {
      const to = toRapierRotation(rotation);
      if (kinematic)
        body.setNextKinematicRotation(to);
      else
        body.setRotation(to, true);
      record.rotation = { w: rotation.w, x: rotation.x, y: rotation.y, z: rotation.z };
    }
    record.hasRotation = rotation !== undefined;
    const velocity = stores.velocity?.get(id);
    if (velocity && !record.hasVelocity) {
      record.velocity = { ...velocity };
    }
    else if (velocity && !sameVelocity(velocity, record.velocity)) {
      body.setLinvel({ x: velocity.vx, y: velocity.vy, z: velocity.vz }, true);
      body.setAngvel({ x: velocity.angularX, y: velocity.angularY, z: velocity.angularZ }, true);
      record.velocity = { ...velocity };
    }
    record.hasVelocity = velocity !== undefined;
  }

  private pushColliderEdits(id: EntityId, record: ColliderRecord, stores: Stores): void {
    if (record.body || !record.collider)
      return;
    const { position, rotation } = this.poseOf(id, stores);
    if (samePosition(position, record.position) && sameQuat(rotation, record.rotation))
      return;
    const placed = this.bodylessPose(record.def, position, rotation);
    record.collider.setTranslation(placed.position);
    record.collider.setRotation(placed.rotation);
    record.position = position;
    record.rotation = rotation;
  }

  /** A query's `exclude`, `groups` and `sensors` as Rapier's filter arguments. */
  private queryFilter(options: PhysicsQueryOptions3D | undefined): {
    body: RapierRigidBody3D | undefined;
    collider: RapierCollider3D | undefined;
    flags: number | undefined;
    groups: number | undefined;
    predicate: (collider: RapierCollider3D) => boolean;
  } {
    this.assertLive();
    const exclude = options?.exclude;
    return {
      body: exclude === undefined ? undefined : this.bodies.get(exclude)?.body,
      collider: exclude === undefined ? undefined : this.colliders.get(exclude)?.collider,
      flags: options?.sensors ? undefined : this.rapier.QueryFilterFlags.EXCLUDE_SENSORS,
      groups: options?.groups ? packGroups(options.groups) : undefined,
      // A collider added through `world` is not an entity: skip it rather than let it hide what lies behind.
      predicate: collider => this.entityOfColliderHandle.has(collider.handle),
    };
  }

  private queryShape(shape: ColliderShape3D): RapierColliderDesc3D {
    // The same checks a `Collider3DDef` gets: an empty compound or a negative size never reaches Rapier.
    const valid = Collider3DDef.deserialize({ shape }, 'query').shape;
    return this.shapeQuery(valid, () => {
      const desc = buildShapeDesc(this.rapier, valid);
      if (desc === null)
        throw new Error('Rapier returned no shape.');
      return desc;
    });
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
          const edited = velocity !== undefined && !sameVelocity(velocity, record.velocity) ? velocity : undefined;
          const linvel = record.body.linvel();
          const angvel = record.body.angvel();
          const q = record.body.rotation();
          const carried = {
            rotation: { w: q.w, x: q.x, y: q.y, z: q.z },
            velocity: edited
              ? { ...edited }
              : { angularX: angvel.x, angularY: angvel.y, angularZ: angvel.z, vx: linvel.x, vy: linvel.y, vz: linvel.z },
          };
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
      if (!stores.collider?.has(id) || !stores.position.has(id)) {
        this.warnedParent.delete(id);
        this.removeCollider(id, record);
      }
    }
    if (!stores.collider)
      return;
    for (const [id, def] of stores.collider.entries()) {
      if (!stores.position.has(id))
        continue;
      const attachment = this.attachmentOf(id, def);
      const record = this.colliders.get(id);
      if (record && record.body === attachment.body && record.mode === attachment.mode && structurallyEqual(def, record.def)) {
        this.pushColliderEdits(id, record, stores);
        continue;
      }
      if (record)
        this.removeCollider(id, record);
      this.createCollider(id, def, attachment, stores);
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
    this.forced.delete(id);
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

  /** Reject a query argument that is not a finite number, which Rapier would take into its solver. */
  private requireFinite(label: string, ...values: number[]): void {
    for (const value of values) {
      if (!Number.isFinite(value))
        throw new RangeError(`RapierPhysics3D: ${label} must be finite, got ${value}.`);
    }
  }

  private requirePose(pose: PhysicsShapePose3D): void {
    const q = pose.rotation;
    this.requireFinite('the shape position and rotation', pose.x, pose.y, pose.z, ...(q ? [q.w, q.x, q.y, q.z] : []));
  }

  /**
   * Drop every Rapier object and the Rapier world itself; the next step
   * rebuilds them from the components. Call it after `clearAll()` or
   * `loadJSON()`, which replace entities without the module seeing it.
   */
  reset(): void {
    if (this.disposed)
      throw new Error('RapierPhysics3D: reset() after dispose().');
    this.dropAll();
    this.rapierWorld = this.createRapierWorld();
    this.eventQueue = this.createEventQueue();
  }

  /** Run a call that uses a query shape, and turn Rapier refusing the shape into a `RangeError`. */
  private shapeQuery<T>(shape: ColliderShape3D, run: () => T): T {
    try {
      return run();
    }
    catch (error) {
      throw new RangeError(`RapierPhysics3D: Rapier refused the ${shape.kind} shape of a query.`, { cause: error });
    }
  }

  /**
   * Advance the simulation by `dtMs`: build and update bodies and colliders
   * from the components, push the edits game code made, step Rapier, and write
   * poses and velocities back.
   */
  step(ecs: EcsWorld, dtMs: number): void {
    if (this.disposed)
      throw new Error('RapierPhysics3D: step() after dispose().');
    if (!Number.isFinite(dtMs) || dtMs <= 0)
      throw new RangeError(`RapierPhysics3D: step() needs a positive dtMs, got ${dtMs}.`);
    if (this.ecs !== undefined && this.ecs !== ecs)
      this.reset();
    this.ecs = ecs;
    const stores = this.storesOf(ecs);
    this.reconcileBodies(stores);
    this.reconcileColliders(stores);
    this.reconcileJoints(stores);
    this.applyLoads(stores);
    this.rapierWorld.timestep = dtMs / 1000;
    this.rapierWorld.step(this.eventQueue);
    const events = this.drainEvents();
    this.writeBack(ecs, stores);
    this.writeColliderPoses(ecs, stores);
    this.emitAll(events);
  }

  private storesOf(ecs: EcsWorld): Stores {
    const find = <T>(name: string): ComponentStoreLike<T> | undefined =>
      ecs.getStoreByName(name) as ComponentStoreLike<T> | undefined;
    const position = find<Vec3>(Position3DDef.name);
    if (!position)
      throw new Error(`RapierPhysics3D: component "${Position3DDef.name}" is not registered.`);
    return {
      body: find<RigidBody3D>(RigidBody3DDef.name),
      collider: find<Collider3D>(Collider3DDef.name),
      force: find<ExternalLoad3D>(ExternalForce3DDef.name),
      impulse: find<ExternalLoad3D>(ExternalImpulse3DDef.name),
      joint: find<Joint3D>(Joint3DDef.name),
      position,
      rotation: find<Quat>(Rotation3DDef.name),
      velocity: find<BodyVelocity3D>(BodyVelocity3DDef.name),
    };
  }

  /**
   * A system that runs {@link step} with the tick context's `dtMs` and `world`.
   * Run it under a fixed tick: Rapier is steadier with a constant timestep.
   */
  system(options: RapierPhysics3DSystemOptions = {}): SchedulableSystem<RapierPhysics3DTickCtx> {
    return {
      name: options.name ?? 'physics',
      phase: options.phase,
      runAfter: options.runAfter,
      runBefore: options.runBefore,
      run: ctx => this.step(ctx.world, ctx.dtMs),
    };
  }

  private unitDirection(direction: Vec3): Vec3 {
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (!(length > 0) || !Number.isFinite(length))
      throw new RangeError('RapierPhysics3D: a query direction must be a non-zero, finite vector.');
    return { x: direction.x / length, y: direction.y / length, z: direction.z / length };
  }

  /** The Rapier world. A new object after {@link reset}, so read it again rather than keeping it. */
  get world(): InstanceType<R['World']> {
    return this.rapierWorld as InstanceType<R['World']>;
  }

  /** Copy the pose and velocity of every awake moving body into its entity's components. */
  private writeBack(ecs: EcsWorld, stores: Stores): void {
    // Collected first: a throw while writing (a missing spatial index) must not unwind through Rapier's wasm.
    const active: RapierRigidBody3D[] = [];
    this.rapierWorld.forEachActiveRigidBody(body => active.push(body));
    for (const body of active) {
      const id = this.entityOfBodyHandle.get(body.handle);
      const record = id === undefined ? undefined : this.bodies.get(id);
      if (id === undefined || !record || record.def.type === 'fixed')
        continue;
      const translation = body.translation();
      if (this.positionIndexed) {
        ecs.move(Position3DDef, id, { x: translation.x, y: translation.y, z: translation.z });
      }
      else {
        const position = stores.position.getMut(id)!;
        position.x = translation.x;
        position.y = translation.y;
        position.z = translation.z;
      }
      // Read back from the store: what it holds is what counts as "unedited".
      const written = stores.position.get(id)!;
      record.position = { x: written.x, y: written.y, z: written.z };

      // Rapier's own unit quaternion goes out as it is; it is never read back as an edit.
      const q = body.rotation();
      const rotation = stores.rotation?.getMut(id);
      if (rotation) {
        rotation.w = q.w;
        rotation.x = q.x;
        rotation.y = q.y;
        rotation.z = q.z;
      }
      record.rotation = rotation ? { w: rotation.w, x: rotation.x, y: rotation.y, z: rotation.z } : { w: q.w, x: q.x, y: q.y, z: q.z };

      const linvel = body.linvel();
      const angvel = body.angvel();
      const velocity = stores.velocity?.getMut(id);
      if (velocity) {
        velocity.vx = linvel.x;
        velocity.vy = linvel.y;
        velocity.vz = linvel.z;
        velocity.angularX = angvel.x;
        velocity.angularY = angvel.y;
        velocity.angularZ = angvel.z;
      }
      record.velocity = velocity
        ? { ...velocity }
        : { angularX: angvel.x, angularY: angvel.y, angularZ: angvel.z, vx: linvel.x, vy: linvel.y, vz: linvel.z };
    }
  }

  /**
   * A collider that rides another entity's body has no body of its own, so its
   * entity's pose is an output: it follows the collider, and an edit is undone.
   */
  private writeColliderPoses(ecs: EcsWorld, stores: Stores): void {
    for (const [id, record] of this.colliders) {
      if (record.mode !== 'parent' || !record.collider)
        continue;
      const t = record.collider.translation();
      const q = record.collider.rotation();
      const stored = stores.position.get(id)!;
      const rotation = stores.rotation?.get(id);
      const moved = !samePosition(t, record.rawPosition) || !sameQuat(q, record.rawRotation);
      const edited = !samePosition(stored, record.position) || (rotation !== undefined && !sameQuat(rotation, record.rotation));
      if (!moved && !edited)
        continue;
      if (this.positionIndexed) {
        ecs.move(Position3DDef, id, { x: t.x, y: t.y, z: t.z });
      }
      else {
        const position = stores.position.getMut(id)!;
        position.x = t.x;
        position.y = t.y;
        position.z = t.z;
      }
      const written = stores.position.get(id)!;
      record.position = { x: written.x, y: written.y, z: written.z };
      const turning = stores.rotation?.getMut(id);
      if (turning) {
        turning.w = q.w;
        turning.x = q.x;
        turning.y = q.y;
        turning.z = q.z;
      }
      record.rotation = turning ? { w: turning.w, x: turning.x, y: turning.y, z: turning.z } : { w: q.w, x: q.x, y: q.y, z: q.z };
      record.rawPosition = { x: t.x, y: t.y, z: t.z };
      record.rawRotation = { w: q.w, x: q.x, y: q.y, z: q.z };
    }
  }
}
