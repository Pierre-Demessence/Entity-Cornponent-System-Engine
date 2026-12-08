import type { AnyComponentDef } from '#component-store';
import type { EntityId } from '#entity-id';
import type { Renderable } from '#modules/render-canvas2d/index';
import type { PixiTextureSource } from './texture-source';

import { CanvasTextMetrics, Container, Graphics, GraphicsContext, Sprite, Text, Texture, TextureSource } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OpacityDef, RenderableDef, RenderOrderDef, ScreenSpaceDef } from '#modules/render-canvas2d/index';
import { PositionDef, RotationDef, ScaleDef } from '#modules/transform/index';
import { EcsWorld } from '#world';

import { PixiRenderer } from './pixi-renderer';
import { TintDef } from './tint';

function makeWorld(): EcsWorld {
  const world = new EcsWorld();
  const defs: AnyComponentDef[] = [PositionDef, RenderableDef, RotationDef, ScaleDef, OpacityDef, RenderOrderDef, ScreenSpaceDef, TintDef];
  for (const def of defs)
    world.registerComponent(def);
  return world;
}

function spawn(world: EcsWorld, renderable: Renderable, x = 0, y = 0): EntityId {
  const id = world.createEntity();
  world.getStore(PositionDef).set(id, { x, y });
  world.getStore(RenderableDef).set(id, renderable);
  return id;
}

function setup(textures?: PixiTextureSource) {
  const renderer = new PixiRenderer({ stage: new Container(), textures });
  return { renderer, world: makeWorld() };
}

function must<T>(value: T | undefined | null): T {
  expect(value).toBeDefined();
  expect(value).not.toBeNull();
  return value as T;
}

/** The wrapper's one drawable. */
function drawable(renderer: PixiRenderer, id: EntityId): Container | undefined {
  return must(renderer.get(id)).children[0];
}

function bounds(object: Container): [number, number, number, number] {
  const b = object.getLocalBounds();
  return [b.minX, b.minY, b.maxX, b.maxY];
}

function makeTexture(width = 64, height = 32): Texture {
  return new Texture({ source: new TextureSource({ height, width }) });
}

beforeEach(() => {
  // jsdom has no canvas: text measurement fails, which the pass must survive. Answering null here only silences jsdom's "not implemented" report.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('@pierre/ecs/modules/render-pixi built-in RenderableDef pass', () => {
  describe('wrapper', () => {
    it('keeps one Container per entity holding one drawable, destroyed with its entity', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#f00', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      const wrapper = must(renderer.get(id));
      expect(wrapper.constructor).toBe(Container);
      expect(wrapper.children).toHaveLength(1);
      const child = must(wrapper.children[0]);
      expect(child).toBeInstanceOf(Graphics);

      world.destroyEntity(id);
      renderer.render({ world });
      expect(renderer.get(id)).toBeUndefined();
      expect(wrapper.destroyed).toBe(true);
      expect(child.destroyed).toBe(true);
    });

    it('draws nothing for a shape with neither fill nor stroke, and for a text or sprite likewise', () => {
      const { renderer, world } = setup();
      const rect = spawn(world, { h: 4, kind: 'rect', w: 4 });
      const text = spawn(world, { font: '12px sans-serif', kind: 'text', text: 'hi' });
      renderer.render({ world });
      expect(drawable(renderer, rect)).toBeUndefined();
      expect(drawable(renderer, text)).toBeUndefined();
    });
  });

  describe('rect, circle and polygon', () => {
    it('anchors a rect at its top-left by default and at its centre on request', () => {
      const { renderer, world } = setup();
      const topLeft = spawn(world, { fill: '#fff', h: 6, kind: 'rect', w: 10 });
      const centred = spawn(world, { anchor: 'center', fill: '#fff', h: 6, kind: 'rect', w: 10 });
      renderer.render({ world });
      expect(bounds(must(drawable(renderer, topLeft)))).toEqual([0, 0, 10, 6]);
      expect(bounds(must(drawable(renderer, centred)))).toEqual([-5, -3, 5, 3]);
    });

    it('anchors a circle at its centre by default and at its bounding box top-left on request', () => {
      const { renderer, world } = setup();
      const centred = spawn(world, { fill: '#fff', kind: 'circle', radius: 4 });
      const topLeft = spawn(world, { anchor: 'top-left', fill: '#fff', kind: 'circle', radius: 4 });
      renderer.render({ world });
      expect(bounds(must(drawable(renderer, centred)))).toEqual([-4, -4, 4, 4]);
      expect(bounds(must(drawable(renderer, topLeft)))).toEqual([0, 0, 8, 8]);
    });

    it('draws a polygon from its points around the entity position', () => {
      const { renderer, world } = setup();
      const id = spawn(world, {
        closed: true,
        fill: '#fff',
        kind: 'polygon',
        points: [{ x: -2, y: -3 }, { x: 6, y: 0 }, { x: 0, y: 5 }],
      }, 100, 50);
      renderer.render({ world });
      expect(bounds(must(drawable(renderer, id)))).toEqual([-2, -3, 6, 5]);
      expect(must(renderer.get(id)).position.x).toBe(100);
    });

    it('widens the bounds by half the line width for a stroke, defaulting to 1', () => {
      const { renderer, world } = setup();
      const thick = spawn(world, { h: 10, kind: 'rect', lineWidth: 4, stroke: '#fff', w: 10 });
      const thin = spawn(world, { h: 10, kind: 'rect', stroke: '#fff', w: 10 });
      renderer.render({ world });
      expect(bounds(must(drawable(renderer, thick)))).toEqual([-2, -2, 12, 12]);
      expect(bounds(must(drawable(renderer, thin)))).toEqual([-0.5, -0.5, 10.5, 10.5]);
    });

    it('strokes an open polygon without closing it', () => {
      const { renderer, world } = setup();
      const id = spawn(world, {
        closed: false,
        kind: 'polygon',
        lineWidth: 2,
        points: [{ x: 0, y: 0 }, { x: 10, y: 0 }],
        stroke: '#fff',
      });
      renderer.render({ world });
      const [minX, , maxX] = bounds(must(drawable(renderer, id)));
      expect(minX).toBeLessThanOrEqual(0);
      expect(maxX).toBeGreaterThanOrEqual(10);
    });

    it('draws nothing for a polygon with fewer than two points', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { closed: true, fill: '#fff', kind: 'polygon', points: [{ x: 1, y: 1 }] });
      expect(() => renderer.render({ world })).not.toThrow();
      expect(drawable(renderer, id)).toBeUndefined();
    });

    it('never throws mid-frame on a colour PixiJS cannot read, drawing nothing and warning once', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { renderer, world } = setup();
      const id = spawn(world, { fill: 'not a colour', h: 4, kind: 'rect', w: 4 });
      const rect = vi.spyOn(Graphics.prototype, 'rect');
      expect(() => renderer.render({ world })).not.toThrow();
      expect(() => renderer.render({ world })).not.toThrow();
      expect(drawable(renderer, id)).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      // A failed renderable is not tried again every frame.
      expect(rect).toHaveBeenCalledTimes(1);
    });

    it('rejects the same unreadable colour for every entity, not only the first', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { renderer, world } = setup();
      const ids = [1, 2, 3].map(() => spawn(world, { fill: 'not a colour', h: 4, kind: 'rect', w: 4 }));
      renderer.render({ world });
      expect(ids.map(id => drawable(renderer, id))).toEqual([undefined, undefined, undefined]);
    });

    it('destroys the Graphics it made when drawing it throws', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const destroy = vi.spyOn(Graphics.prototype, 'destroy');
      const { renderer, world } = setup();
      spawn(world, { fill: 'not a colour', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('destroys the drawable it replaced when a redraw of the same Graphics throws', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      const child = must(drawable(renderer, id));
      world.getStore(RenderableDef).set(id, { fill: 'not a colour', h: 4, kind: 'rect', w: 4 });
      expect(() => renderer.render({ world })).not.toThrow();
      expect(child.destroyed).toBe(true);
      expect(drawable(renderer, id)).toBeUndefined();

      world.getStore(RenderableDef).set(id, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      expect(drawable(renderer, id)).toBeInstanceOf(Graphics);
      expect(must(renderer.get(id)).children).toHaveLength(1);
    });

    it('destroys the sprite it replaced and the Graphics it made when a bad rect replaces a sprite', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { renderer, world } = setup({ getTexture: () => makeTexture() });
      const id = spawn(world, { atlas: 'a', frame: 'f', kind: 'sprite' });
      renderer.render({ world });
      const sprite = must(drawable(renderer, id));
      const destroy = vi.spyOn(Graphics.prototype, 'destroy');
      world.getStore(RenderableDef).set(id, { fill: 'not a colour', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      expect(sprite.destroyed).toBe(true);
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(must(renderer.get(id)).children).toHaveLength(0);
    });
  });

  describe('redraw on change (AC3)', () => {
    it('rebuilds nothing when the renderable has not changed', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      const rect = vi.spyOn(Graphics.prototype, 'rect');
      renderer.render({ world });
      const child = drawable(renderer, id);
      expect(rect).toHaveBeenCalledTimes(1);
      renderer.render({ world });
      renderer.render({ world });
      expect(rect).toHaveBeenCalledTimes(1);
      expect(drawable(renderer, id)).toBe(child);
    });

    it('redraws after `set` with a new object', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      world.getStore(RenderableDef).set(id, { fill: '#fff', h: 9, kind: 'rect', w: 12 });
      renderer.render({ world });
      expect(bounds(must(drawable(renderer, id)))).toEqual([0, 0, 12, 9]);
    });

    it('redraws after an in-place edit of the object returned by `get`', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      const live = must(world.getStore(RenderableDef).get(id));
      if (live.kind !== 'rect')
        throw new Error('expected a rect');
      live.w = 20;
      renderer.render({ world });
      expect(bounds(must(drawable(renderer, id)))).toEqual([0, 0, 20, 4]);
    });

    it('sees a polygon point edited in place, and a point added or dropped', () => {
      const { renderer, world } = setup();
      const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];
      const id = spawn(world, { closed: true, fill: '#fff', kind: 'polygon', points });
      const poly = vi.spyOn(Graphics.prototype, 'poly');
      renderer.render({ world });
      renderer.render({ world });
      expect(poly).toHaveBeenCalledTimes(1);

      points[1]!.x = 30;
      renderer.render({ world });
      expect(poly).toHaveBeenCalledTimes(2);
      expect(bounds(must(drawable(renderer, id)))).toEqual([0, 0, 30, 10]);

      points.push({ x: 30, y: 40 });
      renderer.render({ world });
      expect(poly).toHaveBeenCalledTimes(3);
      expect(bounds(must(drawable(renderer, id)))).toEqual([0, 0, 30, 40]);

      points.pop();
      renderer.render({ world });
      expect(poly).toHaveBeenCalledTimes(4);
      expect(bounds(must(drawable(renderer, id)))).toEqual([0, 0, 30, 10]);
    });

    it('sees a field added or removed on the same object', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      const live = must(world.getStore(RenderableDef).get(id));
      if (live.kind !== 'rect')
        throw new Error('expected a rect');
      live.anchor = 'center';
      renderer.render({ world });
      expect(bounds(must(drawable(renderer, id)))).toEqual([-2, -2, 2, 2]);
      delete live.anchor;
      renderer.render({ world });
      expect(bounds(must(drawable(renderer, id)))).toEqual([0, 0, 4, 4]);
    });

    it('keeps the Graphics for a change between shape kinds', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      const child = drawable(renderer, id);
      world.getStore(RenderableDef).set(id, { fill: '#fff', kind: 'circle', radius: 3 });
      renderer.render({ world });
      expect(drawable(renderer, id)).toBe(child);
      expect(bounds(must(child))).toEqual([-3, -3, 3, 3]);
    });

    it('swaps and destroys the drawable when the kind changes', () => {
      const { renderer, world } = setup(({ getTexture: () => makeTexture() }));
      const id = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      const wrapper = must(renderer.get(id));
      const graphics = must(drawable(renderer, id));

      world.getStore(RenderableDef).set(id, { fill: '#fff', font: '12px sans-serif', kind: 'text', text: 'x' });
      renderer.render({ world });
      expect(graphics.destroyed).toBe(true);
      expect(wrapper.children).toHaveLength(1);
      const text = must(drawable(renderer, id));
      expect(text).toBeInstanceOf(Text);

      world.getStore(RenderableDef).set(id, { atlas: 'a', frame: 'f', kind: 'sprite' });
      renderer.render({ world });
      expect(text.destroyed).toBe(true);
      expect(wrapper.children).toHaveLength(1);
      expect(drawable(renderer, id)).toBeInstanceOf(Sprite);

      world.getStore(RenderableDef).set(id, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      expect(drawable(renderer, id)).toBeInstanceOf(Graphics);
      expect(wrapper.children).toHaveLength(1);
    });

    it('removes the drawable when a renderable stops drawing anything', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      const child = must(drawable(renderer, id));
      world.getStore(RenderableDef).set(id, { h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      expect(drawable(renderer, id)).toBeUndefined();
      expect(child.destroyed).toBe(true);
    });
  });

  describe('cleanup', () => {
    it('destroys the Graphics context when the entity leaves, and again on dispose', () => {
      const destroy = vi.spyOn(GraphicsContext.prototype, 'destroy');
      const { renderer, world } = setup();
      const leaving = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      spawn(world, { fill: '#fff', kind: 'circle', radius: 2 });
      renderer.render({ world });
      const context = (drawable(renderer, leaving) as Graphics).context;
      world.destroyEntity(leaving);
      renderer.render({ world });
      expect(context.destroyed).toBe(true);
      expect(destroy).toHaveBeenCalledTimes(1);
      renderer.dispose();
      expect(destroy).toHaveBeenCalledTimes(2);
    });

    it('leaves a shared texture alive on dispose', () => {
      const texture = makeTexture();
      const { renderer, world } = setup({ getTexture: () => texture });
      spawn(world, { atlas: 'a', frame: 'f', kind: 'sprite' });
      renderer.render({ world });
      renderer.dispose();
      expect(texture.destroyed).toBe(false);
    });
  });

  describe('blendMode', () => {
    it.each([
      ['source-over', 'normal'],
      ['lighter', 'add'],
      ['multiply', 'multiply'],
      ['screen', 'screen'],
    ] as const)('maps %s to %s on the wrapper', (blendMode, expected) => {
      const { renderer, world } = setup();
      const id = spawn(world, { blendMode, fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      expect(must(renderer.get(id)).blendMode).toBe(expected);
    });

    it('falls back to normal for an unsupported mode and inherits when there is none', () => {
      const { renderer, world } = setup();
      const odd = spawn(world, { blendMode: 'xor', fill: '#fff', h: 4, kind: 'rect', w: 4 });
      const none = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      expect(must(renderer.get(odd)).blendMode).toBe('normal');
      expect(must(renderer.get(none)).blendMode).toBe('inherit');
    });

    it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])('treats the inherited object key %s as an unsupported mode', (blendMode) => {
      const { renderer, world } = setup();
      const id = spawn(world, { blendMode: blendMode as GlobalCompositeOperation, fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      expect(must(renderer.get(id)).blendMode).toBe('normal');
    });

    it('follows a change of mode, including its removal', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { blendMode: 'lighter', fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      world.getStore(RenderableDef).set(id, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      renderer.render({ world });
      expect(must(renderer.get(id)).blendMode).toBe('inherit');
    });
  });

  describe('text', () => {
    it('draws a Text with the font parsed into PixiJS style fields', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', font: 'italic bold 20px Georgia, serif', kind: 'text', text: 'Score' });
      renderer.render({ world });
      const text = drawable(renderer, id) as Text;
      expect(text).toBeInstanceOf(Text);
      expect(text.text).toBe('Score');
      expect(text.style.fontFamily).toBe('Georgia, serif');
      expect(text.style.fontSize).toBe(20);
      expect(text.style.fontStyle).toBe('italic');
      expect(text.style.fontWeight).toBe('bold');
    });

    it('accepts a numeric weight and no style or weight', () => {
      const { renderer, world } = setup();
      const weighted = spawn(world, { fill: '#fff', font: '600 13px system-ui', kind: 'text', text: 'a' });
      const plain = spawn(world, { fill: '#fff', font: '16px sans', kind: 'text', text: 'b' });
      renderer.render({ world });
      expect((drawable(renderer, weighted) as Text).style.fontWeight).toBe('600');
      const style = (drawable(renderer, plain) as Text).style;
      expect(style.fontStyle).toBe('normal');
      expect(style.fontWeight).toBe('normal');
    });

    it('maps align to anchor.x', () => {
      const { renderer, world } = setup();
      const ids = (['left', 'start', 'center', 'right', 'end'] as const).map(align =>
        spawn(world, { align, fill: '#fff', font: '12px sans', kind: 'text', text: 'x' }));
      const defaulted = spawn(world, { fill: '#fff', font: '12px sans', kind: 'text', text: 'x' });
      renderer.render({ world });
      const anchors = ids.map(id => (drawable(renderer, id) as Text).anchor.x);
      expect(anchors).toEqual([0, 0, 0.5, 1, 1]);
      expect((drawable(renderer, defaulted) as Text).anchor.x).toBe(0);
    });

    it('maps the non-alphabetic baselines to anchor.y', () => {
      const { renderer, world } = setup();
      const ids = (['top', 'hanging', 'middle', 'bottom', 'ideographic'] as const).map(baseline =>
        spawn(world, { baseline, fill: '#fff', font: '12px sans', kind: 'text', text: 'x' }));
      renderer.render({ world });
      expect(ids.map(id => (drawable(renderer, id) as Text).anchor.y)).toEqual([0, 0, 0.5, 1, 1]);
    });

    it('places the alphabetic baseline (the default) inside the text box without throwing', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', font: '12px sans', kind: 'text', text: 'x' });
      const explicit = spawn(world, { baseline: 'alphabetic', fill: '#fff', font: '12px sans', kind: 'text', stroke: '#000', text: 'x' });
      expect(() => renderer.render({ world })).not.toThrow();
      for (const e of [id, explicit]) {
        const y = (drawable(renderer, e) as Text).anchor.y;
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThanOrEqual(1);
      }
    });

    it('places the alphabetic baseline at the measured ascent within the text box (stroke included)', () => {
      vi.spyOn(CanvasTextMetrics, 'measureFont').mockReturnValue({ ascent: 10, descent: 3, fontSize: 13 });
      const { renderer, world } = setup();
      const stroked = spawn(world, { fill: '#fff', font: '12px sans', kind: 'text', lineWidth: 2, stroke: '#000', text: 'x' });
      const plain = spawn(world, { fill: '#fff', font: '12px sans', kind: 'text', text: 'x' });
      renderer.render({ world });
      // PixiJS's box is ascent + descent + stroke high and draws the baseline at stroke / 2 + ascent.
      expect((drawable(renderer, stroked) as Text).anchor.y).toBeCloseTo(11 / 15, 10);
      expect((drawable(renderer, plain) as Text).anchor.y).toBeCloseTo(10 / 13, 10);
    });

    it('draws nothing, without throwing, for a fill or stroke colour PixiJS cannot read', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { renderer, world } = setup();
      const badFill = spawn(world, { fill: 'not a colour', font: '12px sans', kind: 'text', text: 'x' });
      const badStroke = spawn(world, { fill: '#fff', font: '12px sans', kind: 'text', stroke: 'not a colour', text: 'x' });
      expect(() => renderer.render({ world })).not.toThrow();
      expect(() => renderer.render({ world })).not.toThrow();
      expect(drawable(renderer, badFill)).toBeUndefined();
      expect(drawable(renderer, badStroke)).toBeUndefined();
    });

    it('draws a stroke-only text with an invisible fill', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { font: '12px sans', kind: 'text', lineWidth: 3, stroke: '#f00', text: 'x' });
      renderer.render({ world });
      const text = drawable(renderer, id) as Text;
      expect(text.style.stroke).toMatchObject({ width: 3 });
      expect(text.style.fill).toMatchObject({ alpha: 0 });
    });

    it('uses a line width of 1 for the stroke by default', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', font: '12px sans', kind: 'text', stroke: '#f00', text: 'x' });
      renderer.render({ world });
      expect((drawable(renderer, id) as Text).style.stroke).toMatchObject({ width: 1 });
    });

    it('updates the same Text when the string changes', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', font: '12px sans', kind: 'text', text: 'a' });
      renderer.render({ world });
      const text = drawable(renderer, id) as Text;
      const live = must(world.getStore(RenderableDef).get(id));
      if (live.kind !== 'text')
        throw new Error('expected text');
      live.text = 'b';
      renderer.render({ world });
      expect(drawable(renderer, id)).toBe(text);
      expect(text.text).toBe('b');
    });

    it.each([
      '',
      '12px',
      'bold',
      '12px/1.6 ui-monospace',
      'small-caps 12px serif',
      '1.5em serif',
      'bold italic 12px serif',
      '0px serif',
    ])('draws nothing and never throws for the font %j, warning once', (font) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', font, kind: 'text', text: 'x' });
      expect(() => renderer.render({ world })).not.toThrow();
      expect(() => renderer.render({ world })).not.toThrow();
      expect(drawable(renderer, id)).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('render-pixi');
    });
  });

  describe('sprite', () => {
    function textureSource(texture: Texture | undefined) {
      const getTexture = vi.fn((_atlas: string, _frame: string) => texture);
      return { getTexture } satisfies PixiTextureSource;
    }

    it('draws a centred Sprite of the frame size by default', () => {
      const texture = makeTexture(64, 32);
      const source = textureSource(texture);
      const { renderer, world } = setup(source);
      const id = spawn(world, { atlas: 'sheet', frame: 'hero', kind: 'sprite' });
      renderer.render({ world });
      const sprite = drawable(renderer, id) as Sprite;
      expect(sprite).toBeInstanceOf(Sprite);
      expect(source.getTexture).toHaveBeenCalledWith('sheet', 'hero');
      expect(sprite.texture).toBe(texture);
      expect([sprite.anchor.x, sprite.anchor.y]).toEqual([0.5, 0.5]);
      expect(bounds(must(renderer.get(id)))).toEqual([-32, -16, 32, 16]);
    });

    it('anchors at the top-left on request', () => {
      const { renderer, world } = setup(textureSource(makeTexture(64, 32)));
      const id = spawn(world, { anchor: 'top-left', atlas: 'a', frame: 'f', kind: 'sprite' });
      renderer.render({ world });
      expect(bounds(must(renderer.get(id)))).toEqual([0, 0, 64, 32]);
    });

    it('scales the frame to dw and dh, either alone', () => {
      const { renderer, world } = setup(textureSource(makeTexture(64, 32)));
      const both = spawn(world, { anchor: 'top-left', atlas: 'a', dh: 10, dw: 20, frame: 'f', kind: 'sprite' });
      const widthOnly = spawn(world, { anchor: 'top-left', atlas: 'a', dw: 128, frame: 'f', kind: 'sprite' });
      renderer.render({ world });
      expect(bounds(must(renderer.get(both)))).toEqual([0, 0, 20, 10]);
      expect(bounds(must(renderer.get(widthOnly)))).toEqual([0, 0, 128, 32]);
    });

    it('mirrors a sprite inside the rectangle it fills unflipped, as Canvas2D does', () => {
      const { renderer, world } = setup(textureSource(makeTexture(64, 32)));
      const centred = spawn(world, { atlas: 'a', flipH: true, flipV: true, frame: 'f', kind: 'sprite' });
      const topLeftH = spawn(world, { anchor: 'top-left', atlas: 'a', flipH: true, frame: 'f', kind: 'sprite' });
      const topLeftV = spawn(world, { anchor: 'top-left', atlas: 'a', flipV: true, frame: 'f', kind: 'sprite' });
      renderer.render({ world });
      // Mirrored around the centre, the frame still covers the same rectangle.
      expect(bounds(must(renderer.get(centred)))).toEqual([-32, -16, 32, 16]);
      expect((drawable(renderer, centred) as Sprite).scale.x).toBe(-1);
      expect((drawable(renderer, centred) as Sprite).scale.y).toBe(-1);
      // Canvas2D keeps a top-left sprite inside [x, x + dw] x [y, y + dh] with its content mirrored.
      expect(bounds(must(renderer.get(topLeftH)))).toEqual([0, 0, 64, 32]);
      expect(bounds(must(renderer.get(topLeftV)))).toEqual([0, 0, 64, 32]);
      expect((drawable(renderer, topLeftH) as Sprite).scale.x).toBe(-1);
      expect((drawable(renderer, topLeftV) as Sprite).scale.y).toBe(-1);
    });

    it.each([
      ['centre, flipV', { flipV: true }, [-10, -5, 10, 5]],
      ['centre, both flips', { flipH: true, flipV: true }, [-10, -5, 10, 5]],
      ['top-left, flipV', { anchor: 'top-left', flipV: true }, [0, 0, 20, 10]],
      ['top-left, both flips', { anchor: 'top-left', flipH: true, flipV: true }, [0, 0, 20, 10]],
    ] as const)('keeps a %s sprite with dw and dh in the rectangle Canvas2D fills', (_name, flags, expected) => {
      const { renderer, world } = setup(textureSource(makeTexture(64, 32)));
      const id = spawn(world, { atlas: 'a', dh: 10, dw: 20, frame: 'f', kind: 'sprite', ...flags });
      renderer.render({ world });
      expect(bounds(must(renderer.get(id)))).toEqual(expected);
    });

    it('combines flip with dw and dh', () => {
      const { renderer, world } = setup(textureSource(makeTexture(64, 32)));
      const id = spawn(world, { anchor: 'top-left', atlas: 'a', dh: 8, dw: 16, flipH: true, frame: 'f', kind: 'sprite' });
      renderer.render({ world });
      expect(bounds(must(renderer.get(id)))).toEqual([0, 0, 16, 8]);
    });

    it('applies the blend mode of a sprite to its wrapper', () => {
      const { renderer, world } = setup(textureSource(makeTexture()));
      const id = spawn(world, { atlas: 'a', blendMode: 'screen', frame: 'f', kind: 'sprite' });
      renderer.render({ world });
      expect(must(renderer.get(id)).blendMode).toBe('screen');
    });

    it('draws nothing, without throwing, when the frame does not resolve', () => {
      const source = textureSource(undefined);
      const { renderer, world } = setup(source);
      const id = spawn(world, { atlas: 'a', frame: 'missing', kind: 'sprite' });
      expect(() => renderer.render({ world })).not.toThrow();
      expect(drawable(renderer, id)).toBeUndefined();
      expect(must(renderer.get(id)).children).toHaveLength(0);
    });

    it('draws nothing, without throwing, when no `textures` option was given', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { atlas: 'a', frame: 'f', kind: 'sprite' });
      expect(() => renderer.render({ world })).not.toThrow();
      expect(drawable(renderer, id)).toBeUndefined();
    });

    it('draws the sprite once the frame resolves, with no change to the renderable', () => {
      let texture: Texture | undefined;
      const { renderer, world } = setup({ getTexture: () => texture });
      const id = spawn(world, { atlas: 'a', frame: 'late', kind: 'sprite' });
      renderer.render({ world });
      expect(drawable(renderer, id)).toBeUndefined();
      texture = makeTexture();
      renderer.render({ world });
      expect((drawable(renderer, id) as Sprite).texture).toBe(texture);
    });

    it('asks for the texture only on a change once it resolved', () => {
      const source = textureSource(makeTexture());
      const { renderer, world } = setup(source);
      const id = spawn(world, { atlas: 'a', frame: 'f1', kind: 'sprite' });
      renderer.render({ world });
      renderer.render({ world });
      expect(source.getTexture).toHaveBeenCalledTimes(1);
      const sprite = drawable(renderer, id);
      world.getStore(RenderableDef).set(id, { atlas: 'a', frame: 'f2', kind: 'sprite' });
      renderer.render({ world });
      expect(source.getTexture).toHaveBeenCalledTimes(2);
      expect(source.getTexture).toHaveBeenLastCalledWith('a', 'f2');
      expect(drawable(renderer, id)).toBe(sprite);
    });

    it('leaves the shared texture alive when the sprite is destroyed', () => {
      const texture = makeTexture();
      const { renderer, world } = setup(textureSource(texture));
      const id = spawn(world, { atlas: 'a', frame: 'f', kind: 'sprite' });
      renderer.render({ world });
      world.destroyEntity(id);
      renderer.render({ world });
      expect(texture.destroyed).toBe(false);
    });
  });

  describe('with the shared sync', () => {
    it('lets ScaleDef and the sprite size multiply', () => {
      const { renderer, world } = setup({ getTexture: () => makeTexture(10, 10) });
      const id = spawn(world, { anchor: 'top-left', atlas: 'a', dw: 20, frame: 'f', kind: 'sprite' });
      world.getStore(ScaleDef).set(id, { x: 2, y: 3 });
      renderer.render({ world });
      const [minX, minY, maxX, maxY] = (() => {
        const b = must(renderer.get(id)).getBounds();
        return [b.minX, b.minY, b.maxX, b.maxY];
      })();
      expect([minX, minY, maxX, maxY]).toEqual([0, 0, 40, 30]);
    });

    it('tints the wrapper, and so its drawable', () => {
      const { renderer, world } = setup();
      const id = spawn(world, { fill: '#fff', h: 4, kind: 'rect', w: 4 });
      world.getStore(TintDef).set(id, { color: '#ff0000' });
      renderer.render({ world });
      expect(must(renderer.get(id)).tint).toBe(0xFF0000);
    });
  });
});
