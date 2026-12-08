/* eslint-disable ts/method-signature-style -- method syntax is load-bearing: TypeScript compares method parameters loosely, which is what lets Rapier's richer classes (and either package's) satisfy these narrower types; property syntax compares them strictly and rejects them. */

/**
 * The slice of Rapier's 2D API that `RapierPhysics` calls, as structural types.
 *
 * The module never imports `@dimforge/*`: a type import from the engine's
 * source resolves from the engine's folder, so a game that links the engine
 * without installing Rapier there would fail to type-check, and the plain and
 * `-compat` packages declare classes that are not assignable to each other.
 * Everything is written with method syntax, which TypeScript compares loosely,
 * so either package's namespace fits `RapierApi2D` without a cast.
 */

/** A 2D vector, as Rapier takes and returns it. */
export interface RapierVector { x: number; y: number }

/** A Rapier shape; the module only passes it from a collider description to a query. */
export type RapierShape = object;

/** Rapier's `RigidBodyDesc`, limited to the builder calls the module makes. */
export interface RapierRigidBodyDesc {
  enabledTranslations(x: boolean, y: boolean): RapierRigidBodyDesc;
  lockRotations(): RapierRigidBodyDesc;
  setAngularDamping(damping: number): RapierRigidBodyDesc;
  setAngvel(velocity: number): RapierRigidBodyDesc;
  setCanSleep(canSleep: boolean): RapierRigidBodyDesc;
  setCcdEnabled(enabled: boolean): RapierRigidBodyDesc;
  setDominanceGroup(group: number): RapierRigidBodyDesc;
  setGravityScale(scale: number): RapierRigidBodyDesc;
  setLinearDamping(damping: number): RapierRigidBodyDesc;
  setLinvel(x: number, y: number): RapierRigidBodyDesc;
  setRotation(angle: number): RapierRigidBodyDesc;
  setTranslation(x: number, y: number): RapierRigidBodyDesc;
}

/** Rapier's `ColliderDesc`, limited to the builder calls the module makes. */
export interface RapierColliderDesc {
  /** The built shape, which a compound collider or a shape query reuses. */
  shape: RapierShape;
  setActiveCollisionTypes(types: number): RapierColliderDesc;
  setActiveEvents(events: number): RapierColliderDesc;
  setCollisionGroups(groups: number): RapierColliderDesc;
  setContactForceEventThreshold(threshold: number): RapierColliderDesc;
  setDensity(density: number): RapierColliderDesc;
  setFriction(friction: number): RapierColliderDesc;
  setMass(mass: number): RapierColliderDesc;
  setRestitution(restitution: number): RapierColliderDesc;
  setRotation(angle: number): RapierColliderDesc;
  setSensor(sensor: boolean): RapierColliderDesc;
  setSolverGroups(groups: number): RapierColliderDesc;
  setTranslation(x: number, y: number): RapierColliderDesc;
}

/** Rapier's `RigidBody`, limited to the calls the module makes. */
export interface RapierRigidBody {
  readonly handle: number;
  addForce(force: RapierVector, wakeUp: boolean): void;
  addTorque(torque: number, wakeUp: boolean): void;
  angvel(): number;
  applyImpulse(impulse: RapierVector, wakeUp: boolean): void;
  applyTorqueImpulse(torque: number, wakeUp: boolean): void;
  enableCcd(enabled: boolean): void;
  isSleeping(): boolean;
  linvel(): RapierVector;
  lockRotations(locked: boolean, wakeUp: boolean): void;
  resetForces(wakeUp: boolean): void;
  resetTorques(wakeUp: boolean): void;
  rotation(): number;
  setAngularDamping(damping: number): void;
  setAngvel(velocity: number, wakeUp: boolean): void;
  setBodyType(type: number, wakeUp: boolean): void;
  setDominanceGroup(group: number): void;
  setEnabledTranslations(x: boolean, y: boolean, wakeUp: boolean): void;
  setGravityScale(scale: number, wakeUp: boolean): void;
  setLinearDamping(damping: number): void;
  setLinvel(velocity: RapierVector, wakeUp: boolean): void;
  setNextKinematicRotation(angle: number): void;
  setNextKinematicTranslation(translation: RapierVector): void;
  setRotation(angle: number, wakeUp: boolean): void;
  setTranslation(translation: RapierVector, wakeUp: boolean): void;
  translation(): RapierVector;
}

/** Rapier's `Collider`, limited to the calls the module makes. */
export interface RapierCollider {
  readonly handle: number;
  rotation(): number;
  setRotation(angle: number): void;
  setTranslation(translation: RapierVector): void;
  translation(): RapierVector;
}

/** Rapier's `JointData`: the description of a joint, built by its static factories. */
export interface RapierJointData {
  /** Set on a prismatic description, together with `limits`. */
  limits: number[];
  limitsEnabled: boolean;
}

/**
 * Rapier's impulse and multibody joints, limited to the calls the module makes.
 * The limit and motor members exist only on revolute and prismatic joints.
 */
export interface RapierJoint {
  readonly handle: number;
  configureMotor?(targetPosition: number, targetVelocity: number, stiffness: number, damping: number): void;
  configureMotorVelocity?(targetVelocity: number, factor: number): void;
  setContactsEnabled(enabled: boolean): void;
  setLimits?(min: number, max: number): void;
}

/** Rapier's contact-force event, as read while draining the event queue. */
export interface RapierContactForceEvent {
  collider1(): number;
  collider2(): number;
  maxForceDirection(): RapierVector;
  maxForceMagnitude(): number;
  totalForce(): RapierVector;
  totalForceMagnitude(): number;
}

/** Rapier's `EventQueue`, limited to the calls the module makes. */
export interface RapierEventQueue {
  drainCollisionEvents(visit: (collider1: number, collider2: number, started: boolean) => void): void;
  drainContactForceEvents(visit: (event: RapierContactForceEvent) => void): void;
  free(): void;
}

/** Rapier's `Ray`. */
export interface RapierRay {
  dir: RapierVector;
  origin: RapierVector;
}

/** What Rapier's ray cast returns: the collider hit, the time of impact and the surface normal. */
export interface RapierRayIntersection {
  collider: RapierCollider;
  normal: RapierVector;
  timeOfImpact: number;
}

/** What Rapier's shape cast returns: the collider hit and the time of impact. */
export interface RapierShapeCastHit {
  collider: RapierCollider;
  time_of_impact: number;
}

/** Rapier's contact manifold, as read while looking at a contact pair. */
export interface RapierContactManifold {
  numContacts(): number;
}

/** Rapier's `World`, limited to the calls the module makes. */
export interface RapierWorld {
  /** Game units per metre. */
  lengthUnit: number;
  /** Seconds simulated by one `step`. */
  timestep: number;
  castRayAndGetNormal(ray: RapierRay, maxToi: number, solid: boolean, filterFlags?: number, filterGroups?: number, excludeCollider?: RapierCollider, excludeRigidBody?: RapierRigidBody, predicate?: (collider: RapierCollider) => boolean): RapierRayIntersection | null;
  castShape(shapePos: RapierVector, shapeRot: number, shapeVel: RapierVector, shape: RapierShape, targetDistance: number, maxToi: number, stopAtPenetration: boolean, filterFlags?: number, filterGroups?: number, excludeCollider?: RapierCollider, excludeRigidBody?: RapierRigidBody, predicate?: (collider: RapierCollider) => boolean): RapierShapeCastHit | null;
  contactPair(collider1: RapierCollider, collider2: RapierCollider, visit: (manifold: RapierContactManifold, flipped: boolean) => void): void;
  contactPairsWith(collider: RapierCollider, visit: (other: RapierCollider) => void): void;
  createCollider(desc: RapierColliderDesc, parent?: RapierRigidBody): RapierCollider;
  createImpulseJoint(params: RapierJointData, parent1: RapierRigidBody, parent2: RapierRigidBody, wakeUp: boolean): RapierJoint;
  createMultibodyJoint(params: RapierJointData, parent1: RapierRigidBody, parent2: RapierRigidBody, wakeUp: boolean): RapierJoint;
  createRigidBody(desc: RapierRigidBodyDesc): RapierRigidBody;
  forEachActiveRigidBody(visit: (body: RapierRigidBody) => void): void;
  free(): void;
  getCollider(handle: number): RapierCollider;
  getRigidBody(handle: number): RapierRigidBody;
  intersectionPair(collider1: RapierCollider, collider2: RapierCollider): boolean;
  intersectionPairsWith(collider: RapierCollider, visit: (other: RapierCollider) => void): void;
  intersectionsWithPoint(point: RapierVector, visit: (collider: RapierCollider) => boolean, filterFlags?: number, filterGroups?: number, excludeCollider?: RapierCollider, excludeRigidBody?: RapierRigidBody, predicate?: (collider: RapierCollider) => boolean): void;
  intersectionsWithShape(shapePos: RapierVector, shapeRot: number, shape: RapierShape, visit: (collider: RapierCollider) => boolean, filterFlags?: number, filterGroups?: number, excludeCollider?: RapierCollider, excludeRigidBody?: RapierRigidBody, predicate?: (collider: RapierCollider) => boolean): void;
  removeCollider(collider: RapierCollider, wakeUp: boolean): void;
  removeImpulseJoint(joint: RapierJoint, wakeUp: boolean): void;
  removeMultibodyJoint(joint: RapierJoint, wakeUp: boolean): void;
  removeRigidBody(body: RapierRigidBody): void;
  step(eventQueue?: RapierEventQueue): void;
}

/**
 * The Rapier 2D namespace as the module uses it: what `import RAPIER from
 * '@dimforge/rapier2d-compat'` gives once `await RAPIER.init()` has resolved.
 * `RapierPhysics` is generic over it, so `world` and `body(id)` keep the
 * caller's own Rapier types.
 */
export interface RapierApi2D {
  /** The flags of `ColliderDesc.setActiveCollisionTypes`. */
  ActiveCollisionTypes: { ALL: number };
  /** The flags of `ColliderDesc.setActiveEvents`. */
  ActiveEvents: { COLLISION_EVENTS: number; CONTACT_FORCE_EVENTS: number };
  EventQueue: new (autoDrain: boolean) => RapierEventQueue;
  /** The flags of a query's `filterFlags`. */
  QueryFilterFlags: { EXCLUDE_SENSORS: number };
  Ray: new (origin: RapierVector, dir: RapierVector) => RapierRay;
  World: new (gravity: RapierVector) => RapierWorld;
  ColliderDesc: {
    ball(radius: number): RapierColliderDesc;
    capsule(halfHeight: number, radius: number): RapierColliderDesc;
    compound(shapes: RapierShape[], positions: RapierVector[], rotations: number[]): RapierColliderDesc;
    convexHull(points: Float32Array): RapierColliderDesc | null;
    cuboid(halfWidth: number, halfHeight: number): RapierColliderDesc;
    heightfield(heights: Float32Array, scale: RapierVector): RapierColliderDesc;
    polyline(vertices: Float32Array): RapierColliderDesc;
    roundConvexHull(points: Float32Array, borderRadius: number): RapierColliderDesc | null;
    roundCuboid(halfWidth: number, halfHeight: number, borderRadius: number): RapierColliderDesc;
    roundTriangle(a: RapierVector, b: RapierVector, c: RapierVector, borderRadius: number): RapierColliderDesc;
    segment(a: RapierVector, b: RapierVector): RapierColliderDesc;
    triangle(a: RapierVector, b: RapierVector, c: RapierVector): RapierColliderDesc;
  };
  JointData: {
    fixed(anchor1: RapierVector, frame1: number, anchor2: RapierVector, frame2: number): RapierJointData;
    prismatic(anchor1: RapierVector, anchor2: RapierVector, axis: RapierVector): RapierJointData;
    revolute(anchor1: RapierVector, anchor2: RapierVector): RapierJointData;
    rope(length: number, anchor1: RapierVector, anchor2: RapierVector): RapierJointData;
    spring(restLength: number, stiffness: number, damping: number, anchor1: RapierVector, anchor2: RapierVector): RapierJointData;
  };
  RigidBodyDesc: {
    dynamic(): RapierRigidBodyDesc;
    fixed(): RapierRigidBodyDesc;
    kinematicPositionBased(): RapierRigidBodyDesc;
    kinematicVelocityBased(): RapierRigidBodyDesc;
  };
  RigidBodyType: {
    Dynamic: number;
    Fixed: number;
    KinematicPositionBased: number;
    KinematicVelocityBased: number;
  };
}
