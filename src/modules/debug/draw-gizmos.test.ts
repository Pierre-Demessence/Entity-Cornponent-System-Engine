import { describe, expect, it } from 'vitest';

import { EcsWorld } from '#world';

import { Canvas2DRenderer, RenderableDef } from '../render-canvas2d';
import { PositionDef } from '../transform';
import { drawGizmos } from './draw-gizmos';
import { makeRecorder } from './draw-test-utils';
import { Gizmos } from './gizmos';

const view = { x: 40, y: -10, zoom: 3 };

function gizmosWith(fn: (g: Gizmos) => void): Gizmos {
  const g = new Gizmos({ enabled: true });
  fn(g);
  return g;
}

/** The vertices of a 2D buffer as `[x, y]` pairs. */
function pairs(v: Float32Array): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < v.length; i += 2) out.push([v[i]!, v[i + 1]!]);
  return out;
}

function hasPoint(points: readonly (readonly [number, number])[], x: number, y: number): boolean {
  return points.some(p => Math.hypot(p[0] - x, p[1] - y) < 1e-4);
}

describe('canvas and line buffers draw the same shapes', () => {
  it('a capsule: the canvas arcs start and end where the buffer outline has vertices', () => {
    const g = gizmosWith(g => g.capsule({ x: 10, y: 20 }, { x: 40, y: 20 }, 5));
    const r = makeRecorder();
    drawGizmos(r.ctx2d, g);
    const arcs = (r.calls[0] as { path: { end: number; radius: number; start: number; x: number; y: number }[] }).path;
    expect(arcs).toHaveLength(2);
    expect(arcs[0]).toMatchObject({ radius: 5, x: 40, y: 20 });
    expect(arcs[1]).toMatchObject({ radius: 5, x: 10, y: 20 });
    const outline = pairs(g.toLineBuffers(2).vertices);
    for (const a of arcs) {
      expect(hasPoint(outline, a.x + a.radius * Math.cos(a.start), a.y + a.radius * Math.sin(a.start))).toBe(true);
      expect(hasPoint(outline, a.x + a.radius * Math.cos(a.end), a.y + a.radius * Math.sin(a.end))).toBe(true);
    }
  });

  it('a 2D arrow: both put the wings 30 degrees off the line, a fifth of its length long', () => {
    const g = gizmosWith(g => g.arrow({ x: 0, y: 0 }, { x: 10, y: 0 }));
    const wingX = 10 - 2 * Math.cos(Math.PI / 6);
    const r = makeRecorder();
    drawGizmos(r.ctx2d, g);
    const path = (r.calls[0] as { path: { x: number; y: number }[] }).path.map(p => [p.x, p.y] as const);
    const outline = pairs(g.toLineBuffers(2).vertices);
    for (const points of [path, outline]) {
      expect(hasPoint(points, wingX, 1)).toBe(true);
      expect(hasPoint(points, wingX, -1)).toBe(true);
    }
  });

  it('a 3D arrow: four wings in two perpendicular planes around the line', () => {
    const g = gizmosWith(g => g.arrow3({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 10 }));
    const v = g.toLineBuffers(3).vertices;
    const wingZ = 10 - 2 * Math.cos(Math.PI / 6);
    const wings: string[] = [];
    for (let s = 1; s <= 4; s++) {
      const o = s * 6 + 3;
      expect(v[o + 2]).toBeCloseTo(wingZ, 4);
      wings.push(`${Math.round(v[o]!)},${Math.round(v[o + 1]!)}`);
    }
    expect(wings.sort()).toEqual(['-1,0', '0,-1', '0,1', '1,0']);
  });
});

describe('drawGizmos (AC5)', () => {
  it('puts a world point on the pixel the renderer does, for the same view and base transform', () => {
    for (const base of [[1, 0, 0, 1, 0, 0], [2, 0, 0, 2, 0, 0]] as const) {
      const world = new EcsWorld();
      world.registerComponent(PositionDef);
      world.registerComponent(RenderableDef);
      const id = world.createEntity();
      world.getStore(PositionDef).set(id, { x: 70, y: 25 });
      world.getStore(RenderableDef).set(id, { fill: '#fff', h: 1, kind: 'rect', w: 1 });
      const scene = makeRecorder([...base]);
      new Canvas2DRenderer().render({ ctx2d: scene.ctx2d, view, world });
      const rendered = scene.calls.find(c => c.op === 'fillRect')!;

      const overlay = makeRecorder([...base]);
      drawGizmos(overlay.ctx2d, gizmosWith(g => g.rect({ h: 1, w: 1, x: 70, y: 25 })), view);
      const stroked = overlay.calls.find(c => c.op === 'strokeRect')!;
      expect(stroked).toMatchObject({ x: (rendered as { x: number }).x, y: (rendered as { y: number }).y });
    }
  });

  it('keeps line widths, point sizes and text one size in base units at any zoom', () => {
    for (const zoom of [0.5, 1, 4]) {
      const r = makeRecorder();
      drawGizmos(r.ctx2d, gizmosWith((g) => {
        g.line({ x: 0, y: 0 }, { x: 10, y: 0 });
        g.point({ x: 5, y: 5 }, 6);
        g.text({ x: 1, y: 1 }, 'hi');
      }), { x: 0, y: 0, zoom });
      const [line, point, text] = r.calls;
      expect(line).toMatchObject({ lineWidth: 1, op: 'stroke' });
      expect(point).toMatchObject({ h: 6, op: 'fillRect', w: 6 });
      expect(text).toMatchObject({ font: '12px ui-monospace, monospace', op: 'fillText', scale: 1 });
    }
  });

  it('draws without a view in the context\'s own units', () => {
    const r = makeRecorder();
    drawGizmos(r.ctx2d, gizmosWith(g => g.line({ x: 1, y: 2 }, { x: 3, y: 4 }, { color: '#ff0000' })));
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]).toMatchObject({
      op: 'stroke',
      path: [{ kind: 'move', x: 1, y: 2 }, { kind: 'line', x: 3, y: 4 }],
      strokeStyle: 'rgba(255,0,0,1)',
    });
  });

  it('leaves the context state as it found it', () => {
    const r = makeRecorder([2, 0, 0, 2, 5, 5]);
    r.ctx2d.strokeStyle = '#123456';
    r.ctx2d.fillStyle = '#654321';
    r.ctx2d.lineWidth = 7;
    const before = { ...r.state, matrix: r.state.matrix };
    drawGizmos(r.ctx2d, gizmosWith((g) => {
      g.line({ x: 0, y: 0 }, { x: 1, y: 1 });
      g.text({ x: 0, y: 0 }, 'x');
      g.point({ x: 0, y: 0 });
    }), view);
    expect({ fillStyle: r.state.fillStyle, lineWidth: r.state.lineWidth, matrix: r.state.matrix, strokeStyle: r.state.strokeStyle }).toEqual(before);
  });

  it('skips 3D shapes and draws nothing for an empty set', () => {
    const r = makeRecorder();
    drawGizmos(r.ctx2d, gizmosWith((g) => {
      g.line3({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 });
      g.box3({ center: { x: 0, y: 0, z: 0 }, half: { x: 1, y: 1, z: 1 } });
      g.sphere3({ x: 0, y: 0, z: 0 }, 1);
      g.point3({ x: 0, y: 0, z: 0 });
    }));
    drawGizmos(r.ctx2d, new Gizmos({ enabled: true }));
    expect(r.calls).toHaveLength(0);
  });

  it('draws circles, arcs, capsules, polylines and grids as strokes', () => {
    const r = makeRecorder();
    drawGizmos(r.ctx2d, gizmosWith((g) => {
      g.circle({ x: 5, y: 5 }, 2);
      g.arc({ x: 0, y: 0 }, 1, 0, 1);
      g.capsule({ x: 0, y: 0 }, { x: 4, y: 0 }, 1);
      g.polyline([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }], true);
      g.grid({ x: 0, y: 0 }, 2, 2, 10);
    }));
    expect(r.calls.map(c => c.op)).toEqual(['stroke', 'stroke', 'stroke', 'stroke', 'stroke']);
    expect(r.calls[0]).toMatchObject({ path: [{ kind: 'arc', radius: 2, x: 5, y: 5 }] });
    expect(r.calls[2]).toMatchObject({ closed: true });
    expect(r.calls[3]).toMatchObject({ closed: true });
  });

  it('batches raw segments by colour into one path each', () => {
    const r = makeRecorder();
    const g = new Gizmos({ enabled: true });
    const red = [1, 0, 0, 1];
    const green = [0, 1, 0, 1];
    g.lineBuffers({
      colors: [...red, ...red, ...green, ...green, ...red, ...red],
      vertices: [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5],
    }, { dims: 2 });
    drawGizmos(r.ctx2d, g);
    expect(r.calls).toHaveLength(2);
    const [first, second] = r.calls;
    expect(first).toMatchObject({ strokeStyle: 'rgba(255,0,0,1)' });
    expect((first as { path: unknown[] }).path).toHaveLength(4);
    expect(second).toMatchObject({ strokeStyle: 'rgba(0,255,0,1)' });
  });

  it('draws an arc whose end is before its start counter-clockwise', () => {
    const r = makeRecorder();
    drawGizmos(r.ctx2d, gizmosWith(g => g.arc({ x: 0, y: 0 }, 1, 2, 1)));
    expect(r.calls[0]).toMatchObject({ path: [{ anticlockwise: true, end: 1, kind: 'arc', start: 2 }] });
  });

  it('skips raw 3D buffers', () => {
    const r = makeRecorder();
    const g = new Gizmos({ enabled: true });
    g.lineBuffers({ colors: new Float32Array(8), vertices: new Float32Array(6) }, { dims: 3 });
    drawGizmos(r.ctx2d, g);
    expect(r.calls).toHaveLength(0);
  });
});
