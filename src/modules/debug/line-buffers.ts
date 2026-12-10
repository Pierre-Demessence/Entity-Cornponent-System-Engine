import type { GizmoEntry, GizmoLineBuffers } from './gizmos';

const LOOP_SEGMENTS = 32;
const HALF_LOOP_POINTS = LOOP_SEGMENTS / 2;
const HEAD_COS = Math.cos(Math.PI / 6);
const HEAD_SIN = Math.sin(Math.PI / 6);
const TAU = Math.PI * 2;

/** Collects vertices and colours while the shapes are expanded into segments. */
class Sink {
  readonly colors: number[] = [];
  private readonly dims: 2 | 3;

  readonly vertices: number[] = [];

  constructor(dims: 2 | 3) {
    this.dims = dims;
  }

  /** Append one vertex; `z` is dropped in 2 dimensions. */
  vertex(x: number, y: number, z: number, r: number, g: number, b: number, a: number): void {
    this.vertices.push(x, y);
    if (this.dims === 3)
      this.vertices.push(z);
    this.colors.push(r, g, b, a);
  }
}

type Color = readonly [number, number, number, number];

function segment(
  sink: Sink,
  c: Color,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
): void {
  sink.vertex(x0, y0, z0, c[0], c[1], c[2], c[3]);
  sink.vertex(x1, y1, z1, c[0], c[1], c[2], c[3]);
}

/** Segments joining `count` consecutive points given by `at`, plus one back to the first when `closed`. */
function loop(sink: Sink, c: Color, count: number, at: (i: number) => readonly [number, number, number], closed: boolean): void {
  const last = closed ? count : count - 1;
  for (let i = 0; i < last; i++) {
    const a = at(i);
    const b = at((i + 1) % count);
    segment(sink, c, a[0], a[1], a[2], b[0], b[1], b[2]);
  }
}

/** The wings of an arrow head at `b`, as two 2D segments. */
function head2(sink: Sink, c: Color, ax: number, ay: number, bx: number, by: number, head: number): void {
  const len = Math.hypot(bx - ax, by - ay);
  if (head <= 0 || len === 0)
    return;
  const ux = (bx - ax) / len;
  const uy = (by - ay) / len;
  for (const side of [-1, 1] as const) {
    const wx = bx - ux * HEAD_COS * head - uy * side * HEAD_SIN * head;
    const wy = by - uy * HEAD_COS * head + ux * side * HEAD_SIN * head;
    segment(sink, c, bx, by, 0, wx, wy, 0);
  }
}

/** The wings of an arrow head at `b`: four 3D segments in two perpendicular planes. */
function head3(sink: Sink, c: Color, a: readonly [number, number, number], b: readonly [number, number, number], head: number): void {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (head <= 0 || len === 0)
    return;
  const u: [number, number, number] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len, (b[2] - a[2]) / len];
  const helper: [number, number, number] = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const p1 = normalize(cross(u, helper));
  const p2 = cross(u, p1);
  for (const p of [p1, p2]) {
    for (const side of [-1, 1] as const) {
      segment(
        sink,
        c,
        b[0],
        b[1],
        b[2],
        b[0] - u[0] * HEAD_COS * head + p[0] * side * HEAD_SIN * head,
        b[1] - u[1] * HEAD_COS * head + p[1] * side * HEAD_SIN * head,
        b[2] - u[2] * HEAD_COS * head + p[2] * side * HEAD_SIN * head,
      );
    }
  }
}

function cross(a: readonly [number, number, number], b: readonly [number, number, number]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** A circle of `radius` around (cx, cy, cz) in the plane spanned by axes `u` and `v` (each 0 = x, 1 = y, 2 = z). */
function circleLoop(sink: Sink, c: Color, centre: readonly [number, number, number], radius: number, u: 0 | 1 | 2, v: 0 | 1 | 2): void {
  loop(sink, c, LOOP_SEGMENTS, (i) => {
    const angle = (i / LOOP_SEGMENTS) * TAU;
    const p: [number, number, number] = [centre[0], centre[1], centre[2]];
    p[u] += Math.cos(angle) * radius;
    p[v] += Math.sin(angle) * radius;
    return p;
  }, true);
}

function expand(sink: Sink, entry: GizmoEntry): void {
  const c = entry.color;
  switch (entry.kind) {
    case 'arc': {
      const sweep = Math.max(-TAU, Math.min(TAU, entry.end - entry.start));
      const count = Math.max(1, Math.ceil(LOOP_SEGMENTS * Math.abs(sweep) / TAU));
      loop(sink, c, count + 1, (i) => {
        const angle = entry.start + (sweep * i) / count;
        return [entry.x + Math.cos(angle) * entry.radius, entry.y + Math.sin(angle) * entry.radius, 0];
      }, false);
      return;
    }
    case 'box3': {
      const corner = (i: number): readonly [number, number, number] => [
        entry.cx + (i & 1 ? entry.hx : -entry.hx),
        entry.cy + (i & 2 ? entry.hy : -entry.hy),
        entry.cz + (i & 4 ? entry.hz : -entry.hz),
      ];
      for (let i = 0; i < 8; i++) {
        for (const bit of [1, 2, 4]) {
          if (i & bit)
            continue;
          const a = corner(i);
          const b = corner(i | bit);
          segment(sink, c, a[0], a[1], a[2], b[0], b[1], b[2]);
        }
      }
      return;
    }
    case 'capsule': {
      const axis = Math.atan2(entry.by - entry.ay, entry.bx - entry.ax);
      loop(sink, c, HALF_LOOP_POINTS * 2, (i) => {
        const atB = i < HALF_LOOP_POINTS;
        const t = atB ? i : i - HALF_LOOP_POINTS;
        const angle = axis + (atB ? -Math.PI / 2 : Math.PI / 2) + (Math.PI * t) / (HALF_LOOP_POINTS - 1);
        const cx = atB ? entry.bx : entry.ax;
        const cy = atB ? entry.by : entry.ay;
        return [cx + Math.cos(angle) * entry.radius, cy + Math.sin(angle) * entry.radius, 0];
      }, true);
      return;
    }
    case 'circle':
      circleLoop(sink, c, [entry.x, entry.y, 0], entry.radius, 0, 1);
      return;
    case 'grid': {
      const w = entry.cols * entry.cell;
      const h = entry.rows * entry.cell;
      for (let i = 0; i <= entry.cols; i++)
        segment(sink, c, entry.x + i * entry.cell, entry.y, 0, entry.x + i * entry.cell, entry.y + h, 0);
      for (let j = 0; j <= entry.rows; j++)
        segment(sink, c, entry.x, entry.y + j * entry.cell, 0, entry.x + w, entry.y + j * entry.cell, 0);
      return;
    }
    case 'line':
      segment(sink, c, entry.ax, entry.ay, 0, entry.bx, entry.by, 0);
      head2(sink, c, entry.ax, entry.ay, entry.bx, entry.by, entry.head);
      return;
    case 'line3': {
      segment(sink, c, entry.ax, entry.ay, entry.az, entry.bx, entry.by, entry.bz);
      head3(sink, c, [entry.ax, entry.ay, entry.az], [entry.bx, entry.by, entry.bz], entry.head);
      return;
    }
    case 'point': {
      const h = entry.size / 2;
      segment(sink, c, entry.x - h, entry.y, 0, entry.x + h, entry.y, 0);
      segment(sink, c, entry.x, entry.y - h, 0, entry.x, entry.y + h, 0);
      return;
    }
    case 'point3': {
      const h = entry.size / 2;
      segment(sink, c, entry.x - h, entry.y, entry.z, entry.x + h, entry.y, entry.z);
      segment(sink, c, entry.x, entry.y - h, entry.z, entry.x, entry.y + h, entry.z);
      segment(sink, c, entry.x, entry.y, entry.z - h, entry.x, entry.y, entry.z + h);
      return;
    }
    case 'polyline': {
      const count = entry.points.length / 2;
      loop(sink, c, count, i => [entry.points[i * 2]!, entry.points[i * 2 + 1]!, 0], entry.closed && count > 2);
      return;
    }
    case 'raw': {
      const points = entry.vertices.length / entry.dims;
      for (let i = 0; i < points; i++) {
        const o = i * entry.dims;
        sink.vertex(
          entry.vertices[o]!,
          entry.vertices[o + 1]!,
          entry.dims === 3 ? entry.vertices[o + 2]! : 0,
          entry.colors[i * 4]!,
          entry.colors[i * 4 + 1]!,
          entry.colors[i * 4 + 2]!,
          entry.colors[i * 4 + 3]!,
        );
      }
      return;
    }
    case 'rect':
      loop(sink, c, 4, i => [entry.x + (i === 1 || i === 2 ? entry.w : 0), entry.y + (i >= 2 ? entry.h : 0), 0], true);
      return;
    case 'sphere3': {
      const centre = [entry.x, entry.y, entry.z] as const;
      circleLoop(sink, c, centre, entry.radius, 0, 1);
      circleLoop(sink, c, centre, entry.radius, 0, 2);
      circleLoop(sink, c, centre, entry.radius, 1, 2);
      break;
    }
    case 'text':
      break;
  }
}

/** Expand `entries` into line-list buffers of `dims` floats per vertex. */
export function buildLineBuffers(entries: readonly GizmoEntry[], dims: 2 | 3): GizmoLineBuffers {
  const sink = new Sink(dims);
  for (const entry of entries) expand(sink, entry);
  return { colors: Float32Array.from(sink.colors), vertices: Float32Array.from(sink.vertices) };
}
