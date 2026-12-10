import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseColor, toCssColor } from './color';
import { Gizmos, MAX_GIZMO_ENTRIES, MAX_GIZMO_RAW_SEGMENTS } from './gizmos';

const A = { x: 0, y: 0 };
const B = { x: 3, y: 4 };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('color (AC4)', () => {
  it.each([
    ['#f80', [1, 0x88 / 255, 0, 1]],
    ['#f808', [1, 0x88 / 255, 0, 0x88 / 255]],
    ['#ff8800', [1, 0x88 / 255, 0, 1]],
    ['#FF880080', [1, 0x88 / 255, 0, 0x80 / 255]],
  ])('reads %s', (css, rgba) => {
    expect(parseColor(css as string)).toEqual(rgba);
  });

  it.each(['red', '#ff', '#fffff', '#fffffff', '#ggg', 'rgb(0,0,0)', 'ff8800', ''])('throws on %j', (css) => {
    expect(() => parseColor(css)).toThrow(/hex colour/);
  });

  it('formats floats as an rgba() string', () => {
    expect(toCssColor([1, 0, 0.5, 0.25])).toBe('rgba(255,0,128,0.25)');
    expect(toCssColor([0, 0, 0, 0, 1, 1, 1, 1], 4)).toBe('rgba(255,255,255,1)');
  });

  it('throws from a Gizmos call with a bad colour', () => {
    const g = new Gizmos({ enabled: true });
    expect(() => g.line(A, B, { color: 'red' })).toThrow(/hex colour/);
    expect(g.entries).toHaveLength(0);
  });
});

describe('gizmos recording (AC3)', () => {
  it('records each call as an entry, in call order, with the style', () => {
    const g = new Gizmos({ enabled: true });
    g.line(A, B, { color: '#f00', group: 'g1' });
    g.circle(B, 2);
    g.rect({ h: 2, w: 1, x: 5, y: 6 });
    expect(g.entries.map(e => e.kind)).toEqual(['line', 'circle', 'rect']);
    expect(g.entries[0]).toMatchObject({ ax: 0, ay: 0, bx: 3, by: 4, color: [1, 0, 0, 1], group: 'g1' });
    expect(g.entries[1]).toMatchObject({ group: 'default', radius: 2, x: 3, y: 4 });
  });

  it('copies its arguments, so a reused vector does not change a recorded shape', () => {
    const g = new Gizmos({ enabled: true });
    const p = { x: 1, y: 1 };
    g.point(p);
    p.x = 99;
    expect(g.entries[0]).toMatchObject({ x: 1 });
  });

  it('records nothing while disabled, and isGroupEnabled is false', () => {
    const g = new Gizmos({ enabled: false });
    g.line(A, B);
    expect(g.entries).toHaveLength(0);
    expect(g.isGroupEnabled('default')).toBe(false);
    g.enabled = true;
    g.line(A, B);
    expect(g.entries).toHaveLength(1);
  });

  it('records nothing in a group that is off, and keeps what was recorded before', () => {
    const g = new Gizmos({ enabled: true });
    g.line(A, B, { group: 'ai' });
    g.setGroupEnabled('ai', false);
    g.line(A, B, { group: 'ai' });
    g.line(A, B, { group: 'physics' });
    expect(g.isGroupEnabled('ai')).toBe(false);
    expect(g.isGroupEnabled('physics')).toBe(true);
    expect(g.entries.map(e => e.group)).toEqual(['ai', 'physics']);
    g.setGroupEnabled('ai', true);
    expect(g.isGroupEnabled('ai')).toBe(true);
  });

  it('lists every group recorded or switched, in the order first seen', () => {
    const g = new Gizmos({ enabled: true });
    g.line(A, B, { group: 'b' });
    g.setGroupEnabled('a', false);
    g.line(A, B, { group: 'c' });
    g.line(A, B, { group: 'b' });
    expect(g.groups()).toEqual(['b', 'a', 'c']);
  });

  it('advance drops entries without a duration and ages the rest', () => {
    const g = new Gizmos({ enabled: true });
    g.line(A, B);
    g.line(A, B, { durationMs: 100 });
    g.line(A, B, { durationMs: 30 });
    expect(g.entries).toHaveLength(3);
    g.advance(20);
    expect(g.entries.map(e => e.durationMs)).toEqual([100, 30]);
    g.advance(10);
    expect(g.entries.map(e => e.durationMs)).toEqual([100]);
    g.advance(70);
    expect(g.entries).toHaveLength(0);
  });

  it('keeps entries between two advances however often they are read', () => {
    const g = new Gizmos({ enabled: true });
    g.line(A, B);
    expect(g.entries).toHaveLength(1);
    expect(g.entries).toHaveLength(1);
  });

  it('clear drops everything', () => {
    const g = new Gizmos({ enabled: true });
    g.line(A, B, { durationMs: 1000 });
    g.clear();
    expect(g.entries).toHaveLength(0);
  });

  it('defaults enabled from the build mode', () => {
    vi.stubEnv('DEV', true);
    expect(new Gizmos().enabled).toBe(true);
    vi.stubEnv('DEV', false);
    expect(new Gizmos().enabled).toBe(false);
    expect(new Gizmos({ enabled: true }).enabled).toBe(true);
  });

  it('stops recording at the entry cap and warns once in development', () => {
    vi.stubEnv('DEV', true);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const g = new Gizmos({ enabled: true });
    for (let i = 0; i < MAX_GIZMO_ENTRIES + 5; i++) g.point(A);
    expect(g.entries).toHaveLength(MAX_GIZMO_ENTRIES);
    expect(warn).toHaveBeenCalledTimes(1);
    g.advance(16);
    g.point(A);
    expect(g.entries).toHaveLength(1);
  });

  it('counts the raw segments of entries that survive advance', () => {
    vi.stubEnv('DEV', true);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const g = new Gizmos({ enabled: true });
    const half = MAX_GIZMO_RAW_SEGMENTS / 2;
    const buffers = { colors: new Float32Array(half * 2 * 4), vertices: new Float32Array(half * 2 * 2) };
    g.lineBuffers(buffers, { dims: 2, durationMs: 1000 });
    g.lineBuffers(buffers, { dims: 2 });
    g.advance(10);
    expect(g.entries).toHaveLength(1);
    g.lineBuffers(buffers, { dims: 2 });
    expect(g.entries).toHaveLength(2);
    g.lineBuffers({ colors: new Float32Array(8), vertices: new Float32Array(4) }, { dims: 2 });
    expect(g.entries).toHaveLength(2);
  });

  it('drops an entry whose duration is not a number at the next advance', () => {
    const g = new Gizmos({ enabled: true });
    g.line(A, B, { durationMs: Number.NaN });
    g.advance(16);
    expect(g.entries).toHaveLength(0);
  });

  it('notes no group while disabled', () => {
    const g = new Gizmos({ enabled: false });
    g.line(A, B, { group: 'ai' });
    g.polyline([A, B], false, { group: 'ai' });
    expect(g.groups()).toEqual([]);
  });

  it('does not warn in a production build', () => {
    vi.stubEnv('DEV', false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const g = new Gizmos({ enabled: true });
    for (let i = 0; i < MAX_GIZMO_ENTRIES + 1; i++) g.point(A);
    expect(warn).not.toHaveBeenCalled();
  });

  it('stops recording raw buffers at the segment cap and warns once', () => {
    vi.stubEnv('DEV', true);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const g = new Gizmos({ enabled: true });
    const segments = MAX_GIZMO_RAW_SEGMENTS / 2;
    const buffers = { colors: new Float32Array(segments * 2 * 4), vertices: new Float32Array(segments * 2 * 2) };
    g.lineBuffers(buffers, { dims: 2 });
    g.lineBuffers(buffers, { dims: 2 });
    g.lineBuffers(buffers, { dims: 2 });
    expect(g.entries).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    g.advance(16);
    g.lineBuffers(buffers, { dims: 2 });
    expect(g.entries).toHaveLength(1);
  });
});

describe('gizmos line buffers (AC6)', () => {
  it('keeps its own copy of the buffers it is given', () => {
    const g = new Gizmos({ enabled: true });
    const vertices = new Float32Array([0, 0, 10, 0]);
    const colors = new Float32Array([1, 0, 0, 1, 0, 1, 0, 1]);
    g.lineBuffers({ colors, vertices }, { dims: 2 });
    vertices.fill(-1);
    colors.fill(0);
    const out = g.toLineBuffers(2);
    expect([...out.vertices]).toEqual([0, 0, 10, 0]);
    expect([...out.colors]).toEqual([1, 0, 0, 1, 0, 1, 0, 1]);
  });

  it('rejects buffers whose lengths do not match', () => {
    const g = new Gizmos({ enabled: true });
    expect(() => g.lineBuffers({ colors: [], vertices: [0, 0, 1] }, { dims: 2 })).toThrow(/whole number of segments/);
    expect(() => g.lineBuffers({ colors: [], vertices: [0, 0, 1, 1] }, { dims: 2 })).toThrow(/colour floats/);
  });

  it('honours the group of the call', () => {
    const g = new Gizmos({ enabled: true });
    g.setGroupEnabled('physics', false);
    g.lineBuffers({ colors: new Float32Array(8), vertices: new Float32Array(4) }, { dims: 2, group: 'physics' });
    expect(g.entries).toHaveLength(0);
  });

  const segmentCount = (g: Gizmos, dims: 2 | 3): number => g.toLineBuffers(dims).vertices.length / dims / 2;

  it('returns four colour floats per vertex', () => {
    const g = new Gizmos({ enabled: true });
    g.line(A, B, { color: '#f00' });
    const out = g.toLineBuffers(2);
    expect(out.vertices).toHaveLength(4);
    expect([...out.colors]).toEqual([1, 0, 0, 1, 1, 0, 0, 1]);
  });

  it('draws circles, spheres and capsules as 32-segment loops', () => {
    const g = new Gizmos({ enabled: true });
    g.circle(A, 1);
    expect(segmentCount(g, 2)).toBe(32);
    g.clear();
    g.capsule(A, B, 1);
    expect(segmentCount(g, 2)).toBe(32);
    g.clear();
    g.sphere3({ x: 0, y: 0, z: 0 }, 1);
    expect(segmentCount(g, 3)).toBe(96);
  });

  it('puts every circle vertex on the circle, and the capsule outline within reach of its axis', () => {
    const g = new Gizmos({ enabled: true });
    g.circle({ x: 5, y: 7 }, 2);
    const v = g.toLineBuffers(2).vertices;
    for (let i = 0; i < v.length; i += 2)
      expect(Math.hypot(v[i]! - 5, v[i + 1]! - 7)).toBeCloseTo(2, 4);
    g.clear();
    g.capsule({ x: 0, y: 0 }, { x: 10, y: 0 }, 1);
    const c = g.toLineBuffers(2).vertices;
    for (let i = 0; i < c.length; i += 2) {
      const dx = Math.max(0, -c[i]!, c[i]! - 10);
      expect(Math.hypot(dx, c[i + 1]!)).toBeCloseTo(1, 4);
    }
  });

  it('draws an arc of more than a full turn as one loop', () => {
    const g = new Gizmos({ enabled: true });
    g.arc(A, 1, 0, Math.PI * 10);
    expect(g.toLineBuffers(2).vertices.length / 4).toBe(32);
  });

  it('draws an arc over its sweep only', () => {
    const g = new Gizmos({ enabled: true });
    g.arc(A, 1, 0, Math.PI / 2);
    const v = g.toLineBuffers(2).vertices;
    expect(v.length / 4).toBe(8);
    expect(v[0]).toBeCloseTo(1, 5);
    expect(v[1]).toBeCloseTo(0, 5);
    expect(v[v.length - 2]).toBeCloseTo(0, 5);
    expect(v[v.length - 1]).toBeCloseTo(1, 5);
  });

  it('puts a 2D shape at z = 0 in 3 dimensions and drops z of a 3D one in 2', () => {
    const g = new Gizmos({ enabled: true });
    g.line(A, B);
    expect([...g.toLineBuffers(3).vertices]).toEqual([0, 0, 0, 3, 4, 0]);
    g.clear();
    g.line3({ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 });
    expect([...g.toLineBuffers(2).vertices]).toEqual([1, 2, 4, 5]);
    expect([...g.toLineBuffers(3).vertices]).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('leaves text out', () => {
    const g = new Gizmos({ enabled: true });
    g.text(A, 'hello');
    expect(g.toLineBuffers(2).vertices).toHaveLength(0);
  });

  it('expands the other shapes into segments', () => {
    const g = new Gizmos({ enabled: true });
    g.rect({ h: 1, w: 1, x: 0, y: 0 });
    expect(segmentCount(g, 2)).toBe(4);
    g.clear();
    g.box3({ center: { x: 0, y: 0, z: 0 }, half: { x: 1, y: 1, z: 1 } });
    expect(segmentCount(g, 3)).toBe(12);
    g.clear();
    g.polyline([A, B, { x: 6, y: 0 }]);
    expect(segmentCount(g, 2)).toBe(2);
    g.clear();
    g.polyline([A, B, { x: 6, y: 0 }], true);
    expect(segmentCount(g, 2)).toBe(3);
    g.clear();
    g.grid(A, 2, 3, 10);
    expect(segmentCount(g, 2)).toBe(3 + 4);
    g.clear();
    g.arrow(A, B);
    expect(segmentCount(g, 2)).toBe(3);
    g.clear();
    g.arrow3({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 5 });
    expect(segmentCount(g, 3)).toBe(5);
    g.clear();
    g.point(A);
    expect(segmentCount(g, 2)).toBe(2);
    g.clear();
    g.point3({ x: 0, y: 0, z: 0 });
    expect(segmentCount(g, 3)).toBe(3);
    g.clear();
    g.axes(A, 2);
    g.axes3({ x: 0, y: 0, z: 0 }, 2);
    expect(g.entries).toHaveLength(5);
  });
});
