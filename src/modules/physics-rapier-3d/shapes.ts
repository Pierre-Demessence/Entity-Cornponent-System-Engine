import type { Quat } from '../math';
import type { Collider3D, ColliderGroups3D, ColliderShape3D, SimpleShape3D } from './collider';
import type { RapierApi3D, RapierColliderDesc3D, RapierRotation3D } from './rapier-api';

import { quatNormalize } from '../math';

/** The rotation Rapier gets for a `Quat` that need not be a unit: normalised, and the identity for an all-zero one. */
export function toRapierRotation(q: Quat | undefined): RapierRotation3D {
  return q === undefined ? { w: 1, x: 0, y: 0, z: 0 } : quatNormalize(q);
}

/**
 * Rapier reads a heightfield's matrix column by column (its typings say so, and
 * a ray test confirms it); `heights` is row-major, with rows along z, so the
 * matrix is turned over here.
 */
function columnMajor(heights: readonly number[], rows: number, cols: number): Float32Array {
  const out = new Float32Array(rows * cols);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++)
      out[col * rows + row] = heights[row * cols + col]!;
  }
  return out;
}

function buildSimple(rapier: RapierApi3D, shape: SimpleShape3D): RapierColliderDesc3D | null {
  const { ColliderDesc } = rapier;
  switch (shape.kind) {
    case 'sphere':
      return ColliderDesc.ball(shape.radius);
    case 'box': {
      if (shape.borderRadius === undefined || shape.borderRadius === 0)
        return ColliderDesc.cuboid(shape.w / 2, shape.h / 2, shape.d / 2);
      // The rounded border sits inside w × h × d, so the box keeps its stated size.
      const r = Math.min(shape.borderRadius, shape.w / 2, shape.h / 2, shape.d / 2);
      return ColliderDesc.roundCuboid(shape.w / 2 - r, shape.h / 2 - r, shape.d / 2 - r, r);
    }
    case 'capsule':
      return ColliderDesc.capsule(shape.height / 2, shape.radius);
    case 'cylinder':
    case 'cone': {
      const half = shape.height / 2;
      if (shape.borderRadius === undefined || shape.borderRadius === 0)
        return shape.kind === 'cylinder' ? ColliderDesc.cylinder(half, shape.radius) : ColliderDesc.cone(half, shape.radius);
      // Inside height × radius, like the box: the core shrinks by the border, which adds it back.
      const r = Math.min(shape.borderRadius, shape.radius, half);
      return shape.kind === 'cylinder'
        ? ColliderDesc.roundCylinder(half - r, shape.radius - r, r)
        : ColliderDesc.roundCone(half - r, shape.radius - r, r);
    }
    case 'segment':
      return ColliderDesc.segment(shape.a, shape.b);
    case 'triangle':
      return shape.borderRadius === undefined || shape.borderRadius === 0
        ? ColliderDesc.triangle(shape.a, shape.b, shape.c)
        : ColliderDesc.roundTriangle(shape.a, shape.b, shape.c, shape.borderRadius);
    case 'convex-hull':
      return shape.borderRadius === undefined || shape.borderRadius === 0
        ? ColliderDesc.convexHull(Float32Array.from(shape.points))
        : ColliderDesc.roundConvexHull(Float32Array.from(shape.points), shape.borderRadius);
    case 'trimesh':
      return ColliderDesc.trimesh(Float32Array.from(shape.vertices), Uint32Array.from(shape.indices), rapier.TriMeshFlags.FIX_INTERNAL_EDGES);
    case 'polyline':
      return ColliderDesc.polyline(Float32Array.from(shape.points));
    case 'heightfield':
      // Rapier counts the cells between the samples, one fewer than the samples along each side.
      return ColliderDesc.heightfield(
        shape.rows - 1,
        shape.cols - 1,
        columnMajor(shape.heights, shape.rows, shape.cols),
        { x: shape.width, y: shape.height, z: shape.depth },
        rapier.HeightFieldFlags.FIX_INTERNAL_EDGES,
      );
  }
}

/**
 * Build the Rapier description of a collider's shape, or `null` when Rapier
 * refuses it (a hull of coincident points, say). Throws only if Rapier itself
 * fails.
 */
export function buildShapeDesc(rapier: RapierApi3D, shape: ColliderShape3D): RapierColliderDesc3D | null {
  if (shape.kind !== 'compound')
    return buildSimple(rapier, shape);
  const shapes = [];
  for (const part of shape.parts) {
    const desc = buildSimple(rapier, part.shape);
    if (desc === null)
      return null;
    shapes.push(desc.shape);
  }
  return rapier.ColliderDesc.compound(
    shapes,
    shape.parts.map(part => ({ x: part.x, y: part.y, z: part.z })),
    shape.parts.map(part => toRapierRotation(part.rotation)),
  );
}

/** Rapier packs the two 16-bit masks into one 32-bit value, memberships in the high half. */
export function packGroups(groups: ColliderGroups3D): number {
  return ((groups.memberships << 16) | groups.filter) >>> 0;
}

/** Apply a collider's material, filtering and sensor flag to a shape description. */
export function applyMaterial(desc: RapierColliderDesc3D, def: Collider3D): RapierColliderDesc3D {
  if (def.density !== undefined)
    desc.setDensity(def.density);
  if (def.mass !== undefined)
    desc.setMass(def.mass);
  if (def.friction !== undefined)
    desc.setFriction(def.friction);
  if (def.restitution !== undefined)
    desc.setRestitution(def.restitution);
  if (def.sensor !== undefined)
    desc.setSensor(def.sensor);
  if (def.groups !== undefined)
    desc.setCollisionGroups(packGroups(def.groups));
  if (def.solverGroups !== undefined)
    desc.setSolverGroups(packGroups(def.solverGroups));
  return desc;
}
