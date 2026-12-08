import type { Collider, ColliderGroups, ColliderShape, SimpleShape } from './collider';
import type { PhysicsPoint } from './point';
import type { RapierApi2D, RapierColliderDesc } from './rapier-api';

function flatten(points: readonly PhysicsPoint[]): Float32Array {
  const out = new Float32Array(points.length * 2);
  points.forEach((p, i) => {
    out[i * 2] = p.x;
    out[i * 2 + 1] = p.y;
  });
  return out;
}

function buildSimple(rapier: RapierApi2D, shape: SimpleShape): RapierColliderDesc | null {
  const { ColliderDesc } = rapier;
  switch (shape.kind) {
    case 'circle':
      return ColliderDesc.ball(shape.radius);
    case 'box': {
      if (shape.borderRadius === undefined || shape.borderRadius === 0)
        return ColliderDesc.cuboid(shape.w / 2, shape.h / 2);
      // The rounded border sits inside w × h, so the box keeps its stated size.
      const r = Math.min(shape.borderRadius, shape.w / 2, shape.h / 2);
      return ColliderDesc.roundCuboid(shape.w / 2 - r, shape.h / 2 - r, r);
    }
    case 'capsule':
      return ColliderDesc.capsule(shape.height / 2, shape.radius);
    case 'segment':
      return ColliderDesc.segment(shape.a, shape.b);
    case 'triangle':
      return shape.borderRadius === undefined || shape.borderRadius === 0
        ? ColliderDesc.triangle(shape.a, shape.b, shape.c)
        : ColliderDesc.roundTriangle(shape.a, shape.b, shape.c, shape.borderRadius);
    case 'polygon':
      return shape.borderRadius === undefined || shape.borderRadius === 0
        ? ColliderDesc.convexHull(flatten(shape.points))
        : ColliderDesc.roundConvexHull(flatten(shape.points), shape.borderRadius);
    case 'polyline':
      return ColliderDesc.polyline(flatten(shape.points));
    case 'heightfield':
      return ColliderDesc.heightfield(new Float32Array(shape.heights), { x: shape.width, y: shape.height });
  }
}

/**
 * Build the Rapier description of a collider's shape, or `null` when Rapier
 * refuses it (a hull of coincident points, say). Throws only if Rapier itself
 * fails.
 */
export function buildShapeDesc(rapier: RapierApi2D, shape: ColliderShape): RapierColliderDesc | null {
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
    shape.parts.map(part => ({ x: part.x, y: part.y })),
    shape.parts.map(part => part.angle),
  );
}

/** Rapier packs the two 16-bit masks into one 32-bit value, memberships in the high half. */
export function packGroups(groups: ColliderGroups): number {
  return ((groups.memberships << 16) | groups.filter) >>> 0;
}

/** Apply a collider's material, filtering and sensor flag to a shape description. */
export function applyMaterial(desc: RapierColliderDesc, def: Collider): RapierColliderDesc {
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
