import type { ComponentDef, EntityId } from '#index';
import type { PhysicsPoint } from './point';

import { asArray, asBoolean, asEntityId, asNumber, asObject, asString } from '#validation';

import {
  asIntegerInRange,
  asNonNegative,
  asPoint,
  compact,
  optional,
  optionalBoolean,
  optionalNonNegative,
} from './validate';

/**
 * A shape that is not a {@link CompoundShape}. Circles, boxes, capsules and
 * heightfields are centred on the entity's position (unlike `ShapeAabbDef`,
 * which anchors at the top-left); segments, triangles, polygons and polylines
 * take their points relative to it. Sizes are full lengths, not half-extents.
 */
export type SimpleShape
  = | { kind: 'circle'; radius: number }
    | { kind: 'box'; w: number; h: number; borderRadius?: number }
    /** Vertical capsule; `height` is the distance between the cap centres. */
    | { kind: 'capsule'; height: number; radius: number }
    | { kind: 'segment'; a: PhysicsPoint; b: PhysicsPoint }
    | { kind: 'triangle'; a: PhysicsPoint; b: PhysicsPoint; c: PhysicsPoint; borderRadius?: number }
    /** The convex hull of `points`. */
    | { kind: 'polygon'; points: readonly PhysicsPoint[]; borderRadius?: number }
    /** An open chain of segments; hollow, so it only suits fixed bodies. */
    | { kind: 'polyline'; points: readonly PhysicsPoint[] }
    /** `heights` are evenly spread over `width` and scaled by `height`. */
    | { kind: 'heightfield'; heights: readonly number[]; width: number; height: number };

/** One shape of a {@link CompoundShape}, placed relative to the entity's position. */
export interface CompoundPart {
  angle: number;
  shape: SimpleShape;
  x: number;
  y: number;
}

/** Several shapes acting as one collider. Parts cannot be compounds themselves. */
export interface CompoundShape { kind: 'compound'; parts: readonly CompoundPart[] }

/** Every shape a collider can have. */
export type ColliderShape = SimpleShape | CompoundShape;

/** Collision filtering, as two 16-bit masks: what the collider is, and what it collides with. */
export interface ColliderGroups {
  /** Bit mask of the groups the collider can interact with. */
  filter: number;
  /** Bit mask of the groups the collider belongs to. */
  memberships: number;
}

/** Where a collider sits relative to its body, or to the entity's position when it has no body. */
export interface ColliderOffset {
  angle: number;
  x: number;
  y: number;
}

/** Collider settings of an entity: its shape, material and filtering. */
export interface Collider {
  /** Send `CollisionStarted` / `CollisionEnded` events for this collider. */
  collisionEvents?: boolean;
  /** Send `ContactForce` events when the contact force passes this value. */
  contactForceThreshold?: number;
  /** Mass per unit of area; the body's mass follows from it. Exclusive with `mass`. */
  density?: number;
  friction?: number;
  /** Which colliders this one can touch. Default: all of them. */
  groups?: ColliderGroups;
  /** Total mass of the collider. Exclusive with `density`. */
  mass?: number;
  offset?: ColliderOffset;
  /**
   * The entity whose body this collider attaches to, when this entity has no
   * body of its own.
   */
  parent?: EntityId;
  restitution?: number;
  /** Detects overlaps without any physical response. */
  sensor?: boolean;
  shape: ColliderShape;
  /** Which colliders this one pushes against in the solver. Default: all of them. */
  solverGroups?: ColliderGroups;
}

const MASK = asIntegerInRange(0, 0xFFFF);
/** Rapier works in f32, so a sliver thinner than this (relative to its length) collapses there. */
const COLLINEAR_TOLERANCE = 1e-6;

function parsePoints(raw: unknown, label: string, minimum: number): PhysicsPoint[] {
  const points = asArray(raw, label).map((p, i) => asPoint(p, `${label}[${i}]`));
  if (points.length < minimum)
    throw new RangeError(`${label} needs at least ${minimum} points, got ${points.length}.`);
  return points;
}

/** Whether every point lies on one line, within a tolerance relative to the points' spread. */
function areCollinear(points: readonly PhysicsPoint[]): boolean {
  const origin = points[0]!;
  let far = origin;
  let farSq = 0;
  for (const p of points) {
    const sq = (p.x - origin.x) ** 2 + (p.y - origin.y) ** 2;
    if (sq > farSq) {
      far = p;
      farSq = sq;
    }
  }
  if (farSq === 0)
    return true;
  const dx = far.x - origin.x;
  const dy = far.y - origin.y;
  const length = Math.sqrt(farSq);
  return points.every(p => Math.abs(dx * (p.y - origin.y) - dy * (p.x - origin.x)) / length <= COLLINEAR_TOLERANCE * length);
}

function parseSimpleShape(raw: unknown, label: string): SimpleShape {
  const obj = asObject(raw, label);
  const kind = asString(obj.kind, `${label}.kind`);
  const border = (): number | undefined => optionalNonNegative(obj, 'borderRadius', label);
  switch (kind) {
    case 'circle':
      return { kind, radius: asNonNegative(obj.radius, `${label}.radius`) };
    case 'box':
      return compact({
        borderRadius: border(),
        h: asNonNegative(obj.h, `${label}.h`),
        kind,
        w: asNonNegative(obj.w, `${label}.w`),
      });
    case 'capsule':
      return {
        height: asNonNegative(obj.height, `${label}.height`),
        kind,
        radius: asNonNegative(obj.radius, `${label}.radius`),
      };
    case 'segment':
      return { a: asPoint(obj.a, `${label}.a`), b: asPoint(obj.b, `${label}.b`), kind };
    case 'triangle':
      return compact({
        a: asPoint(obj.a, `${label}.a`),
        b: asPoint(obj.b, `${label}.b`),
        borderRadius: border(),
        c: asPoint(obj.c, `${label}.c`),
        kind,
      });
    case 'polygon': {
      const points = parsePoints(obj.points, `${label}.points`, 3);
      if (areCollinear(points))
        throw new RangeError(`${label}.points must not all lie on one line.`);
      return compact({ borderRadius: border(), kind, points });
    }
    case 'polyline':
      return { kind, points: parsePoints(obj.points, `${label}.points`, 2) };
    case 'heightfield': {
      const heights = asArray(obj.heights, `${label}.heights`).map((h, i) => asNumber(h, `${label}.heights[${i}]`));
      if (heights.length < 2)
        throw new RangeError(`${label}.heights needs at least 2 samples, got ${heights.length}.`);
      return {
        height: asNonNegative(obj.height, `${label}.height`),
        heights,
        kind,
        width: asNonNegative(obj.width, `${label}.width`),
      };
    }
    default:
      throw new TypeError(
        `${label}.kind must be one of 'circle', 'box', 'capsule', 'segment', 'triangle', 'polygon', 'polyline', 'heightfield' or 'compound', got '${kind}'.`,
      );
  }
}

function parseShape(raw: unknown, label: string): ColliderShape {
  const obj = asObject(raw, label);
  if (obj.kind !== 'compound')
    return parseSimpleShape(raw, label);
  const parts = asArray(obj.parts, `${label}.parts`).map((part, i): CompoundPart => {
    const partLabel = `${label}.parts[${i}]`;
    const p = asObject(part, partLabel);
    if (asObject(p.shape, `${partLabel}.shape`).kind === 'compound')
      throw new TypeError(`${partLabel}.shape must not be a compound; compounds do not nest.`);
    return {
      angle: asNumber(p.angle, `${partLabel}.angle`),
      shape: parseSimpleShape(p.shape, `${partLabel}.shape`),
      x: asNumber(p.x, `${partLabel}.x`),
      y: asNumber(p.y, `${partLabel}.y`),
    };
  });
  if (parts.length === 0)
    throw new RangeError(`${label}.parts must not be empty.`);
  return { kind: 'compound', parts };
}

function parseGroups(raw: unknown, label: string): ColliderGroups {
  const obj = asObject(raw, label);
  return { filter: MASK(obj.filter, `${label}.filter`), memberships: MASK(obj.memberships, `${label}.memberships`) };
}

function parseOffset(raw: unknown, label: string): ColliderOffset {
  const obj = asObject(raw, label);
  return { ...asPoint(obj, label), angle: asNumber(obj.angle, `${label}.angle`) };
}

function validate(raw: unknown, label: string): Collider {
  const obj = asObject(raw, label);
  const density = optionalNonNegative(obj, 'density', label);
  const mass = optionalNonNegative(obj, 'mass', label);
  if (density !== undefined && mass !== undefined)
    throw new TypeError(`${label} cannot have both density and mass.`);
  return compact({
    collisionEvents: optionalBoolean(obj, 'collisionEvents', label),
    contactForceThreshold: optionalNonNegative(obj, 'contactForceThreshold', label),
    density,
    friction: optionalNonNegative(obj, 'friction', label),
    groups: optional(obj.groups, `${label}.groups`, parseGroups),
    mass,
    offset: optional(obj.offset, `${label}.offset`, parseOffset),
    parent: optional(obj.parent, `${label}.parent`, asEntityId),
    restitution: optionalNonNegative(obj, 'restitution', label),
    sensor: optional(obj.sensor, `${label}.sensor`, asBoolean),
    shape: parseShape(obj.shape, `${label}.shape`),
    solverGroups: optional(obj.solverGroups, `${label}.solverGroups`, parseGroups),
  });
}

/**
 * Component def for {@link Collider}. An entity with this component and a
 * `PositionDef` takes part in `RapierPhysics`, with or without a
 * `RigidBodyDef`.
 */
export const ColliderDef: ComponentDef<Collider> = {
  name: 'collider',
  deserialize: validate,
  requires: ['position'],
  serialize: value => structuredClone(value),
};
