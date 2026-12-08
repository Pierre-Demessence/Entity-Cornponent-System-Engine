import type { TextStyleFontWeight, TextStyleOptions } from 'pixi.js';

import type { PolygonPoint, Renderable } from '#modules/render-canvas2d/index';
import type { SceneGraphRendererOptions } from '#modules/render-scene-graph/index';
import type { Position } from '#modules/transform/index';
import type { PixiTextureSource } from './texture-source';

import { Container, Graphics, Sprite, Text } from 'pixi.js';

import { RenderableDef } from '#modules/render-canvas2d/index';
import { PositionDef } from '#modules/transform/index';

import { alignAnchor, baselineAnchor, parseFont } from './font';
import { parseTint } from './tint';

/** What the pass remembers about one entity's wrapper between frames. */
interface DrawState {
  /** The wrapper's one drawable, or `undefined` when the renderable draws nothing. */
  child: Container | undefined;
  /** A sprite whose frame did not resolve is tried again each frame, since the atlas may load later. */
  pending: boolean;
  /** The renderable's fields as last drawn; `points` of a polygon is flattened to `[x0, y0, x1, y1, ...]`. */
  snapshot: Record<string, unknown> | undefined;
}

type Blend = Container['blendMode'];

/** Canvas `globalCompositeOperation` values with a PixiJS blend mode; anything else draws normally. */
const BLEND_MODES = new Map<string, Blend>([
  ['lighter', 'add'],
  ['multiply', 'multiply'],
  ['screen', 'screen'],
  ['source-over', 'normal'],
]);

function blendFor(mode: string | undefined): Blend {
  if (mode === undefined)
    return 'inherit';
  return BLEND_MODES.get(mode) ?? 'normal';
}

function flatten(points: readonly PolygonPoint[]): number[] {
  const flat: number[] = Array.from({ length: points.length * 2 });
  for (let i = 0; i < points.length; i++) {
    flat[i * 2] = points[i]!.x;
    flat[i * 2 + 1] = points[i]!.y;
  }
  return flat;
}

function snapshotOf(r: Renderable): Record<string, unknown> {
  const snapshot: Record<string, unknown> = { ...r };
  if (r.kind === 'polygon')
    snapshot.points = flatten(r.points);
  return snapshot;
}

function samePoints(flat: unknown, points: readonly PolygonPoint[]): boolean {
  if (!Array.isArray(flat) || flat.length !== points.length * 2)
    return false;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (flat[i * 2] !== p.x || flat[i * 2 + 1] !== p.y)
      return false;
  }
  return true;
}

/** Whether `r` differs from what was last drawn, by field, so an edit made in place through `get` is seen. */
function changed(snapshot: Record<string, unknown>, r: Renderable): boolean {
  const current = r as unknown as Record<string, unknown>;
  for (const key in current) {
    if (key === 'points' && r.kind === 'polygon') {
      if (!samePoints(snapshot.points, r.points))
        return true;
    }
    else if (current[key] !== snapshot[key]) {
      return true;
    }
  }
  for (const key in snapshot) {
    if (snapshot[key] !== undefined && !(key in current))
      return true;
  }
  return false;
}

/**
 * `value` if PixiJS can read it, else throws. PixiJS's shared colour parser only throws the first time it sees an
 * unreadable string and accepts the same one silently afterwards, so each colour is checked on a fresh `Color`.
 */
function readable(value: string): string {
  if (parseTint(value) === undefined)
    throw new Error(`unreadable colour "${value}"`);
  return value;
}

function drawShape(g: Graphics, r: Renderable & { kind: 'circle' | 'polygon' | 'rect' }): boolean {
  if (r.fill === undefined && r.stroke === undefined)
    return false;
  if (r.kind === 'rect') {
    const centered = r.anchor === 'center';
    g.rect(centered ? -r.w / 2 : 0, centered ? -r.h / 2 : 0, r.w, r.h);
  }
  else if (r.kind === 'circle') {
    const offset = r.anchor === 'top-left' ? r.radius : 0;
    g.circle(offset, offset, r.radius);
  }
  else {
    // A single point has no outline or area.
    if (r.points.length < 2)
      return false;
    g.poly(flatten(r.points), r.closed);
  }
  if (r.fill !== undefined)
    g.fill(readable(r.fill));
  if (r.stroke !== undefined)
    g.stroke({ color: readable(r.stroke), width: r.lineWidth ?? 1 });
  return true;
}

/**
 * The built-in pass: one wrapper `Container` per entity carrying
 * `PositionDef + RenderableDef`. Shared sync moves the wrapper; its one child
 * (`Graphics`, `Text` or `Sprite`, none when the renderable draws nothing) is
 * redrawn whenever a field of the renderable differs from what was last drawn.
 */
export function renderablePassOptions(
  textures: PixiTextureSource | undefined,
): SceneGraphRendererOptions<Container, [Position, Renderable]> {
  const states = new WeakMap<Container, DrawState>();
  const warned = new Set<string>();
  /** The object the current `build` made rather than reused, so `redraw` can release it if `build` throws. */
  const made: { created: Container | undefined } = { created: undefined };

  function acquire<T extends Container>(existing: Container | undefined, Class: new () => T): T {
    if (existing instanceof Class)
      return existing;
    const object = new Class();
    made.created = object;
    return object;
  }

  /** A problem with one renderable is shown once in development and then draws nothing; it never throws mid-frame. */
  function warnOnce(message: string): void {
    if (import.meta.env.DEV && !warned.has(message)) {
      warned.add(message);
      console.warn(`[render-pixi] ${message}`);
    }
  }

  function discardCreated(): void {
    made.created?.destroy();
  }

  function buildText(r: Renderable & { kind: 'text' }, existing: Container | undefined): Container | undefined {
    if (r.fill === undefined && r.stroke === undefined)
      return undefined;
    const font = parseFont(r.font);
    if (font === undefined) {
      warnOnce(`unsupported font "${r.font}" (expected "[italic] [bold|<weight>] <n>px <family>"); the text is not drawn`);
      return undefined;
    }
    const strokeWidth = r.stroke === undefined ? 0 : r.lineWidth ?? 1;
    const style: TextStyleOptions = {
      // A stroke-only text still needs a fill for PixiJS to draw the outline over.
      fill: r.fill === undefined ? { alpha: 0, color: 0xFFFFFF } : readable(r.fill),
      fontFamily: font.family,
      fontSize: font.size,
      fontStyle: font.style,
      fontWeight: (font.weight ?? 'normal') as TextStyleFontWeight,
      stroke: r.stroke === undefined ? undefined : { color: readable(r.stroke), width: strokeWidth },
    };
    const text = acquire(existing, Text);
    text.text = r.text;
    text.style = style;
    text.anchor.set(alignAnchor(r.align), baselineAnchor(r.baseline, text, strokeWidth));
    return text;
  }

  function buildSprite(r: Renderable & { kind: 'sprite' }, existing: Container | undefined, state: DrawState): Container | undefined {
    const texture = textures?.getTexture(r.atlas, r.frame);
    if (!texture) {
      state.pending = true;
      return undefined;
    }
    const sprite = acquire(existing, Sprite);
    sprite.texture = texture;
    // Canvas2D mirrors the content of a flipped sprite inside the rectangle it would fill unflipped: around the
    // centre for a centred sprite, and for a top-left one in [x, x + dw] x [y, y + dh], not on the other side of the
    // position. A negative scale does that once the anchor is on the far edge of the flipped axis.
    const centered = (r.anchor ?? 'center') === 'center';
    sprite.anchor.set(centered ? 0.5 : r.flipH === true ? 1 : 0, centered ? 0.5 : r.flipV === true ? 1 : 0);
    const w = texture.width;
    const h = texture.height;
    sprite.scale.set(
      (r.flipH === true ? -1 : 1) * (w > 0 ? (r.dw ?? w) / w : 1),
      (r.flipV === true ? -1 : 1) * (h > 0 ? (r.dh ?? h) / h : 1),
    );
    return sprite;
  }

  function build(r: Renderable, existing: Container | undefined, state: DrawState): Container | undefined {
    if (r.kind === 'text')
      return buildText(r, existing);
    if (r.kind === 'sprite')
      return buildSprite(r, existing, state);
    const g = acquire(existing, Graphics).clear();
    if (drawShape(g, r))
      return g;
    if (g !== existing)
      g.destroy();
    return undefined;
  }

  function redraw(wrapper: Container, state: DrawState, r: Renderable): void {
    state.snapshot = snapshotOf(r);
    state.pending = false;
    wrapper.blendMode = blendFor(r.blendMode);
    let next: Container | undefined;
    made.created = undefined;
    try {
      next = build(r, state.child, state);
    }
    catch (error) {
      discardCreated();
      warnOnce(`could not draw a ${r.kind} renderable: ${error instanceof Error ? error.message : String(error)}`);
    }
    made.created = undefined;
    if (next === state.child)
      return;
    if (state.child !== undefined) {
      wrapper.removeChild(state.child);
      state.child.destroy();
    }
    state.child = next;
    if (next !== undefined)
      wrapper.addChild(next);
  }

  return {
    select: world => world.query(PositionDef, RenderableDef),
    create: () => {
      const wrapper = new Container();
      states.set(wrapper, { child: undefined, pending: false, snapshot: undefined });
      return wrapper;
    },
    // The renderer then destroys the wrapper with `children: true`, which would leave a Graphics' own context alive.
    remove: (wrapper) => {
      const state = states.get(wrapper);
      if (state?.child === undefined)
        return;
      wrapper.removeChild(state.child);
      state.child.destroy();
      state.child = undefined;
    },
    sync: (wrapper, [, , renderable]) => {
      const state = states.get(wrapper);
      if (state === undefined)
        return;
      if (state.pending || state.snapshot === undefined || changed(state.snapshot, renderable))
        redraw(wrapper, state, renderable);
    },
  };
}
