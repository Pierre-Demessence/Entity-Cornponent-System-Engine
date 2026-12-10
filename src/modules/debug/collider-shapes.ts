import type { ComponentStoreLike } from '#component-store';
import type { EcsWorld } from '#world';
import type { ShapeAabb, ShapeCircle } from '../collision';
import type { ShapeAabb3, ShapeSphere3 } from '../collision-3d';
import type { Vec3 } from '../math';
import type { Position } from '../transform';
import type { Gizmos, GizmoStyle } from './gizmos';

import { ShapeAabbDef, ShapeCircleDef } from '../collision';
import { ShapeAabb3Def, ShapeSphere3Def } from '../collision-3d';
import { PositionDef } from '../transform';
import { Position3DDef } from '../transform-3d';

const DEFAULT_GROUP = 'colliders';

function store<T>(world: EcsWorld, def: { name: string }): ComponentStoreLike<T> | undefined {
  return world.getStoreByName(def.name) as ComponentStoreLike<T> | undefined;
}

/**
 * Outline the collision shapes of `world` into `gizmos`: each entity with
 * `PositionDef` and `ShapeAabbDef` as a rectangle with its top-left corner at
 * the position, and each with `PositionDef` and `ShapeCircleDef` as a circle
 * around it. An entity without a position is skipped, and so is a component
 * the world never registered. The group is `'colliders'` unless `style` names
 * another; nothing is read while that group is off.
 */
export function drawColliderShapes(gizmos: Gizmos, world: EcsWorld, style: GizmoStyle = {}): void {
  const group = style.group ?? DEFAULT_GROUP;
  const styled = { ...style, group };
  if (!gizmos.isGroupEnabled(group))
    return;
  const positions = store<Position>(world, PositionDef);
  if (!positions)
    return;
  const boxes = store<ShapeAabb>(world, ShapeAabbDef);
  if (boxes) {
    for (const [id, box] of boxes) {
      const p = positions.get(id);
      if (p)
        gizmos.rect({ h: box.h, w: box.w, x: p.x, y: p.y }, styled);
    }
  }
  const circles = store<ShapeCircle>(world, ShapeCircleDef);
  if (circles) {
    for (const [id, circle] of circles) {
      const p = positions.get(id);
      if (p)
        gizmos.circle({ x: p.x, y: p.y }, circle.radius, styled);
    }
  }
}

/**
 * The 3D version of {@link drawColliderShapes}: each entity with
 * `Position3DDef` and `ShapeAabb3Def` as a box centred on the position, and
 * each with `Position3DDef` and `ShapeSphere3Def` as a sphere around it. Boxes
 * and spheres reach only a renderer fed by `Gizmos.toLineBuffers`.
 */
export function drawColliderShapes3(gizmos: Gizmos, world: EcsWorld, style: GizmoStyle = {}): void {
  const group = style.group ?? DEFAULT_GROUP;
  const styled = { ...style, group };
  if (!gizmos.isGroupEnabled(group))
    return;
  const positions = store<Vec3>(world, Position3DDef);
  if (!positions)
    return;
  const boxes = store<ShapeAabb3>(world, ShapeAabb3Def);
  if (boxes) {
    for (const [id, box] of boxes) {
      const p = positions.get(id);
      if (p)
        gizmos.box3({ center: { x: p.x, y: p.y, z: p.z }, half: { x: box.w / 2, y: box.h / 2, z: box.d / 2 } }, styled);
    }
  }
  const spheres = store<ShapeSphere3>(world, ShapeSphere3Def);
  if (spheres) {
    for (const [id, sphere] of spheres) {
      const p = positions.get(id);
      if (p)
        gizmos.sphere3({ x: p.x, y: p.y, z: p.z }, sphere.radius, styled);
    }
  }
}
