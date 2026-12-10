import type { Vec2, Vec3 } from '../math';
import type { Rgba } from './color';

import { parseColor } from './color';
import { buildLineBuffers } from './line-buffers';

/** Most entries a {@link Gizmos} holds; a call past it records nothing. */
export const MAX_GIZMO_ENTRIES = 20_000;
/** Most raw segments the `lineBuffers` entries of a {@link Gizmos} hold together. */
export const MAX_GIZMO_RAW_SEGMENTS = 200_000;

const DEFAULT_COLOR = '#00ff66';
const DEFAULT_GROUP = 'default';
const DEFAULT_POINT_SIZE = 4;
const ARROW_HEAD_RATIO = 0.2;
const AXIS_COLORS = { x: '#ff4444', y: '#44ff44', z: '#4488ff' } as const;

/** Options every {@link Gizmos} call takes last. */
export interface GizmoStyle {
  /** CSS hex colour (`#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`). Default `#00ff66`. */
  color?: string;
  /** How long the shape stays, in ms. Omitted: it is drawn until the next {@link Gizmos.advance}. */
  durationMs?: number;
  /** Group the shape belongs to, switched on and off with {@link Gizmos.setGroupEnabled}. Default `'default'`. */
  group?: string;
}

/** Construction options for {@link Gizmos}. */
export interface GizmosOptions {
  /** Whether calls record. Default: on in a development build, off in a production one. */
  enabled?: boolean;
}

/** Options of {@link Gizmos.lineBuffers}: the buffers' dimension, plus the common style (its `color` is unused, the buffers carry their own). */
export interface LineBufferOptions extends GizmoStyle {
  /** Floats per vertex in `vertices`: 2 or 3. */
  dims: 2 | 3;
}

/** Line-list buffers: every two vertices make one segment, `colors` holds RGBA floats 0–1 per vertex. */
export interface LineBuffers {
  colors: ArrayLike<number>;
  vertices: ArrayLike<number>;
}

/** The buffers {@link Gizmos.toLineBuffers} returns. */
export interface GizmoLineBuffers {
  /** RGBA floats 0–1, four per vertex. */
  colors: Float32Array;
  /** `dims` floats per vertex; every two vertices make one segment. */
  vertices: Float32Array;
}

interface EntryBase {
  /** ms the entry has been alive; maintained by {@link Gizmos.advance}. */
  age: number;
  readonly color: Rgba;
  readonly durationMs: number | undefined;
  readonly group: string;
}

/** A recorded shape. {@link drawGizmos} and {@link Gizmos.toLineBuffers} read these. */
export type GizmoEntry
  = | (EntryBase & { readonly kind: 'arc'; readonly end: number; readonly radius: number; readonly start: number; readonly x: number; readonly y: number })
    | (EntryBase & { readonly kind: 'box3'; readonly cx: number; readonly cy: number; readonly cz: number; readonly hx: number; readonly hy: number; readonly hz: number })
    | (EntryBase & { readonly kind: 'capsule'; readonly ax: number; readonly ay: number; readonly bx: number; readonly by: number; readonly radius: number })
    | (EntryBase & { readonly kind: 'circle'; readonly radius: number; readonly x: number; readonly y: number })
    | (EntryBase & { readonly kind: 'grid'; readonly cell: number; readonly cols: number; readonly rows: number; readonly x: number; readonly y: number })
    | (EntryBase & { readonly kind: 'line'; readonly ax: number; readonly ay: number; readonly bx: number; readonly by: number; readonly head: number })
    | (EntryBase & { readonly kind: 'line3'; readonly ax: number; readonly ay: number; readonly az: number; readonly bx: number; readonly by: number; readonly bz: number; readonly head: number })
    | (EntryBase & { readonly kind: 'point'; readonly size: number; readonly x: number; readonly y: number })
    | (EntryBase & { readonly kind: 'point3'; readonly size: number; readonly x: number; readonly y: number; readonly z: number })
    | (EntryBase & { readonly kind: 'polyline'; readonly closed: boolean; readonly points: readonly number[] })
    | (EntryBase & { readonly kind: 'raw'; readonly colors: Float32Array; readonly dims: 2 | 3; readonly vertices: Float32Array })
    | (EntryBase & { readonly kind: 'rect'; readonly h: number; readonly w: number; readonly x: number; readonly y: number })
    | (EntryBase & { readonly kind: 'sphere3'; readonly radius: number; readonly x: number; readonly y: number; readonly z: number })
    | (EntryBase & { readonly kind: 'text'; readonly text: string; readonly x: number; readonly y: number });

/** The part of a {@link GizmoEntry} a call supplies; the style fields are added when it is recorded. */
type EntryShape = GizmoEntry extends infer E ? E extends GizmoEntry ? Omit<E, keyof EntryBase> : never : never;

/** An axis-aligned 2D box: top-left `x` / `y`, width `w`, height `h`. */
export interface GizmoRect { h: number; w: number; x: number; y: number }

/** An axis-aligned 3D box: centre plus half extents. */
export interface GizmoBox3 { center: Vec3; half: Vec3 }

/**
 * Debug shapes recorded now and drawn later. A game calls `line`, `circle`,
 * `rect`… from its systems, draws the recorded {@link Gizmos.entries} each
 * frame with {@link drawGizmos} (Canvas2D) or hands them to its own renderer
 * with {@link Gizmos.toLineBuffers}, and calls {@link Gizmos.advance} once per
 * frame to drop the ones whose time is up.
 *
 * A shape recorded without `durationMs` lasts from the call to the next
 * `advance`, so it can be drawn any number of times in between. Nothing is
 * recorded while `enabled` is `false` or the call's group is switched off, and
 * `lineBuffers` and `polyline` then copy nothing.
 */
export class Gizmos {
  /** Whether calls record. Switching it off does not drop what is recorded: call {@link Gizmos.clear}. */
  enabled: boolean;
  private entryList: GizmoEntry[] = [];
  private readonly groupsOff = new Set<string>();
  private readonly groupsSeen = new Set<string>();
  private rawSegments = 0;
  private warnedFull = false;

  constructor(options: GizmosOptions = {}) {
    this.enabled = options.enabled ?? import.meta.env.DEV;
  }

  /** Whether a shape in `group` can be recorded now; the checks come before any work on the shape, so a refused call copies nothing. */
  private accepts(group: string): boolean {
    if (!this.enabled)
      return false;
    this.noteGroup(group);
    if (this.groupsOff.has(group))
      return false;
    if (this.entryList.length >= MAX_GIZMO_ENTRIES) {
      this.warnFull(`${MAX_GIZMO_ENTRIES} entries`);
      return false;
    }
    return true;
  }

  /** Record `shape` in the style's group when {@link accepts} allows it. */
  private add(style: GizmoStyle | undefined, shape: EntryShape): void {
    const group = style?.group ?? DEFAULT_GROUP;
    if (this.accepts(group))
      this.record(style, group, shape);
  }

  /** Drop shapes without a `durationMs`, and age the rest by `dtMs`, dropping each once its duration has elapsed. Call once per frame, before the frame's calls. */
  advance(dtMs: number): void {
    const kept: GizmoEntry[] = [];
    let rawSegments = 0;
    for (const entry of this.entryList) {
      if (entry.durationMs === undefined)
        continue;
      entry.age += dtMs;
      if (!(entry.age < entry.durationMs))
        continue;
      kept.push(entry);
      if (entry.kind === 'raw')
        rawSegments += entry.vertices.length / entry.dims / 2;
    }
    this.entryList = kept;
    this.rawSegments = rawSegments;
  }

  /** Draw an arc of a circle around `center`, from angle `start` to `end` in radians, measured from +x toward +y. */
  arc(center: Vec2, radius: number, start: number, end: number, style?: GizmoStyle): void {
    this.add(style, { end, kind: 'arc', radius, start, x: center.x, y: center.y });
  }

  /** Draw a line with a head at `b`, whose size is a fifth of the line's length. */
  arrow(a: Vec2, b: Vec2, style?: GizmoStyle): void {
    this.add(style, { ax: a.x, ay: a.y, bx: b.x, by: b.y, head: ARROW_HEAD_RATIO * Math.hypot(b.x - a.x, b.y - a.y), kind: 'line' });
  }

  /** The 3D version of {@link Gizmos.arrow}. */
  arrow3(a: Vec3, b: Vec3, style?: GizmoStyle): void {
    this.add(style, {
      ax: a.x,
      ay: a.y,
      az: a.z,
      bx: b.x,
      by: b.y,
      bz: b.z,
      head: ARROW_HEAD_RATIO * Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z),
      kind: 'line3',
    });
  }

  /** Draw two arrows from `origin`, along +x (red) and +y (green), `size` long, turned by `rotation` radians. `style.color` is ignored. */
  axes(origin: Vec2, size = 1, rotation = 0, style?: GizmoStyle): void {
    const cos = Math.cos(rotation) * size;
    const sin = Math.sin(rotation) * size;
    const tip = (dx: number, dy: number): Vec2 => ({ x: origin.x + dx, y: origin.y + dy });
    this.arrow(origin, tip(cos, sin), { ...style, color: AXIS_COLORS.x });
    this.arrow(origin, tip(-sin, cos), { ...style, color: AXIS_COLORS.y });
  }

  /** Draw three arrows from `origin`, along +x (red), +y (green) and +z (blue), `size` long. `style.color` is ignored. */
  axes3(origin: Vec3, size = 1, style?: GizmoStyle): void {
    this.arrow3(origin, { x: origin.x + size, y: origin.y, z: origin.z }, { ...style, color: AXIS_COLORS.x });
    this.arrow3(origin, { x: origin.x, y: origin.y + size, z: origin.z }, { ...style, color: AXIS_COLORS.y });
    this.arrow3(origin, { x: origin.x, y: origin.y, z: origin.z + size }, { ...style, color: AXIS_COLORS.z });
  }

  /** Draw the 12 edges of a box. A canvas drawer skips it; {@link Gizmos.toLineBuffers} includes it. */
  box3(box: GizmoBox3, style?: GizmoStyle): void {
    this.add(style, {
      cx: box.center.x,
      cy: box.center.y,
      cz: box.center.z,
      hx: box.half.x,
      hy: box.half.y,
      hz: box.half.z,
      kind: 'box3',
    });
  }

  /** Draw the outline of a pill: the points within `radius` of the segment `a`–`b`. */
  capsule(a: Vec2, b: Vec2, radius: number, style?: GizmoStyle): void {
    this.add(style, { ax: a.x, ay: a.y, bx: b.x, by: b.y, kind: 'capsule', radius });
  }

  /** Draw the outline of a circle around `center`. */
  circle(center: Vec2, radius: number, style?: GizmoStyle): void {
    this.add(style, { kind: 'circle', radius, x: center.x, y: center.y });
  }

  /** Drop every recorded shape. */
  clear(): void {
    this.entryList = [];
    this.rawSegments = 0;
  }

  /** The recorded shapes, in call order. The array is replaced by `advance` and `clear`, so read it again each frame. */
  get entries(): readonly GizmoEntry[] {
    return this.entryList;
  }

  /** Draw `cols` × `rows` cells of `cell` units with the top-left corner at `origin`. */
  grid(origin: Vec2, cols: number, rows: number, cell: number, style?: GizmoStyle): void {
    this.add(style, { cell, cols, kind: 'grid', rows, x: origin.x, y: origin.y });
  }

  /** Every group a call has recorded into or that was switched with {@link Gizmos.setGroupEnabled}, in the order first seen. */
  groups(): string[] {
    return [...this.groupsSeen];
  }

  /** Whether a call in `group` records: `enabled` is on and the group is not switched off. */
  isGroupEnabled(group: string): boolean {
    return this.enabled && !this.groupsOff.has(group);
  }

  /** Draw a line from `a` to `b`. */
  line(a: Vec2, b: Vec2, style?: GizmoStyle): void {
    this.add(style, { ax: a.x, ay: a.y, bx: b.x, by: b.y, head: 0, kind: 'line' });
  }

  /** The 3D version of {@link Gizmos.line}. */
  line3(a: Vec3, b: Vec3, style?: GizmoStyle): void {
    this.add(style, { ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, head: 0, kind: 'line3' });
  }

  /**
   * Record line-list buffers as one shape; the buffers are copied. `vertices`
   * holds `options.dims` floats per vertex and `colors` four RGBA floats 0–1
   * per vertex; every two vertices make one segment. Rapier's
   * `world.debugRender()` returns buffers of this layout. Throws when the
   * lengths do not match.
   */
  lineBuffers(buffers: LineBuffers, options: LineBufferOptions): void {
    const { dims } = options;
    const points = buffers.vertices.length / dims;
    if (!Number.isInteger(points) || points % 2 !== 0)
      throw new Error(`Gizmo line buffers: ${buffers.vertices.length} floats is not a whole number of segments of ${dims}-float vertices`);
    if (buffers.colors.length !== points * 4)
      throw new Error(`Gizmo line buffers: expected ${points * 4} colour floats for ${points} vertices, got ${buffers.colors.length}`);
    const group = options.group ?? DEFAULT_GROUP;
    if (!this.accepts(group))
      return;
    const segments = points / 2;
    if (this.rawSegments + segments > MAX_GIZMO_RAW_SEGMENTS) {
      this.warnFull(`${MAX_GIZMO_RAW_SEGMENTS} raw segments`);
      return;
    }
    this.record(options, group, { colors: Float32Array.from(buffers.colors), dims, kind: 'raw', vertices: Float32Array.from(buffers.vertices) });
    this.rawSegments += segments;
  }

  private noteGroup(group: string): void {
    this.groupsSeen.add(group);
  }

  /** Draw a filled square marker `size` base units wide (canvas pixels when the context is unscaled), whatever the zoom. */
  point(p: Vec2, size = DEFAULT_POINT_SIZE, style?: GizmoStyle): void {
    this.add(style, { kind: 'point', size, x: p.x, y: p.y });
  }

  /** The 3D version of {@link Gizmos.point}. A canvas drawer skips it; in {@link Gizmos.toLineBuffers} it is a cross whose arms are `size` world units wide. */
  point3(p: Vec3, size = DEFAULT_POINT_SIZE, style?: GizmoStyle): void {
    this.add(style, { kind: 'point3', size, x: p.x, y: p.y, z: p.z });
  }

  /** Draw a path through `points`, closed back to the first when `closed`. */
  polyline(points: readonly Vec2[], closed = false, style?: GizmoStyle): void {
    const group = style?.group ?? DEFAULT_GROUP;
    if (!this.accepts(group))
      return;
    const flat: number[] = [];
    for (const p of points) flat.push(p.x, p.y);
    this.record(style, group, { closed, kind: 'polyline', points: flat });
  }

  /** Draw a line from `origin` along `direction`, as long as the direction is. */
  ray(origin: Vec2, direction: Vec2, style?: GizmoStyle): void {
    this.line(origin, { x: origin.x + direction.x, y: origin.y + direction.y }, style);
  }

  /** The 3D version of {@link Gizmos.ray}. */
  ray3(origin: Vec3, direction: Vec3, style?: GizmoStyle): void {
    this.line3(origin, { x: origin.x + direction.x, y: origin.y + direction.y, z: origin.z + direction.z }, style);
  }

  private record(style: GizmoStyle | undefined, group: string, shape: EntryShape): void {
    this.entryList.push({ ...shape, age: 0, color: parseColor(style?.color ?? DEFAULT_COLOR), durationMs: style?.durationMs, group } as GizmoEntry);
  }

  /** Draw the outline of a box. */
  rect(box: GizmoRect, style?: GizmoStyle): void {
    this.add(style, { h: box.h, kind: 'rect', w: box.w, x: box.x, y: box.y });
  }

  /** Switch a group on or off. Calls in a group that is off record nothing; what it already recorded stays until it expires. */
  setGroupEnabled(group: string, enabled: boolean): void {
    this.noteGroup(group);
    if (enabled)
      this.groupsOff.delete(group);
    else
      this.groupsOff.add(group);
  }

  /** Draw the outline of a sphere as three circles. A canvas drawer skips it; {@link Gizmos.toLineBuffers} includes it. */
  sphere3(center: Vec3, radius: number, style?: GizmoStyle): void {
    this.add(style, { kind: 'sphere3', radius, x: center.x, y: center.y, z: center.z });
  }

  /** Draw `text` at `p` in the context's base units, whatever the zoom. A line-buffer consumer cannot show it, so {@link Gizmos.toLineBuffers} leaves it out. */
  text(p: Vec2, text: string, style?: GizmoStyle): void {
    this.add(style, { kind: 'text', text, x: p.x, y: p.y });
  }

  /**
   * Every recorded shape as line-list buffers, for a renderer that draws
   * lines (three.js `LineSegments`, a Pixi `Graphics`). Circles, arcs,
   * capsules and spheres become 32-segment outlines. In 2 dimensions a 3D
   * shape loses its z; in 3 a 2D shape sits at z = 0.
   */
  toLineBuffers(dims: 2 | 3): GizmoLineBuffers {
    return buildLineBuffers(this.entryList, dims);
  }

  private warnFull(limit: string): void {
    if (this.warnedFull || !import.meta.env.DEV)
      return;
    this.warnedFull = true;
    console.warn(`[ecs/debug] Gizmos holds ${limit}; further shapes are dropped until \`advance\` or \`clear\` makes room.`);
  }
}
