import { describe, expect, it } from 'vitest';

import { EcsWorld } from '#world';

import { ShapeAabbDef, ShapeCircleDef } from '../collision';
import { ShapeAabb3Def, ShapeSphere3Def } from '../collision-3d';
import { PositionDef } from '../transform';
import { Position3DDef } from '../transform-3d';
import { drawColliderShapes, drawColliderShapes3 } from './collider-shapes';
import { Gizmos } from './gizmos';

function gizmos(): Gizmos {
  return new Gizmos({ enabled: true });
}

describe('drawColliderShapes (AC7)', () => {
  function world2d(): EcsWorld {
    const w = new EcsWorld();
    w.registerComponent(PositionDef);
    w.registerComponent(ShapeAabbDef);
    w.registerComponent(ShapeCircleDef);
    return w;
  }

  it('outlines a box with its top-left corner at the position and a circle around it', () => {
    const w = world2d();
    const box = w.createEntity();
    w.getStore(PositionDef).set(box, { x: 10, y: 20 });
    w.getStore(ShapeAabbDef).set(box, { h: 4, w: 3 });
    const ball = w.createEntity();
    w.getStore(PositionDef).set(ball, { x: 5, y: 6 });
    w.getStore(ShapeCircleDef).set(ball, { radius: 2 });
    const g = gizmos();
    drawColliderShapes(g, w);
    expect(g.entries).toHaveLength(2);
    expect(g.entries).toContainEqual(expect.objectContaining({ group: 'colliders', h: 4, kind: 'rect', w: 3, x: 10, y: 20 }));
    expect(g.entries).toContainEqual(expect.objectContaining({ kind: 'circle', radius: 2, x: 5, y: 6 }));
  });

  it('skips an entity without a position', () => {
    const w = world2d();
    const id = w.createEntity();
    w.getStore(ShapeAabbDef).set(id, { h: 1, w: 1 });
    const g = gizmos();
    drawColliderShapes(g, w);
    expect(g.entries).toHaveLength(0);
  });

  it('skips components the world never registered', () => {
    const w = new EcsWorld();
    const g = gizmos();
    expect(() => drawColliderShapes(g, w)).not.toThrow();
    w.registerComponent(PositionDef);
    expect(() => drawColliderShapes(g, w)).not.toThrow();
    expect(g.entries).toHaveLength(0);
  });

  it('records nothing while its group is off, and takes the group and colour of the style', () => {
    const w = world2d();
    const id = w.createEntity();
    w.getStore(PositionDef).set(id, { x: 0, y: 0 });
    w.getStore(ShapeAabbDef).set(id, { h: 1, w: 1 });
    const g = gizmos();
    g.setGroupEnabled('colliders', false);
    drawColliderShapes(g, w);
    expect(g.entries).toHaveLength(0);
    drawColliderShapes(g, w, { color: '#f00', group: 'hitboxes' });
    expect(g.entries[0]).toMatchObject({ color: [1, 0, 0, 1], group: 'hitboxes' });
  });
});

describe('drawColliderShapes3 (AC7)', () => {
  it('outlines a box centred on the position with half its extents, and a sphere around it', () => {
    const w = new EcsWorld();
    w.registerComponent(Position3DDef);
    w.registerComponent(ShapeAabb3Def);
    w.registerComponent(ShapeSphere3Def);
    const box = w.createEntity();
    w.getStore(Position3DDef).set(box, { x: 1, y: 2, z: 3 });
    w.getStore(ShapeAabb3Def).set(box, { d: 6, h: 4, w: 2 });
    const ball = w.createEntity();
    w.getStore(Position3DDef).set(ball, { x: 7, y: 8, z: 9 });
    w.getStore(ShapeSphere3Def).set(ball, { radius: 5 });
    const g = gizmos();
    drawColliderShapes3(g, w);
    expect(g.entries).toContainEqual(expect.objectContaining({ cx: 1, cy: 2, cz: 3, hx: 1, hy: 2, hz: 3, kind: 'box3' }));
    expect(g.entries).toContainEqual(expect.objectContaining({ kind: 'sphere3', radius: 5, x: 7, y: 8, z: 9 }));
  });

  it('skips unregistered components and entities without a position', () => {
    const w = new EcsWorld();
    const g = gizmos();
    expect(() => drawColliderShapes3(g, w)).not.toThrow();
    w.registerComponent(Position3DDef);
    w.registerComponent(ShapeSphere3Def);
    const id = w.createEntity();
    w.getStore(ShapeSphere3Def).set(id, { radius: 1 });
    drawColliderShapes3(g, w);
    expect(g.entries).toHaveLength(0);
  });
});
