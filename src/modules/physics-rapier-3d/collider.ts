import type { ComponentDef, EntityId } from '#index';
import type { Quat, Vec3 } from '../math';

import { asArray, asBoolean, asEntityId, asNumber, asObject, asString } from '#validation';

import {
  asIntegerInRange,
  asNonNegative,
  asNumberArray,
  asQuat,
  asVec3,
  compact,
  optional,
  optionalBoolean,
  optionalNonNegative,
} from './validate';

/**
 * A shape that is not a {@link CompoundShape3D}. Every shape is centred on the
 * entity's position (a `box` is centred, unlike a top-left-anchored AABB);
 * `segment`, `triangle`, `convex-hull`, `trimesh` and `polyline` take their
 * points relative to it. Sizes are full lengths, not half-extents.
 *
 * `capsule`, `cylinder` and `cone` stand along y. A capsule's `height` is the
 * distance between its cap centres; a cylinder's and a cone's is the full
 * height. A `borderRadius` stays inside a `box`, a `cylinder` and a `cone`,
 * and grows a `triangle` and a `convex-hull` around their points.
 *
 * Big geometry is a flat array, so a mesh of thousands of triangles stays a
 * handful of objects: `points` and `vertices` hold x, y, z triples, `indices`
 * hold vertex-index triples, one per triangle. The module keeps these arrays
 * by reference and treats them as unchanged while the same arrays are there:
 * replace an array to change the shape.
 */
export type SimpleShape3D
  = | { kind: 'sphere'; radius: number }
    | { kind: 'box'; w: number; h: number; d: number; borderRadius?: number }
    /** Capsule along y; `height` is the distance between the cap centres. */
    | { kind: 'capsule'; height: number; radius: number }
    | { kind: 'cylinder'; height: number; radius: number; borderRadius?: number }
    | { kind: 'cone'; height: number; radius: number; borderRadius?: number }
    | { kind: 'segment'; a: Vec3; b: Vec3 }
    | { kind: 'triangle'; a: Vec3; b: Vec3; c: Vec3; borderRadius?: number }
    /** The convex hull of `points`, at least four of them and not all on one plane. */
    | { kind: 'convex-hull'; points: readonly number[]; borderRadius?: number }
    /** A hollow triangle mesh, so it only suits fixed bodies. */
    | { kind: 'trimesh'; vertices: readonly number[]; indices: readonly number[] }
    /** An open chain of segments through `points`; hollow, so it only suits fixed bodies. */
    | { kind: 'polyline'; points: readonly number[] }
    /**
     * A grid of `rows` × `cols` height samples, `heights` row-major with rows
     * along z, spread over `width` (x) × `depth` (z) and scaled by `height`.
     */
    | { kind: 'heightfield'; rows: number; cols: number; heights: readonly number[]; width: number; depth: number; height: number };

/** One shape of a {@link CompoundShape3D}, placed relative to the entity's position. */
export interface CompoundPart3D {
  /** The part's orientation relative to the entity. Default: none. */
  rotation?: Quat;
  shape: SimpleShape3D;
  x: number;
  y: number;
  z: number;
}

/** Several shapes acting as one collider. Parts cannot be compounds themselves. */
export interface CompoundShape3D { kind: 'compound'; parts: readonly CompoundPart3D[] }

/** Every shape a collider can have. */
export type ColliderShape3D = SimpleShape3D | CompoundShape3D;

/** Collision filtering, as two 16-bit masks: what the collider is, and what it collides with. */
export interface ColliderGroups3D {
  /** Bit mask of the groups the collider can interact with. */
  filter: number;
  /** Bit mask of the groups the collider belongs to. */
  memberships: number;
}

/** Where a collider sits relative to its body, or to the entity's position when it has no body. */
export interface ColliderOffset3D {
  /** The collider's orientation relative to the body. Default: none. */
  rotation?: Quat;
  x: number;
  y: number;
  z: number;
}

/** Collider settings of an entity: its shape, material and filtering. */
export interface Collider3D {
  /** Send `CollisionStarted` / `CollisionEnded` events for this collider. */
  collisionEvents?: boolean;
  /** Send `ContactForce` events when the contact force passes this value. */
  contactForceThreshold?: number;
  /** Mass per unit of volume; the body's mass follows from it. Exclusive with `mass`. */
  density?: number;
  friction?: number;
  /** Which colliders this one can touch. Default: all of them. */
  groups?: ColliderGroups3D;
  /** Total mass of the collider. Exclusive with `density`. */
  mass?: number;
  offset?: ColliderOffset3D;
  /**
   * The entity whose body this collider attaches to, when this entity has no
   * body of its own.
   */
  parent?: EntityId;
  restitution?: number;
  /** Detects overlaps without any physical response. */
  sensor?: boolean;
  shape: ColliderShape3D;
  /** Which colliders this one pushes against in the solver. Default: all of them. */
  solverGroups?: ColliderGroups3D;
}

const MASK = asIntegerInRange(0, 0xFFFF);
/** Rapier works in f32, so a sliver thinner than this (relative to its extent) collapses there. */
const DEGENERATE_TOLERANCE = 1e-6;

/** A flat xyz array: a multiple of three numbers, at least `minimum` points. */
function parsePoints(raw: unknown, label: string, minimum: number): number[] {
  const values = asNumberArray(raw, label);
  if (values.length % 3 !== 0)
    throw new RangeError(`${label} must hold x, y, z triples, got ${values.length} numbers.`);
  if (values.length / 3 < minimum)
    throw new RangeError(`${label} needs at least ${minimum} points, got ${values.length / 3}.`);
  return values;
}

/** Whether every point of a flat xyz array lies on one plane, within a tolerance relative to the points' spread. */
function areCoplanar(points: readonly number[]): boolean {
  const count = points.length / 3;
  const ox = points[0]!;
  const oy = points[1]!;
  const oz = points[2]!;
  let farSq = 0;
  let far = 0;
  for (let i = 1; i < count; i++) {
    const sq = (points[3 * i]! - ox) ** 2 + (points[3 * i + 1]! - oy) ** 2 + (points[3 * i + 2]! - oz) ** 2;
    if (sq > farSq) {
      far = i;
      farSq = sq;
    }
  }
  if (farSq === 0)
    return true;
  const length = Math.sqrt(farSq);
  const dx = points[3 * far]! - ox;
  const dy = points[3 * far + 1]! - oy;
  const dz = points[3 * far + 2]! - oz;
  // The point furthest from the line through the origin and `far` fixes the plane best.
  let apartLength = 0;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < count; i++) {
    const px = points[3 * i]! - ox;
    const py = points[3 * i + 1]! - oy;
    const pz = points[3 * i + 2]! - oz;
    const cx = dy * pz - dz * py;
    const cy = dz * px - dx * pz;
    const cz = dx * py - dy * px;
    const crossLength = Math.hypot(cx, cy, cz);
    if (crossLength > apartLength) {
      apartLength = crossLength;
      nx = cx;
      ny = cy;
      nz = cz;
    }
  }
  if (apartLength / length <= DEGENERATE_TOLERANCE * length)
    return true;
  for (let i = 0; i < count; i++) {
    const distance = Math.abs(nx * (points[3 * i]! - ox) + ny * (points[3 * i + 1]! - oy) + nz * (points[3 * i + 2]! - oz)) / apartLength;
    if (distance > DEGENERATE_TOLERANCE * length)
      return false;
  }
  return true;
}

function parseTrimesh(obj: Record<string, unknown>, label: string): { indices: number[]; vertices: number[] } {
  const vertices = parsePoints(obj.vertices, `${label}.vertices`, 0);
  const indices = asNumberArray(obj.indices, `${label}.indices`);
  if (indices.length === 0)
    throw new RangeError(`${label}.indices needs at least one triangle.`);
  if (indices.length % 3 !== 0)
    throw new RangeError(`${label}.indices must hold vertex-index triples, got ${indices.length} numbers.`);
  const vertexCount = vertices.length / 3;
  for (let i = 0; i < indices.length; i++) {
    const index = indices[i]!;
    if (!Number.isInteger(index) || index < 0 || index >= vertexCount)
      throw new RangeError(`${label}.indices[${i}] must be a vertex index from 0 to ${vertexCount - 1}, got ${index}.`);
  }
  return { indices, vertices };
}

function parseHeightfield(obj: Record<string, unknown>, label: string): SimpleShape3D {
  const gridSize = asIntegerInRange(2, Number.MAX_SAFE_INTEGER);
  const rows = gridSize(obj.rows, `${label}.rows`);
  const cols = gridSize(obj.cols, `${label}.cols`);
  const heights = asNumberArray(obj.heights, `${label}.heights`);
  if (heights.length !== rows * cols)
    throw new RangeError(`${label}.heights must hold rows × cols = ${rows * cols} samples, got ${heights.length}.`);
  return {
    cols,
    depth: asNonNegative(obj.depth, `${label}.depth`),
    height: asNonNegative(obj.height, `${label}.height`),
    heights,
    kind: 'heightfield',
    rows,
    width: asNonNegative(obj.width, `${label}.width`),
  };
}

function parseSimpleShape(raw: unknown, label: string): SimpleShape3D {
  const obj = asObject(raw, label);
  const kind = asString(obj.kind, `${label}.kind`);
  const border = (): number | undefined => optionalNonNegative(obj, 'borderRadius', label);
  const height = (): number => asNonNegative(obj.height, `${label}.height`);
  const radius = (): number => asNonNegative(obj.radius, `${label}.radius`);
  switch (kind) {
    case 'sphere':
      return { kind, radius: radius() };
    case 'box':
      return compact({
        borderRadius: border(),
        d: asNonNegative(obj.d, `${label}.d`),
        h: asNonNegative(obj.h, `${label}.h`),
        kind,
        w: asNonNegative(obj.w, `${label}.w`),
      });
    case 'capsule':
      return { height: height(), kind, radius: radius() };
    case 'cylinder':
    case 'cone':
      return compact({ borderRadius: border(), height: height(), kind, radius: radius() });
    case 'segment':
      return { a: asVec3(obj.a, `${label}.a`), b: asVec3(obj.b, `${label}.b`), kind };
    case 'triangle':
      return compact({
        a: asVec3(obj.a, `${label}.a`),
        b: asVec3(obj.b, `${label}.b`),
        borderRadius: border(),
        c: asVec3(obj.c, `${label}.c`),
        kind,
      });
    case 'convex-hull': {
      const points = parsePoints(obj.points, `${label}.points`, 4);
      if (areCoplanar(points))
        throw new RangeError(`${label}.points must not all lie on one plane.`);
      return compact({ borderRadius: border(), kind, points });
    }
    case 'trimesh':
      return { kind, ...parseTrimesh(obj, label) };
    case 'polyline':
      return { kind, points: parsePoints(obj.points, `${label}.points`, 2) };
    case 'heightfield':
      return parseHeightfield(obj, label);
    default:
      throw new TypeError(
        `${label}.kind must be one of 'sphere', 'box', 'capsule', 'cylinder', 'cone', 'segment', 'triangle', 'convex-hull', 'trimesh', 'polyline', 'heightfield' or 'compound', got '${kind}'.`,
      );
  }
}

function parseShape(raw: unknown, label: string): ColliderShape3D {
  const obj = asObject(raw, label);
  if (obj.kind !== 'compound')
    return parseSimpleShape(raw, label);
  const parts = asArray(obj.parts, `${label}.parts`).map((part, i): CompoundPart3D => {
    const partLabel = `${label}.parts[${i}]`;
    const p = asObject(part, partLabel);
    if (asObject(p.shape, `${partLabel}.shape`).kind === 'compound')
      throw new TypeError(`${partLabel}.shape must not be a compound; compounds do not nest.`);
    return compact({
      rotation: optional(p.rotation, `${partLabel}.rotation`, asQuat),
      shape: parseSimpleShape(p.shape, `${partLabel}.shape`),
      x: asNumber(p.x, `${partLabel}.x`),
      y: asNumber(p.y, `${partLabel}.y`),
      z: asNumber(p.z, `${partLabel}.z`),
    });
  });
  if (parts.length === 0)
    throw new RangeError(`${label}.parts must not be empty.`);
  return { kind: 'compound', parts };
}

function parseGroups(raw: unknown, label: string): ColliderGroups3D {
  const obj = asObject(raw, label);
  return { filter: MASK(obj.filter, `${label}.filter`), memberships: MASK(obj.memberships, `${label}.memberships`) };
}

function parseOffset(raw: unknown, label: string): ColliderOffset3D {
  const obj = asObject(raw, label);
  return compact({ ...asVec3(obj, label), rotation: optional(obj.rotation, `${label}.rotation`, asQuat) });
}

function validate(raw: unknown, label: string): Collider3D {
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
 * Component def for {@link Collider3D}. An entity with this component and a
 * `Position3DDef` takes part in `RapierPhysics3D`, with or without a
 * `RigidBody3DDef`.
 */
export const Collider3DDef: ComponentDef<Collider3D> = {
  name: 'collider3d',
  deserialize: validate,
  requires: ['position3d'],
  serialize: value => structuredClone(value),
};
