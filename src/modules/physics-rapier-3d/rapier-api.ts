/* eslint-disable ts/method-signature-style -- method syntax is load-bearing: TypeScript compares method parameters loosely, which is what lets Rapier's richer classes (and either package's) satisfy these narrower types; property syntax compares them strictly and rejects them. */

/**
 * The slice of Rapier's 3D API that `RapierPhysics3D` calls, as structural types.
 *
 * The module never imports `@dimforge/*`: a type import from the engine's
 * source resolves from the engine's folder, so a game that links the engine
 * without installing Rapier there would fail to type-check, and the plain and
 * `-compat` packages declare classes that are not assignable to each other.
 * Everything is written with method syntax, which TypeScript compares loosely,
 * so either package's namespace fits `RapierApi3D` without a cast.
 */

/** A 3D vector, as Rapier takes and returns it. */
export interface RapierVector3D { x: number; y: number; z: number }

/** A unit quaternion, as Rapier takes and returns a rotation. */
export interface RapierRotation3D { w: number; x: number; y: number; z: number }

/** A Rapier shape; the module only passes it from a collider description to a query. */
export type RapierShape3D = object;

/** Rapier's `RigidBodyDesc`, limited to the builder calls the module makes. */
export interface RapierRigidBodyDesc3D {
  enabledRotations(x: boolean, y: boolean, z: boolean): RapierRigidBodyDesc3D;
  enabledTranslations(x: boolean, y: boolean, z: boolean): RapierRigidBodyDesc3D;
  lockRotations(): RapierRigidBodyDesc3D;
  setAngularDamping(damping: number): RapierRigidBodyDesc3D;
  setAngvel(velocity: RapierVector3D): RapierRigidBodyDesc3D;
  setCanSleep(canSleep: boolean): RapierRigidBodyDesc3D;
  setCcdEnabled(enabled: boolean): RapierRigidBodyDesc3D;
  setDominanceGroup(group: number): RapierRigidBodyDesc3D;
  setGravityScale(scale: number): RapierRigidBodyDesc3D;
  setLinearDamping(damping: number): RapierRigidBodyDesc3D;
  setLinvel(x: number, y: number, z: number): RapierRigidBodyDesc3D;
  setRotation(rotation: RapierRotation3D): RapierRigidBodyDesc3D;
  setTranslation(x: number, y: number, z: number): RapierRigidBodyDesc3D;
}

/** Rapier's `ColliderDesc`, limited to the builder calls the module makes. */
export interface RapierColliderDesc3D {
  /** The built shape, which a compound collider or a shape query reuses. */
  shape: RapierShape3D;
  setActiveCollisionTypes(types: number): RapierColliderDesc3D;
  setActiveEvents(events: number): RapierColliderDesc3D;
  setCollisionGroups(groups: number): RapierColliderDesc3D;
  setContactForceEventThreshold(threshold: number): RapierColliderDesc3D;
  setDensity(density: number): RapierColliderDesc3D;
  setFriction(friction: number): RapierColliderDesc3D;
  setMass(mass: number): RapierColliderDesc3D;
  setRestitution(restitution: number): RapierColliderDesc3D;
  setRotation(rotation: RapierRotation3D): RapierColliderDesc3D;
  setSensor(sensor: boolean): RapierColliderDesc3D;
  setSolverGroups(groups: number): RapierColliderDesc3D;
  setTranslation(x: number, y: number, z: number): RapierColliderDesc3D;
}

/** Rapier's `RigidBody`, limited to the calls the module makes. */
export interface RapierRigidBody3D {
  readonly handle: number;
  addForce(force: RapierVector3D, wakeUp: boolean): void;
  addTorque(torque: RapierVector3D, wakeUp: boolean): void;
  angvel(): RapierVector3D;
  applyImpulse(impulse: RapierVector3D, wakeUp: boolean): void;
  applyTorqueImpulse(torque: RapierVector3D, wakeUp: boolean): void;
  enableCcd(enabled: boolean): void;
  isSleeping(): boolean;
  linvel(): RapierVector3D;
  lockRotations(locked: boolean, wakeUp: boolean): void;
  resetForces(wakeUp: boolean): void;
  resetTorques(wakeUp: boolean): void;
  rotation(): RapierRotation3D;
  setAngularDamping(damping: number): void;
  setAngvel(velocity: RapierVector3D, wakeUp: boolean): void;
  setBodyType(type: number, wakeUp: boolean): void;
  setDominanceGroup(group: number): void;
  setEnabledRotations(x: boolean, y: boolean, z: boolean, wakeUp: boolean): void;
  setEnabledTranslations(x: boolean, y: boolean, z: boolean, wakeUp: boolean): void;
  setGravityScale(scale: number, wakeUp: boolean): void;
  setLinearDamping(damping: number): void;
  setLinvel(velocity: RapierVector3D, wakeUp: boolean): void;
  setNextKinematicRotation(rotation: RapierRotation3D): void;
  setNextKinematicTranslation(translation: RapierVector3D): void;
  setRotation(rotation: RapierRotation3D, wakeUp: boolean): void;
  setTranslation(translation: RapierVector3D, wakeUp: boolean): void;
  translation(): RapierVector3D;
}

/** Rapier's `Collider`, limited to the calls the module makes. */
export interface RapierCollider3D {
  readonly handle: number;
  rotation(): RapierRotation3D;
  setRotation(rotation: RapierRotation3D): void;
  setTranslation(translation: RapierVector3D): void;
  translation(): RapierVector3D;
}

/** Rapier's `JointData`: the description of a joint, built by its static factories. */
export interface RapierJointData3D {
  /** Set on a revolute or prismatic description, together with `limits`. */
  limits: number[];
  limitsEnabled: boolean;
}

/**
 * Rapier's impulse and multibody joints, limited to the calls the module makes.
 * The limit and motor members exist only on revolute and prismatic joints.
 */
export interface RapierJoint3D {
  readonly handle: number;
  configureMotor?(targetPosition: number, targetVelocity: number, stiffness: number, damping: number): void;
  configureMotorVelocity?(targetVelocity: number, factor: number): void;
  setContactsEnabled(enabled: boolean): void;
  setLimits?(min: number, max: number): void;
}

/** Rapier's contact-force event, as read while draining the event queue. */
export interface RapierContactForceEvent3D {
  collider1(): number;
  collider2(): number;
  maxForceDirection(): RapierVector3D;
  maxForceMagnitude(): number;
  totalForce(): RapierVector3D;
  totalForceMagnitude(): number;
}

/** Rapier's `EventQueue`, limited to the calls the module makes. */
export interface RapierEventQueue3D {
  drainCollisionEvents(visit: (collider1: number, collider2: number, started: boolean) => void): void;
  drainContactForceEvents(visit: (event: RapierContactForceEvent3D) => void): void;
  free(): void;
}

/** Rapier's `Ray`. */
export interface RapierRay3D {
  dir: RapierVector3D;
  origin: RapierVector3D;
}

/** What Rapier's ray cast returns: the collider hit, the time of impact and the surface normal. */
export interface RapierRayIntersection3D {
  collider: RapierCollider3D;
  normal: RapierVector3D;
  timeOfImpact: number;
}

/** What Rapier's shape cast returns: the collider hit and the time of impact. */
export interface RapierShapeCastHit3D {
  collider: RapierCollider3D;
  time_of_impact: number;
}

/** Rapier's contact manifold, as read while looking at a contact pair. */
export interface RapierContactManifold3D {
  numContacts(): number;
}

/** Rapier's `World`, limited to the calls the module makes. */
export interface RapierWorld3D {
  /** Game units per metre. */
  lengthUnit: number;
  /** Seconds simulated by one `step`. */
  timestep: number;
  castRayAndGetNormal(ray: RapierRay3D, maxToi: number, solid: boolean, filterFlags?: number, filterGroups?: number, excludeCollider?: RapierCollider3D, excludeRigidBody?: RapierRigidBody3D, predicate?: (collider: RapierCollider3D) => boolean): RapierRayIntersection3D | null;
  castShape(shapePos: RapierVector3D, shapeRot: RapierRotation3D, shapeVel: RapierVector3D, shape: RapierShape3D, targetDistance: number, maxToi: number, stopAtPenetration: boolean, filterFlags?: number, filterGroups?: number, excludeCollider?: RapierCollider3D, excludeRigidBody?: RapierRigidBody3D, predicate?: (collider: RapierCollider3D) => boolean): RapierShapeCastHit3D | null;
  contactPair(collider1: RapierCollider3D, collider2: RapierCollider3D, visit: (manifold: RapierContactManifold3D, flipped: boolean) => void): void;
  contactPairsWith(collider: RapierCollider3D, visit: (other: RapierCollider3D) => void): void;
  createCollider(desc: RapierColliderDesc3D, parent?: RapierRigidBody3D): RapierCollider3D;
  createImpulseJoint(params: RapierJointData3D, parent1: RapierRigidBody3D, parent2: RapierRigidBody3D, wakeUp: boolean): RapierJoint3D;
  createMultibodyJoint(params: RapierJointData3D, parent1: RapierRigidBody3D, parent2: RapierRigidBody3D, wakeUp: boolean): RapierJoint3D;
  createRigidBody(desc: RapierRigidBodyDesc3D): RapierRigidBody3D;
  forEachActiveRigidBody(visit: (body: RapierRigidBody3D) => void): void;
  free(): void;
  getCollider(handle: number): RapierCollider3D;
  getRigidBody(handle: number): RapierRigidBody3D;
  intersectionPair(collider1: RapierCollider3D, collider2: RapierCollider3D): boolean;
  intersectionPairsWith(collider: RapierCollider3D, visit: (other: RapierCollider3D) => void): void;
  intersectionsWithPoint(point: RapierVector3D, visit: (collider: RapierCollider3D) => boolean, filterFlags?: number, filterGroups?: number, excludeCollider?: RapierCollider3D, excludeRigidBody?: RapierRigidBody3D, predicate?: (collider: RapierCollider3D) => boolean): void;
  intersectionsWithShape(shapePos: RapierVector3D, shapeRot: RapierRotation3D, shape: RapierShape3D, visit: (collider: RapierCollider3D) => boolean, filterFlags?: number, filterGroups?: number, excludeCollider?: RapierCollider3D, excludeRigidBody?: RapierRigidBody3D, predicate?: (collider: RapierCollider3D) => boolean): void;
  removeCollider(collider: RapierCollider3D, wakeUp: boolean): void;
  removeImpulseJoint(joint: RapierJoint3D, wakeUp: boolean): void;
  removeMultibodyJoint(joint: RapierJoint3D, wakeUp: boolean): void;
  removeRigidBody(body: RapierRigidBody3D): void;
  step(eventQueue?: RapierEventQueue3D): void;
}

/**
 * The Rapier 3D namespace as the module uses it: what `import RAPIER from
 * '@dimforge/rapier3d-compat'` gives once `await RAPIER.init()` has resolved.
 * `RapierPhysics3D` is generic over it, so `world` and `body(id)` keep the
 * caller's own Rapier types.
 */
export interface RapierApi3D {
  /** The flags of `ColliderDesc.setActiveCollisionTypes`. */
  ActiveCollisionTypes: { ALL: number };
  /** The flags of `ColliderDesc.setActiveEvents`. */
  ActiveEvents: { COLLISION_EVENTS: number; CONTACT_FORCE_EVENTS: number };
  EventQueue: new (autoDrain: boolean) => RapierEventQueue3D;
  /** The flags of a heightfield's creation: `FIX_INTERNAL_EDGES` smooths the seams between its triangles. */
  HeightFieldFlags: { FIX_INTERNAL_EDGES: number };
  /** The flags of a query's `filterFlags`. */
  QueryFilterFlags: { EXCLUDE_SENSORS: number };
  Ray: new (origin: RapierVector3D, dir: RapierVector3D) => RapierRay3D;
  /** The flags of a triangle mesh's creation: `FIX_INTERNAL_EDGES` smooths the seams between its triangles. */
  TriMeshFlags: { FIX_INTERNAL_EDGES: number };
  World: new (gravity: RapierVector3D) => RapierWorld3D;
  ColliderDesc: {
    ball(radius: number): RapierColliderDesc3D;
    capsule(halfHeight: number, radius: number): RapierColliderDesc3D;
    compound(shapes: RapierShape3D[], positions: RapierVector3D[], rotations: RapierRotation3D[]): RapierColliderDesc3D;
    cone(halfHeight: number, radius: number): RapierColliderDesc3D;
    convexHull(points: Float32Array): RapierColliderDesc3D | null;
    cuboid(halfWidth: number, halfHeight: number, halfDepth: number): RapierColliderDesc3D;
    cylinder(halfHeight: number, radius: number): RapierColliderDesc3D;
    heightfield(rows: number, cols: number, heights: Float32Array, scale: RapierVector3D, flags?: number): RapierColliderDesc3D;
    polyline(vertices: Float32Array): RapierColliderDesc3D;
    roundCone(halfHeight: number, radius: number, borderRadius: number): RapierColliderDesc3D;
    roundConvexHull(points: Float32Array, borderRadius: number): RapierColliderDesc3D | null;
    roundCuboid(halfWidth: number, halfHeight: number, halfDepth: number, borderRadius: number): RapierColliderDesc3D;
    roundCylinder(halfHeight: number, radius: number, borderRadius: number): RapierColliderDesc3D;
    roundTriangle(a: RapierVector3D, b: RapierVector3D, c: RapierVector3D, borderRadius: number): RapierColliderDesc3D;
    segment(a: RapierVector3D, b: RapierVector3D): RapierColliderDesc3D;
    triangle(a: RapierVector3D, b: RapierVector3D, c: RapierVector3D): RapierColliderDesc3D;
    trimesh(vertices: Float32Array, indices: Uint32Array, flags?: number): RapierColliderDesc3D;
  };
  JointData: {
    fixed(anchor1: RapierVector3D, frame1: RapierRotation3D, anchor2: RapierVector3D, frame2: RapierRotation3D): RapierJointData3D;
    prismatic(anchor1: RapierVector3D, anchor2: RapierVector3D, axis: RapierVector3D): RapierJointData3D;
    revolute(anchor1: RapierVector3D, anchor2: RapierVector3D, axis: RapierVector3D): RapierJointData3D;
    revoluteWithAxes(anchor1: RapierVector3D, anchor2: RapierVector3D, axis1: RapierVector3D, axis2: RapierVector3D): RapierJointData3D;
    rope(length: number, anchor1: RapierVector3D, anchor2: RapierVector3D): RapierJointData3D;
    spherical(anchor1: RapierVector3D, anchor2: RapierVector3D): RapierJointData3D;
    spring(restLength: number, stiffness: number, damping: number, anchor1: RapierVector3D, anchor2: RapierVector3D): RapierJointData3D;
  };
  RigidBodyDesc: {
    dynamic(): RapierRigidBodyDesc3D;
    fixed(): RapierRigidBodyDesc3D;
    kinematicPositionBased(): RapierRigidBodyDesc3D;
    kinematicVelocityBased(): RapierRigidBodyDesc3D;
  };
  RigidBodyType: {
    Dynamic: number;
    Fixed: number;
    KinematicPositionBased: number;
    KinematicVelocityBased: number;
  };
}
