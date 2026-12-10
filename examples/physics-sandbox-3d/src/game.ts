import type { EntityId } from '@pierre/ecs';
import type { Vec3 } from '@pierre/ecs/modules/math';
import type { Collider3D, PhysicsEvent3D, RapierApi3D, RigidBody3D } from '@pierre/ecs/modules/physics-rapier-3d';

import { EcsWorld, EventBus } from '@pierre/ecs';
import { makeCamera3D, makeCameraRigSystem, makeOrbitRig } from '@pierre/ecs/modules/camera-3d';
import { degToRad } from '@pierre/ecs/modules/math';
import { RapierPhysics3D } from '@pierre/ecs/modules/physics-rapier-3d';

import {
  BallTag,
  BodyVelocity3DDef,
  Camera3DDef,
  CameraTag,
  Collider3DDef,
  CrateTag,
  FlashDef,
  Joint3DDef,
  LookDef,
  OrbitRigDef,
  Position3DDef,
  PropTag,
  RigidBody3DDef,
  RodDef,
  Rotation3DDef,
  TargetTag,
} from './components';

export const VIEW_W = 960;
export const VIEW_H = 600;

export const CRATE_SIZE = 1;
export const TOWER_HEIGHT = 6;
/** Contact force above which a crate counts a hit. A resting stack stays well under it; a fired ball does not. */
export const HIT_FORCE = 250;
export const BALL_RADIUS = 0.35;
export const BALL_SPEED = 24;
/** Fired balls kept in the scene; the oldest goes when a new one is fired. */
export const MAX_BALLS = 12;
/** Anything that falls below this has left the world and is removed. */
export const VOID_Y = -15;

export const CRATE_COLOR = 0xC98B4A;
export const FLASH_COLOR = 0xFFF6D6;

/** The zone that counts what lies inside it: its centre and full size. */
export const ZONE = { d: 3, h: 1.5, w: 3, x: 3, y: 0.75, z: 4 } as const;

const WRECKING_PIVOT: Vec3 = { x: -4, y: 7.6, z: 0 };
const WRECKING_LENGTH = 6.6;
const WRECKING_RADIUS = 0.9;
/** Where the gantry's beam sits; the pivot hangs from its underside. */
const BEAM: Vec3 = { x: -4.8, y: 7.8, z: 0 };

const IDENTITY = { w: 1, x: 0, y: 0, z: 0 } as const;

export const cameraRigSystem = makeCameraRigSystem<GameState>({ cameraTag: CameraTag, targetTag: TargetTag });

/** A click on the canvas, in canvas units, waiting for the next tick to fire a ball along it. */
export interface Shot { x: number; y: number }

/** A rod drawn between a point on each of two bodies: the joint does the holding, this entity the picture. */
export interface Rod {
  a: EntityId;
  anchorA: Vec3;
  anchorB: Vec3;
  b: EntityId;
  visual: EntityId;
}

export interface GameState {
  camera: EntityId | null;
  /** The hinged door, so a check can read how far it has swung. */
  door: EntityId | null;
  dtMs: number;
  events: EventBus<PhysicsEvent3D>;
  impacts: number;
  physics: RapierPhysics3D<RapierApi3D>;
  rods: Rod[];
  shot: Shot | null;
  /** Fired balls, oldest first. */
  shots: EntityId[];
  world: EcsWorld;
  /** The ball on the spherical joint. */
  wrecker: EntityId | null;
  zone: EntityId | null;
}

export function makeWorld(): EcsWorld {
  const w = new EcsWorld();
  w.registerComponent(Position3DDef);
  w.registerComponent(Rotation3DDef);
  w.registerComponent(RigidBody3DDef);
  w.registerComponent(Collider3DDef);
  w.registerComponent(BodyVelocity3DDef);
  w.registerComponent(Joint3DDef);
  w.registerComponent(Camera3DDef);
  w.registerComponent(OrbitRigDef);
  w.registerComponent(LookDef);
  w.registerComponent(FlashDef);
  w.registerComponent(RodDef);
  w.registerTag(CrateTag);
  w.registerTag(BallTag);
  w.registerTag(PropTag);
  w.registerTag(CameraTag);
  w.registerTag(TargetTag);
  return w;
}

interface BodySpec {
  body: RigidBody3D;
  collider: Collider3D;
  color: number;
  opacity?: number;
  x: number;
  y: number;
  z: number;
}

/** An entity with a body, a collider and a colour; its picture is the collider's shape. */
function addBody(state: GameState, spec: BodySpec): EntityId {
  const { world } = state;
  const id = world.createEntity();
  world.getStore(Position3DDef).set(id, { x: spec.x, y: spec.y, z: spec.z });
  world.getStore(Rotation3DDef).set(id, { ...IDENTITY });
  world.getStore(RigidBody3DDef).set(id, spec.body);
  world.getStore(Collider3DDef).set(id, spec.collider);
  world.getStore(LookDef).set(id, { color: spec.color, opacity: spec.opacity ?? 1 });
  return id;
}

function addFixedBox(state: GameState, at: Vec3, size: Vec3, color: number, friction = 0.8): EntityId {
  return addBody(state, {
    body: { type: 'fixed' },
    collider: { friction, shape: { d: size.z, h: size.y, kind: 'box', w: size.x } },
    color,
    ...at,
  });
}

/** Drop a crate at a point. */
export function addCrate(state: GameState, x: number, y: number, z: number): EntityId {
  const id = addBody(state, {
    body: { type: 'dynamic' },
    color: CRATE_COLOR,
    x,
    y,
    z,
    collider: {
      contactForceThreshold: HIT_FORCE,
      density: 1,
      friction: 0.6,
      restitution: 0.05,
      shape: { d: CRATE_SIZE, h: CRATE_SIZE, kind: 'box', w: CRATE_SIZE },
    },
  });
  state.world.getTag(CrateTag).add(id);
  state.world.getTag(PropTag).add(id);
  state.world.getStore(FlashDef).set(id, { seconds: 0 });
  return id;
}

/** Fire a ball from a point with a velocity; only `MAX_BALLS` of them stay in the scene. */
export function addBall(state: GameState, at: Vec3, velocity: Vec3 = { x: 0, y: 0, z: 0 }): EntityId {
  const balls = state.world.getTag(BallTag);
  state.shots = state.shots.filter(id => balls.has(id));
  while (state.shots.length >= MAX_BALLS)
    state.world.destroyEntity(state.shots.shift()!);
  const id = addBody(state, {
    body: { ccd: true, type: 'dynamic' },
    collider: { density: 12, friction: 0.5, restitution: 0.2, shape: { kind: 'sphere', radius: BALL_RADIUS } },
    color: 0x4FB0FF,
    ...at,
  });
  state.world.getStore(BodyVelocity3DDef).set(id, { angularX: 0, angularY: 0, angularZ: 0, vx: velocity.x, vy: velocity.y, vz: velocity.z });
  balls.add(id);
  state.world.getTag(PropTag).add(id);
  state.shots.push(id);
  return id;
}

/** A thin bar between a point on each of two bodies, laid out each tick by `rodSystem`. */
function addRod(state: GameState, a: EntityId, anchorA: Vec3, b: EntityId, anchorB: Vec3, color: number): void {
  const { world } = state;
  const visual = world.createEntity();
  world.getStore(Position3DDef).set(visual, { x: 0, y: 0, z: 0 });
  world.getStore(Rotation3DDef).set(visual, { ...IDENTITY });
  world.getStore(RodDef).set(visual, { length: 1 });
  world.getStore(LookDef).set(visual, { color, opacity: 1 });
  state.rods.push({ a, anchorA, anchorB, b, visual });
}

function buildTower(state: GameState): void {
  for (let i = 0; i < TOWER_HEIGHT; i++)
    addCrate(state, 0, CRATE_SIZE / 2 + 0.001 + i * (CRATE_SIZE + 0.001), 0);
}

/** A door on a vertical hinge: a revolute joint between a fixed post and the door, limited to a swing either side. */
function buildDoor(state: GameState): void {
  const post = addFixedBox(state, { x: 5, y: 1.5, z: 0 }, { x: 0.3, y: 3, z: 0.3 }, 0x9AA6BF);
  const door = addBody(state, {
    body: { angularDamping: 1.5, type: 'dynamic' },
    collider: { density: 2, friction: 0.5, shape: { d: 0.15, h: 2.4, kind: 'box', w: 2 } },
    color: 0x8D6B45,
    x: 6.15,
    y: 1.25,
    z: 0,
  });
  state.door = door;
  state.world.getStore(Joint3DDef).set(state.world.createEntity(), {
    a: post,
    anchorA: { x: 0.15, y: -0.25, z: 0 },
    anchorB: { x: -1, y: 0, z: 0 },
    axis: { x: 0, y: 1, z: 0 },
    b: door,
    kind: 'revolute',
    limits: [-1.6, 1.6],
  });
}

/** A ball hanging from a gantry by a spherical joint, free to swing in every direction. */
function buildWreckingBall(state: GameState): void {
  addFixedBox(state, { x: -6, y: 4, z: 0 }, { x: 0.4, y: 8, z: 0.4 }, 0x9AA6BF);
  const beam = addFixedBox(state, BEAM, { x: 2.4, y: 0.4, z: 0.4 }, 0x9AA6BF);
  const ball = addBody(state, {
    body: { angularDamping: 0.3, linearDamping: 0.05, type: 'dynamic' },
    collider: { density: 3, friction: 0.5, restitution: 0.1, shape: { kind: 'sphere', radius: WRECKING_RADIUS } },
    color: 0x7A8399,
    x: WRECKING_PIVOT.x,
    y: WRECKING_PIVOT.y - WRECKING_LENGTH,
    z: WRECKING_PIVOT.z,
  });
  state.wrecker = ball;
  const anchorA = { x: WRECKING_PIVOT.x - BEAM.x, y: WRECKING_PIVOT.y - BEAM.y, z: 0 };
  const anchorB = { x: 0, y: WRECKING_LENGTH, z: 0 };
  state.world.getStore(Joint3DDef).set(state.world.createEntity(), { a: beam, anchorA, anchorB, b: ball, kind: 'spherical' });
  // The joint's anchor on the ball is the pivot itself; the rod runs from there to the ball's centre.
  addRod(state, beam, anchorA, ball, { x: 0, y: 0, z: 0 }, 0xB9C2D6);
}

/** A fixed sensor that counts what lies inside it. */
function buildZone(state: GameState): void {
  const { d, h, w, x, y, z } = ZONE;
  const zone = addBody(state, {
    body: { type: 'fixed' },
    collider: { sensor: true, shape: { d, h, kind: 'box', w } },
    color: 0x8CDCA0,
    opacity: 0.25,
    x,
    y,
    z,
  });
  state.zone = zone;
}

export const HILL_SIZE = 9;

/** The hill's height at sample (`row`, `col`), 0 to 1: a smooth hump leaning towards +x, so a mirrored or transposed grid shows. */
export function hillSample(row: number, col: number): number {
  const dx = (col / (HILL_SIZE - 1)) * 2 - 1;
  const dz = (row / (HILL_SIZE - 1)) * 2 - 1;
  const dist = Math.min(1, Math.hypot(dx, dz));
  return ((1 + Math.cos(Math.PI * dist)) / 2) * (0.7 + 0.3 * ((dx + 1) / 2));
}

/** The hill's `rows` × `cols` heights, row by row. */
function hillHeights(): number[] {
  const heights: number[] = [];
  for (let r = 0; r < HILL_SIZE; r++) {
    for (let c = 0; c < HILL_SIZE; c++)
      heights.push(hillSample(r, c));
  }
  return heights;
}

export const HILL = { depth: 8, height: 1.5, width: 8, x: 9, z: -6 } as const;

/** A heightfield hump a ball rolls over; its triangle seams must not bump it. */
function buildHill(state: GameState): void {
  addBody(state, {
    body: { type: 'fixed' },
    color: 0x5F8F6F,
    x: HILL.x,
    y: 0,
    z: HILL.z,
    collider: {
      friction: 0.8,
      shape: { cols: HILL_SIZE, depth: HILL.depth, height: HILL.height, heights: hillHeights(), kind: 'heightfield', rows: HILL_SIZE, width: HILL.width },
    },
  });
}

/** The camera starts on the tower: it circles a point in the tower's middle. */
function buildCamera(state: GameState): void {
  const { world } = state;
  const target = world.createEntity();
  world.getStore(Position3DDef).set(target, { x: 0, y: (TOWER_HEIGHT * CRATE_SIZE) / 2, z: 0 });
  world.getTag(TargetTag).add(target);
  const camera = world.createEntity();
  world.getStore(Camera3DDef).set(camera, makeCamera3D({ far: 200, fovY: degToRad(50), near: 0.1, viewportH: VIEW_H, viewportW: VIEW_W }));
  world.getStore(OrbitRigDef).set(camera, makeOrbitRig({
    distance: 15,
    maxDistance: 40,
    maxPitch: -0.05,
    minDistance: 4,
    minPitch: -1.4,
    pitch: -0.3,
  }));
  world.getTag(CameraTag).add(camera);
  state.camera = camera;
}

/** A sandbox ready to step: its world built, its physics over the given (initialised) Rapier namespace. */
export function makeState(rapier: RapierApi3D, tickMs: number): GameState {
  const events = new EventBus<PhysicsEvent3D>();
  const state: GameState = {
    camera: null,
    door: null,
    dtMs: tickMs,
    events,
    impacts: 0,
    physics: new RapierPhysics3D(rapier, { events }),
    rods: [],
    shot: null,
    shots: [],
    world: makeWorld(),
    wrecker: null,
    zone: null,
  };
  buildScene(state);
  return state;
}

/** Fill an empty world with the sandbox's scene. */
export function buildScene(state: GameState): void {
  state.rods = [];
  state.shot = null;
  state.shots = [];
  state.impacts = 0;
  addFixedBox(state, { x: 0, y: -0.5, z: 0 }, { x: 60, y: 1, z: 60 }, 0x4A5873);
  buildTower(state);
  buildDoor(state);
  buildWreckingBall(state);
  buildZone(state);
  buildHill(state);
  buildCamera(state);
  // Pose the camera now, so a click before the first tick has a ray to follow.
  cameraRigSystem.run(state);
}

/** Throw the scene away and build it again; the physics world is told, since entities vanished behind its back. */
export function resetScene(state: GameState): void {
  state.world.clearAll();
  state.physics.reset();
  buildScene(state);
}
