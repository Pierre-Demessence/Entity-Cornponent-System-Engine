import type { EntityId, Plugin, TagDef } from '@pierre/ecs';
import type { Renderable } from '@pierre/ecs/modules/render-canvas2d';

import { EcsWorld } from '@pierre/ecs';
import { OpacityDef, RenderableDef, RenderOrderDef, ScreenSpaceDef } from '@pierre/ecs/modules/render-canvas2d';
import { TintDef } from '@pierre/ecs/modules/render-pixi';
import { PositionDef, RotationDef, ScaleDef } from '@pierre/ecs/modules/transform';

export const WIDTH = 880;
export const HEIGHT = 540;

/** Atlas key for Kenney's tiny-dungeon `tilemap_packed.png` (12 x 11 tiles of 16 px). */
export const ATLAS = 'dungeon';
export const TILE = 16;
export const TILE_COUNT = 132;

// Entities for the custom passes carry a tag and a position, and no RenderableDef:
// Canvas 2D has nothing to draw for them, which is why those effects are Pixi only.
export const PanelTag: TagDef = { name: 'panel' };
export const LabelTag: TagDef = { name: 'bitmapLabel' };
export const FilterTag: TagDef = { name: 'filtered' };
export const MaskTag: TagDef = { name: 'masked' };
export const HighlightTag: TagDef = { name: 'highlight' };

const playgroundPlugin: Plugin = {
  name: 'render-pixi-playground',
  build(world) {
    world.registerComponent(PositionDef);
    world.registerComponent(RotationDef);
    world.registerComponent(ScaleDef);
    world.registerComponent(OpacityDef);
    world.registerComponent(RenderOrderDef);
    world.registerComponent(ScreenSpaceDef);
    world.registerComponent(RenderableDef);
    world.registerComponent(TintDef);
    for (const tag of [PanelTag, LabelTag, FilterTag, MaskTag, HighlightTag])
      world.registerTag(tag);
  },
};

/** One world for the shared scene and the 10,000-sprite mode, plus the names the hover label shows. */
export class PlaygroundWorld extends EcsWorld {
  /** Text of each bitmap label, read every frame. */
  readonly labels = new Map<EntityId, () => string>();
  readonly names = new Map<EntityId, string>();
  /** While set, `add` appends every entity it creates, so a group can be dropped later. */
  recording: EntityId[] | null = null;

  constructor() {
    super();
    this.use(playgroundPlugin);
  }
}

interface Part {
  name?: string;
  alpha?: number;
  angle?: number;
  order?: number;
  scale?: number;
  screen?: boolean;
  shape?: Renderable;
  tag?: TagDef;
  tint?: string;
  x: number;
  y: number;
}

export function add(world: PlaygroundWorld, part: Part): EntityId {
  const id = world.createEntity();
  world.recording?.push(id);
  world.getStore(PositionDef).set(id, { x: part.x, y: part.y });
  if (part.shape)
    world.getStore(RenderableDef).set(id, part.shape);
  if (part.angle !== undefined)
    world.getStore(RotationDef).set(id, { angle: part.angle });
  if (part.scale !== undefined)
    world.getStore(ScaleDef).set(id, { x: part.scale, y: part.scale });
  if (part.alpha !== undefined)
    world.getStore(OpacityDef).set(id, { value: part.alpha });
  if (part.order !== undefined)
    world.getStore(RenderOrderDef).set(id, { value: part.order });
  if (part.tint !== undefined)
    world.getStore(TintDef).set(id, { color: part.tint });
  if (part.screen)
    world.getStore(ScreenSpaceDef).set(id, { value: true });
  if (part.tag)
    world.getTag(part.tag).add(id);
  if (part.name)
    world.names.set(id, part.name);
  return id;
}

function caption(world: PlaygroundWorld, text: string, x: number, y: number, align: CanvasTextAlign = 'left'): void {
  add(world, {
    shape: { align, baseline: 'top', fill: '#8b93a6', font: '10px sans-serif', kind: 'text', text },
    x,
    y,
  });
}

/** A small marker on the point a shape is anchored to, so anchors can be compared by eye. */
function mark(world: PlaygroundWorld, x: number, y: number): void {
  add(world, { name: 'anchor mark', order: 50, shape: { anchor: 'center', fill: '#ff3df5', kind: 'circle', lineWidth: 1, radius: 3, stroke: '#000000' }, x, y });
}

function sprite(frame: number, extra: Partial<Extract<Renderable, { kind: 'sprite' }>> = {}): Renderable {
  return { atlas: ATLAS, frame: String(frame), kind: 'sprite', ...extra };
}

const FROM_TOP_LEFT = { anchor: 'top-left' } as const;
export const HERO = 84;
export const SWORD = 105;

/** The scene both renderers draw: shapes, anchors, text, order, blend and sprites. Returns the spinning entity. */
export function buildShared(world: PlaygroundWorld): EntityId {
  // Shapes.
  add(world, { name: 'rect', shape: { fill: '#3a7bd5', h: 44, kind: 'rect', lineWidth: 3, stroke: '#ffffff', w: 70, ...FROM_TOP_LEFT }, x: 20, y: 24 });
  mark(world, 20, 24);
  caption(world, 'rect', 20, 76);
  const spinner = add(world, { name: 'rotated rect', angle: 0, shape: { anchor: 'center', fill: '#e9a23b', h: 50, kind: 'rect', w: 50 }, x: 160, y: 46 });
  mark(world, 160, 46);
  caption(world, 'rotation', 160, 76, 'center');
  add(world, { name: 'circle', shape: { fill: '#5cb85c', kind: 'circle', lineWidth: 2, radius: 24, stroke: '#ffffff' }, x: 265, y: 46 });
  mark(world, 265, 46);
  caption(world, 'circle', 265, 76, 'center');
  add(world, { name: 'circle, top-left', shape: { kind: 'circle', lineWidth: 4, radius: 22, stroke: '#e0607e', ...FROM_TOP_LEFT }, x: 335, y: 24 });
  mark(world, 335, 24);
  caption(world, 'top-left', 335, 76);

  add(world, { name: 'triangle', shape: { closed: true, fill: '#d9534f', kind: 'polygon', lineWidth: 3, points: [{ x: 35, y: 0 }, { x: 70, y: 50 }, { x: 0, y: 50 }], stroke: '#ffffff' }, x: 20, y: 110 });
  mark(world, 20, 110);
  caption(world, 'polygon', 20, 170);
  add(world, { name: 'open polygon', shape: { closed: false, kind: 'polygon', lineWidth: 3, points: [{ x: 0, y: 50 }, { x: 20, y: 0 }, { x: 40, y: 50 }, { x: 60, y: 0 }, { x: 80, y: 50 }], stroke: '#f0ad4e' }, x: 125, y: 110 });
  mark(world, 125, 110);
  caption(world, 'open', 125, 170);
  const star = Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 === 0 ? 28 : 12;
    const a = -Math.PI / 2 + i * Math.PI / 5;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  });
  add(world, { name: 'star', shape: { closed: true, fill: '#c678dd', kind: 'polygon', points: star }, x: 265, y: 136 });
  mark(world, 265, 136);
  caption(world, 'star', 265, 170, 'center');
  add(world, { name: 'scaled rect', alpha: 0.5, scale: 1.5, shape: { fill: '#ffffff', h: 30, kind: 'rect', lineWidth: 2, stroke: '#ff5555', w: 50, ...FROM_TOP_LEFT }, x: 335, y: 112 });
  mark(world, 335, 112);
  caption(world, 'scale, alpha', 335, 170);

  // Text: alignment, baseline, font, outline, newline.
  add(world, { name: 'text left', shape: { align: 'left', baseline: 'top', fill: '#ffffff', font: '14px sans-serif', kind: 'text', text: 'left / top' }, x: 20, y: 200 });
  mark(world, 20, 200);
  add(world, { name: 'text center', shape: { align: 'center', baseline: 'middle', fill: '#ffffff', font: '14px sans-serif', kind: 'text', text: 'center / middle' }, x: 190, y: 208 });
  mark(world, 190, 208);
  add(world, { name: 'text right', shape: { align: 'right', baseline: 'bottom', fill: '#ffffff', font: '14px sans-serif', kind: 'text', text: 'right / bottom' }, x: 420, y: 216 });
  mark(world, 420, 216);
  add(world, { name: 'serif text', shape: { align: 'left', baseline: 'alphabetic', fill: '#ffd479', font: 'italic bold 18px Georgia, serif', kind: 'text', text: 'Georgia' }, x: 20, y: 262 });
  mark(world, 20, 262);
  add(world, { name: 'outlined text', shape: { align: 'left', baseline: 'alphabetic', font: '700 28px sans-serif', kind: 'text', lineWidth: 2, stroke: '#ff8a80', text: 'Outline' }, x: 150, y: 266 });
  mark(world, 150, 266);

  // Order: created red, green, blue; ordered blue, green, red.
  add(world, { name: 'order 2', order: 2, shape: { fill: '#d9534f', h: 40, kind: 'rect', stroke: '#ffffff', w: 40, ...FROM_TOP_LEFT }, x: 20, y: 300 });
  add(world, { name: 'order 1', order: 1, shape: { fill: '#5cb85c', h: 40, kind: 'rect', stroke: '#ffffff', w: 40, ...FROM_TOP_LEFT }, x: 40, y: 315 });
  add(world, { name: 'order 0', order: 0, shape: { fill: '#3a7bd5', h: 40, kind: 'rect', stroke: '#ffffff', w: 40, ...FROM_TOP_LEFT }, x: 60, y: 330 });
  caption(world, 'order', 20, 376);

  // Blend modes over a grey backdrop, then an alpha circle half on it.
  add(world, { name: 'backdrop', order: -1, shape: { fill: '#8a8a9a', h: 70, kind: 'rect', w: 190, ...FROM_TOP_LEFT }, x: 150, y: 300 });
  add(world, { name: 'lighter', shape: { blendMode: 'lighter', fill: '#a02020', kind: 'circle', radius: 24 }, x: 190, y: 335 });
  add(world, { name: 'multiply', shape: { blendMode: 'multiply', fill: '#e0a000', kind: 'circle', radius: 24 }, x: 225, y: 335 });
  add(world, { name: 'screen', shape: { blendMode: 'screen', fill: '#2020a0', kind: 'circle', radius: 24 }, x: 260, y: 335 });
  add(world, { name: 'alpha circle', alpha: 0.4, shape: { fill: '#ffffff', kind: 'circle', radius: 26 }, x: 330, y: 335 });
  caption(world, 'lighter · multiply · screen · alpha', 150, 376);

  // Sprites: anchor, flips, size.
  add(world, { name: 'sprite', shape: sprite(HERO, { dh: 48, dw: 48 }), x: 44, y: 430 });
  mark(world, 44, 430);
  add(world, { name: 'sprite, top-left', shape: sprite(HERO, { dh: 48, dw: 48, ...FROM_TOP_LEFT }), x: 100, y: 406 });
  mark(world, 100, 406);
  add(world, { name: 'sprite, flipH', shape: sprite(SWORD, { dh: 48, dw: 48, flipH: true }), x: 210, y: 430 });
  mark(world, 210, 430);
  add(world, { name: 'sprite, flipV', shape: sprite(SWORD, { dh: 48, dw: 48, flipV: true }), x: 280, y: 430 });
  mark(world, 280, 430);
  add(world, { name: 'sprite, no flip', shape: sprite(SWORD, { dh: 48, dw: 48 }), x: 350, y: 430 });
  mark(world, 350, 430);
  add(world, { name: 'sprite, dw x dh', shape: sprite(HERO, { dh: 24, dw: 64 }), x: 410, y: 430 });
  mark(world, 410, 430);
  caption(world, 'sprites: anchor · flipH · flipV · none · dw x dh', 20, 466);
  return spinner;
}

/** Entities only Pixi draws: tint, filter, mask, nine-slice, bitmap text. Returns their ids so Canvas 2D mode can drop them. */
export function buildPixiOnly(world: PlaygroundWorld, hoverText: () => string): EntityId[] {
  const ids: EntityId[] = [];
  world.recording = ids;
  const x0 = 470;

  caption(world, 'Pixi only', x0, 12);
  const tints = ['#ff5a5a', '#5aff7a', '#5a9bff', '#ffd23f'];
  tints.forEach((color, i) => {
    add(world, { name: `tint ${color}`, shape: { fill: '#ffffff', h: 56, kind: 'rect', w: 56, ...FROM_TOP_LEFT }, tint: color, x: x0 + i * 66, y: 32 });
  });
  add(world, { name: 'tinted sprite', shape: sprite(HERO, { dh: 56, dw: 56 }), tint: '#ff5a5a', x: x0 + 4 * 66 + 28, y: 60 });
  caption(world, 'tint', x0, 94);

  add(world, { name: 'blurred sprite', scale: 4, tag: FilterTag, x: x0, y: 130 });
  add(world, { name: 'sprite', shape: sprite(HERO, { dh: 64, dw: 64, ...FROM_TOP_LEFT }), x: x0 + 100, y: 130 });
  caption(world, 'filter', x0, 200);

  add(world, { name: 'masked sprite', tag: MaskTag, x: x0, y: 226 });
  add(world, { name: 'sprite', shape: sprite(HERO, { dh: 96, dw: 96, ...FROM_TOP_LEFT }), x: x0 + 120, y: 226 });
  caption(world, 'mask', x0, 328);

  add(world, { name: 'nine-slice panel', order: 1, tag: PanelTag, x: x0, y: 356 });
  const hover = add(world, { name: 'hover label', order: 2, tag: LabelTag, x: x0 + 18, y: 372 });
  world.labels.set(hover, hoverText);
  const bitmap = add(world, { name: 'bitmap text', order: 2, tag: LabelTag, x: x0 + 18, y: 418 });
  world.labels.set(bitmap, () => 'Bitmap text');
  add(world, { name: 'highlight', order: 100, screen: true, tag: HighlightTag, x: 0, y: 0 });
  caption(world, 'nine-slice · bitmap text', x0, 482);
  world.recording = null;
  return ids;
}
