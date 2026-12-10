import type * as Rapier from '@dimforge/rapier2d-compat';
import type { EntityId } from '@pierre/ecs';
import type { Collider, PhysicsEvent, RigidBody } from '@pierre/ecs/modules/physics-rapier';

import { EcsWorld, EventBus } from '@pierre/ecs';
import { RapierPhysics } from '@pierre/ecs/modules/physics-rapier';

import {
  ColliderDef,
  CrateTag,
  JointDef,
  MovableTag,
  PositionDef,
  RenderableDef,
  RigidBodyDef,
  RotationDef,
} from './components';
import { FlashDef } from './flash';

/** The Rapier build the sandbox runs on, so `physics.world` keeps its own types (the debug draw reads `debugRender`). */
type RapierNamespace = typeof Rapier;

export const VIEW_W = 800;
export const VIEW_H = 500;
/** Game units (pixels) per metre, so Rapier's tolerances suit a 32 px crate. */
export const LENGTH_UNIT = 40;

export const CRATE_SIZE = 32;
export const FLOOR_TOP = 480;
export const CRATE_FILL = '#c98b4a';
export const CRATE_STROKE = '#6e4519';
export const FLASH_FILL = '#fff6d6';
/** Contact force above which a crate counts a hit. Resting weight stays well under it; a fall does not. */
export const HIT_FORCE = 120_000;
/** Density that gives a crate a mass near 10, which keeps the force numbers readable. */
export const CRATE_DENSITY = 0.01;

/** Pointer position in canvas pixels, with the button's edges since the last tick. */
export interface Pointer {
  down: boolean;
  /** The button went down since the last tick. */
  pressed: boolean;
  /** The button came up since the last tick. */
  released: boolean;
  x: number;
  y: number;
}

/** A rope drawn between two body anchors: the joint does the pulling, this entity the picture. */
export interface Rope {
  a: EntityId;
  anchorA: { x: number; y: number };
  anchorB: { x: number; y: number };
  b: EntityId;
  visual: EntityId;
}

/** The body being dragged: the cursor body, the spring joint, and what it pulls. */
export interface Drag {
  joint: EntityId;
  target: EntityId;
}

export interface GameState {
  basket: EntityId | null;
  cursor: EntityId | null;
  drag: Drag | null;
  dtMs: number;
  events: EventBus<PhysicsEvent>;
  impacts: number;
  physics: RapierPhysics<RapierNamespace>;
  pointer: Pointer;
  ropes: Rope[];
  world: EcsWorld;
}

export function makeWorld(): EcsWorld {
  const w = new EcsWorld();
  w.registerComponent(PositionDef);
  w.registerComponent(RotationDef);
  w.registerComponent(RenderableDef);
  w.registerComponent(RigidBodyDef);
  w.registerComponent(ColliderDef);
  w.registerComponent(JointDef);
  w.registerComponent(FlashDef);
  w.registerTag(CrateTag);
  w.registerTag(MovableTag);
  return w;
}

interface BodySpec {
  angle?: number;
  body: RigidBody;
  collider?: Collider;
  fill: string;
  h?: number;
  radius?: number;
  stroke?: string;
  w?: number;
  x: number;
  y: number;
}

/** An entity with a body, optional collider, and a picture of the same size. */
function addBody(state: GameState, spec: BodySpec): EntityId {
  const { world } = state;
  const id = world.createEntity();
  world.getStore(PositionDef).set(id, { x: spec.x, y: spec.y });
  world.getStore(RotationDef).set(id, { angle: spec.angle ?? 0 });
  world.getStore(RigidBodyDef).set(id, spec.body);
  if (spec.collider)
    world.getStore(ColliderDef).set(id, spec.collider);
  const look = { fill: spec.fill, ...(spec.stroke ? { lineWidth: 2, stroke: spec.stroke } : {}) };
  world.getStore(RenderableDef).set(id, spec.radius !== undefined
    ? { kind: 'circle', radius: spec.radius, ...look }
    : { anchor: 'center', h: spec.h ?? 0, kind: 'rect', w: spec.w ?? 0, ...look });
  return id;
}

function addFixedBox(state: GameState, x: number, y: number, w: number, h: number, fill: string, extra: Partial<Collider> = {}): EntityId {
  return addBody(state, {
    body: { type: 'fixed' },
    collider: { friction: 0.8, shape: { h, kind: 'box', w }, ...extra },
    fill,
    h,
    w,
    x,
    y,
  });
}

/** Drop a crate at a point; it is the one thing the player can add. */
export function addCrate(state: GameState, x: number, y: number): EntityId {
  const id = addBody(state, {
    body: { type: 'dynamic' },
    collider: { contactForceThreshold: HIT_FORCE, density: CRATE_DENSITY, friction: 0.6, restitution: 0.05, shape: { h: CRATE_SIZE, kind: 'box', w: CRATE_SIZE } },
    fill: CRATE_FILL,
    h: CRATE_SIZE,
    stroke: CRATE_STROKE,
    w: CRATE_SIZE,
    x,
    y,
  });
  state.world.getTag(CrateTag).add(id);
  state.world.getTag(MovableTag).add(id);
  state.world.getStore(FlashDef).set(id, { seconds: 0 });
  return id;
}

function addRope(state: GameState, a: EntityId, anchorA: { x: number; y: number }, b: EntityId, anchorB: { x: number; y: number }, length: number): void {
  const { world } = state;
  const joint = world.createEntity();
  world.getStore(JointDef).set(joint, { a, anchorA, anchorB, b, kind: 'rope', length });
  const visual = world.createEntity();
  world.getStore(PositionDef).set(visual, { x: 0, y: 0 });
  world.getStore(RotationDef).set(visual, { angle: 0 });
  world.getStore(RenderableDef).set(visual, { anchor: 'center', fill: '#b9c2d6', h: 3, kind: 'rect', w: length });
  state.ropes.push({ a, anchorA, anchorB, b, visual });
}

function buildBridge(state: GameState): void {
  const left = addFixedBox(state, 270, 430, 60, 100, '#4a5468');
  const right = addFixedBox(state, 540, 430, 60, 100, '#4a5468');
  const planks: EntityId[] = [];
  for (let i = 0; i < 6; i++) {
    planks.push(addBody(state, {
      body: { type: 'dynamic' },
      collider: { density: CRATE_DENSITY, friction: 0.8, shape: { h: 8, kind: 'box', w: 36 } },
      fill: '#8d6b45',
      h: 8,
      stroke: '#4d3a24',
      w: 36,
      x: 317.5 + i * 35,
      y: 384,
    }));
  }
  for (const id of planks)
    state.world.getTag(MovableTag).add(id);
  const hinge = (a: EntityId, anchorA: { x: number; y: number }, b: EntityId, anchorB: { x: number; y: number }): void => {
    state.world.getStore(JointDef).set(state.world.createEntity(), { a, anchorA, anchorB, b, kind: 'revolute' });
  };
  hinge(left, { x: 30, y: -46 }, planks[0]!, { x: -18, y: 0 });
  for (let i = 0; i < planks.length - 1; i++)
    hinge(planks[i]!, { x: 18, y: 0 }, planks[i + 1]!, { x: -18, y: 0 });
  hinge(planks.at(-1)!, { x: 18, y: 0 }, right, { x: -30, y: -46 });
}

function buildBasket(state: GameState): void {
  addFixedBox(state, 670, 476, 108, 8, '#6a7f6a');
  addFixedBox(state, 620, 446, 8, 60, '#6a7f6a');
  addFixedBox(state, 720, 446, 8, 60, '#6a7f6a');
  const zone = state.world.createEntity();
  state.world.getStore(PositionDef).set(zone, { x: 670, y: 446 });
  state.world.getStore(RigidBodyDef).set(zone, { type: 'fixed' });
  state.world.getStore(ColliderDef).set(zone, { sensor: true, shape: { h: 50, kind: 'box', w: 92 } });
  state.world.getStore(RenderableDef).set(zone, { anchor: 'center', fill: 'rgba(140, 220, 160, 0.14)', h: 50, kind: 'rect', w: 92 });
  state.basket = zone;
}

function buildWreckingBall(state: GameState): void {
  const pivot = addBody(state, { body: { type: 'fixed' }, fill: '#d6dbe8', radius: 5, x: 200, y: 30 });
  const ball = addBody(state, {
    body: { type: 'dynamic' },
    collider: { density: 0.025, friction: 0.5, restitution: 0.1, shape: { kind: 'circle', radius: 20 } },
    fill: '#59627a',
    radius: 20,
    stroke: '#1f2433',
    x: 200,
    y: 285,
  });
  state.world.getTag(MovableTag).add(ball);
  addRope(state, pivot, { x: 0, y: 0 }, ball, { x: 0, y: 0 }, 255);
}

/** The cursor is a kinematic body the mouse moves; a spring joint ties it to what the player grabs. */
function buildCursor(state: GameState): void {
  const cursor = state.world.createEntity();
  state.world.getStore(PositionDef).set(cursor, { x: -100, y: -100 });
  state.world.getStore(RigidBodyDef).set(cursor, { type: 'kinematic-position' });
  state.cursor = cursor;
}

/** A sandbox ready to step: its world built, its physics over the given (initialised) Rapier namespace. */
export function makeState(rapier: RapierNamespace, tickMs: number): GameState {
  const events = new EventBus<PhysicsEvent>();
  const state: GameState = {
    basket: null,
    cursor: null,
    drag: null,
    dtMs: tickMs,
    events,
    impacts: 0,
    physics: new RapierPhysics(rapier, { events, lengthUnit: LENGTH_UNIT }),
    pointer: { down: false, pressed: false, released: false, x: -1, y: -1 },
    ropes: [],
    world: makeWorld(),
  };
  buildScene(state);
  return state;
}

/** Fill an empty world with the sandbox's scene. */
export function buildScene(state: GameState): void {
  state.ropes = [];
  state.drag = null;
  state.impacts = 0;
  // Floor and the two walls that keep everything in the picture.
  addFixedBox(state, VIEW_W / 2, FLOOR_TOP + 10, VIEW_W, 20, '#2f3748');
  addFixedBox(state, -10, VIEW_H / 2, 20, VIEW_H * 2, '#2f3748');
  addFixedBox(state, VIEW_W + 10, VIEW_H / 2, 20, VIEW_H * 2, '#2f3748');
  for (let i = 0; i < 6; i++)
    addCrate(state, 110, FLOOR_TOP - CRATE_SIZE / 2 - 1 - i * (CRATE_SIZE + 1));
  buildBridge(state);
  buildBasket(state);
  buildWreckingBall(state);
  buildCursor(state);
}

/** Throw the scene away and build it again; the physics world is told, since entities vanished behind its back. */
export function resetScene(state: GameState): void {
  state.world.clearAll();
  state.physics.reset();
  buildScene(state);
}
