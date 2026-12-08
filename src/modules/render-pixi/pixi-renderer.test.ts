import type { AnyComponentDef } from '#component-store';
import type { EntityId } from '#entity-id';
import type { PixiHitTester } from './pixi-renderer';

import { Container, Graphics } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';

import {
  OpacityDef,
  RenderableDef,
  RenderOrderDef,
  ScreenSpaceDef,
} from '#modules/render-canvas2d/index';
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

function spawn(world: EcsWorld, x = 0, y = 0): EntityId {
  const id = world.createEntity();
  world.getStore(PositionDef).set(id, { x, y });
  world.getStore(RenderableDef).set(id, { fill: '#fff', h: 8, kind: 'rect', w: 8 });
  return id;
}

function setup(options: { hitTester?: PixiHitTester; interactive?: boolean } = {}) {
  const stage = new Container();
  const renderer = new PixiRenderer({ stage, ...options });
  return { renderer, stage, world: makeWorld() };
}

function must<T>(value: T | undefined): T {
  expect(value).toBeDefined();
  return value as T;
}

describe('@pierre/ecs/modules/render-pixi PixiRenderer', () => {
  it('adds a sortable world layer and screen layer to the stage, in that order', () => {
    const { renderer, stage } = setup();
    expect(stage.children.length).toBe(2);
    expect(stage.children[0]).toBe(renderer.worldLayer);
    expect(stage.children[1]).toBe(renderer.screenLayer);
    expect(renderer.worldLayer.sortableChildren).toBe(true);
    expect(renderer.screenLayer.sortableChildren).toBe(true);
  });

  describe('shared sync', () => {
    it('keeps one object per entity, positioned from PositionDef', () => {
      const { renderer, world } = setup();
      const id = spawn(world, 10, 20);
      renderer.render({ world });
      const object = must(renderer.get(id));
      renderer.render({ world });
      expect(renderer.get(id)).toBe(object);
      expect(object.parent).toBe(renderer.worldLayer);
      expect(object.position.x).toBe(10);
      expect(object.position.y).toBe(20);
      world.getStore(PositionDef).set(id, { x: 3, y: 4 });
      renderer.render({ world });
      expect(object.position.x).toBe(3);
      expect(object.position.y).toBe(4);
    });

    it('applies rotation, scale, opacity, order and tint, and restores defaults when each is removed', () => {
      const { renderer, world } = setup();
      const id = spawn(world);
      world.getStore(RotationDef).set(id, { angle: 1.5 });
      world.getStore(ScaleDef).set(id, { x: 2, y: 3 });
      world.getStore(OpacityDef).set(id, { value: 0.25 });
      world.getStore(RenderOrderDef).set(id, { value: 7 });
      world.getStore(TintDef).set(id, { color: '#ff0000' });
      renderer.render({ world });
      const object = must(renderer.get(id));
      expect(object.rotation).toBe(1.5);
      expect([object.scale.x, object.scale.y]).toEqual([2, 3]);
      expect(object.alpha).toBe(0.25);
      expect(object.zIndex).toBe(7);
      expect(object.tint).toBe(0xFF0000);

      world.getStore(RotationDef).delete(id);
      world.getStore(ScaleDef).delete(id);
      world.getStore(OpacityDef).delete(id);
      world.getStore(RenderOrderDef).delete(id);
      world.getStore(TintDef).delete(id);
      renderer.render({ world });
      expect(object.rotation).toBe(0);
      expect([object.scale.x, object.scale.y]).toEqual([1, 1]);
      expect(object.alpha).toBe(1);
      expect(object.zIndex).toBe(0);
      expect(object.tint).toBe(0xFFFFFF);
    });

    it('works when the optional components are not registered in the world', () => {
      const stage = new Container();
      const renderer = new PixiRenderer({ stage });
      const world = new EcsWorld();
      world.registerComponent(PositionDef);
      world.registerComponent(RenderableDef);
      const id = spawn(world, 5, 6);
      renderer.render({ world });
      expect(must(renderer.get(id)).position.x).toBe(5);
    });

    it('treats a tint that bypassed validation as white instead of throwing mid-frame', () => {
      const { renderer, world } = setup();
      const id = spawn(world);
      world.getStore(TintDef).set(id, { color: 'not a colour' });
      expect(() => renderer.render({ world })).not.toThrow();
      expect(must(renderer.get(id)).tint).toBe(0xFFFFFF);
    });

    it('orders objects by RenderOrderDef, ties by the order they joined the layer', () => {
      const { renderer, world } = setup();
      const a = spawn(world);
      const b = spawn(world);
      const c = spawn(world);
      world.getStore(RenderOrderDef).set(a, { value: 5 });
      world.getStore(RenderOrderDef).set(b, { value: 1 });
      world.getStore(RenderOrderDef).set(c, { value: 1 });
      renderer.render({ world });
      renderer.worldLayer.sortChildren();
      expect(renderer.worldLayer.children.map(child => child.uid)).toEqual([b, c, a].map(id => must(renderer.get(id)).uid));
    });

    it('removes and destroys the built-in object when its entity stops matching', () => {
      const { renderer, world } = setup();
      const id = spawn(world);
      renderer.render({ world });
      const object = must(renderer.get(id));
      const child = new Graphics();
      object.addChild(child);
      world.getStore(RenderableDef).delete(id);
      renderer.render({ world });
      expect(renderer.get(id)).toBeUndefined();
      expect(renderer.worldLayer.children).toHaveLength(0);
      expect(object.destroyed).toBe(true);
      expect(child.destroyed).toBe(true);
    });
  });

  describe('view and layers', () => {
    it('shows the world layer through the view and returns it to identity when dropped', () => {
      const { renderer, world } = setup();
      spawn(world);
      renderer.render({ view: { x: 100, y: 50, zoom: 2 }, world });
      expect([renderer.worldLayer.x, renderer.worldLayer.y]).toEqual([-200, -100]);
      expect([renderer.worldLayer.scale.x, renderer.worldLayer.scale.y]).toEqual([2, 2]);

      renderer.render({ view: { x: 10, y: 20 }, world });
      expect([renderer.worldLayer.x, renderer.worldLayer.y]).toEqual([-10, -20]);
      expect(renderer.worldLayer.scale.x).toBe(1);

      renderer.render({ world });
      expect([renderer.worldLayer.x, renderer.worldLayer.y]).toEqual([0, 0]);
      expect([renderer.worldLayer.scale.x, renderer.worldLayer.scale.y]).toEqual([1, 1]);
    });

    it('keeps screen-space entities in the unmoved screen layer and moves objects when the component changes', () => {
      const { renderer, world } = setup();
      const id = spawn(world, 4, 4);
      world.getStore(ScreenSpaceDef).set(id, { value: true });
      renderer.render({ view: { x: 100, y: 100, zoom: 3 }, world });
      const object = must(renderer.get(id));
      expect(object.parent).toBe(renderer.screenLayer);
      expect([renderer.screenLayer.x, renderer.screenLayer.scale.x]).toEqual([0, 1]);

      world.getStore(ScreenSpaceDef).delete(id);
      renderer.render({ world });
      expect(object.parent).toBe(renderer.worldLayer);
      expect(renderer.get(id)).toBe(object);

      world.getStore(ScreenSpaceDef).set(id, { value: true });
      renderer.render({ world });
      expect(object.parent).toBe(renderer.screenLayer);
    });
  });

  describe('addPass', () => {
    function customPass(renderer: PixiRenderer, options: { remove?: (object: Container) => void; sync?: (object: Container) => void } = {}) {
      const create = vi.fn(() => new Container());
      const pass = renderer.addPass({
        create,
        remove: options.remove,
        sync: options.sync,
        select: w => w.query(PositionDef).withComponent(w.getStore(ScaleDef)),
      });
      return { create, pass };
    }

    it('gives custom objects the shared sync, then runs the pass sync', () => {
      const { renderer, world } = setup();
      const id = spawn(world, 9, 8);
      world.getStore(ScaleDef).set(id, { x: 2, y: 2 });
      world.getStore(OpacityDef).set(id, { value: 0.5 });
      world.getStore(RenderOrderDef).set(id, { value: 3 });
      world.getStore(TintDef).set(id, { color: '#00ff00' });
      const seen: number[] = [];
      const { pass } = customPass(renderer, { sync: object => seen.push(object.position.x) });
      renderer.render({ world });
      const object = must(pass.get(id));
      expect(seen).toEqual([9]);
      expect([object.position.x, object.position.y]).toEqual([9, 8]);
      expect([object.scale.x, object.alpha, object.zIndex, object.tint]).toEqual([2, 0.5, 3, 0x00FF00]);
      expect(object.parent).toBe(renderer.worldLayer);
    });

    it('lets the pass sync override a shared property', () => {
      const { renderer, world } = setup();
      const id = spawn(world);
      world.getStore(ScaleDef).set(id, { x: 1, y: 1 });
      const { pass } = customPass(renderer, {
        sync: (object) => {
          object.alpha = 0.1;
        },
      });
      renderer.render({ world });
      expect(must(pass.get(id)).alpha).toBe(0.1);
    });

    it('moves a custom object to the screen layer with ScreenSpaceDef', () => {
      const { renderer, world } = setup();
      const id = spawn(world);
      world.getStore(ScaleDef).set(id, { x: 1, y: 1 });
      world.getStore(ScreenSpaceDef).set(id, { value: true });
      const { pass } = customPass(renderer);
      renderer.render({ world });
      expect(must(pass.get(id)).parent).toBe(renderer.screenLayer);
    });

    it('runs remove when the entity leaves and never destroys the custom object', () => {
      const { renderer, world } = setup();
      const id = spawn(world);
      world.getStore(ScaleDef).set(id, { x: 1, y: 1 });
      const remove = vi.fn();
      const { pass } = customPass(renderer, { remove });
      renderer.render({ world });
      const object = must(pass.get(id));
      world.getStore(ScaleDef).delete(id);
      renderer.render({ world });
      expect(remove).toHaveBeenCalledTimes(1);
      expect(remove.mock.calls[0]?.[0]).toBe(object);
      expect(object.parent).toBeNull();
      expect(object.destroyed).toBe(false);
    });

    it('keeps the built-in pass and a custom pass separate for the same entity', () => {
      const { renderer, world } = setup();
      const id = spawn(world);
      world.getStore(ScaleDef).set(id, { x: 1, y: 1 });
      const { pass } = customPass(renderer);
      renderer.render({ world });
      expect(pass.get(id)).not.toBe(renderer.get(id));
      expect(renderer.worldLayer.children).toHaveLength(2);
    });
  });

  describe('entityAt', () => {
    it('throws an error naming hitTester when none was given', () => {
      const { renderer } = setup({ interactive: true });
      expect(() => renderer.entityAt(0, 0)).toThrow(/hitTester/);
    });

    it('returns null without asking the tester when interactive is off', () => {
      const hitTest = vi.fn(() => null);
      const { renderer, world } = setup({ hitTester: { hitTest } });
      const id = spawn(world);
      renderer.render({ world });
      expect(must(renderer.get(id)).eventMode).not.toBe('static');
      expect(renderer.entityAt(1, 1)).toBeNull();
      expect(hitTest).not.toHaveBeenCalled();
    });

    it('keeps the event mode a custom pass chose in create', () => {
      const { renderer, world } = setup({ hitTester: { hitTest: () => null }, interactive: true });
      const id = spawn(world);
      const pass = renderer.addPass({
        create: () => Object.assign(new Container(), { eventMode: 'none' as const }),
        select: w => w.query(PositionDef),
      });
      renderer.render({ world });
      expect(must(pass.get(id)).eventMode).toBe('none');
    });

    it('makes objects hit-testable when interactive and resolves the object, a child of it, or a miss', () => {
      let target: Container | null = null;
      const { renderer, world } = setup({ hitTester: { hitTest: () => target }, interactive: true });
      const a = spawn(world);
      const b = spawn(world);
      renderer.render({ world });
      const objectA = must(renderer.get(a));
      const objectB = must(renderer.get(b));
      expect(objectA.eventMode).toBe('static');

      const child = new Graphics();
      objectB.addChild(child);
      target = objectA;
      expect(renderer.entityAt(1, 1)).toBe(a);
      target = child;
      expect(renderer.entityAt(1, 1)).toBe(b);
      target = renderer.worldLayer;
      expect(renderer.entityAt(1, 1)).toBeNull();
      target = null;
      expect(renderer.entityAt(1, 1)).toBeNull();
    });

    it('resolves objects of custom passes too, and forgets them when they leave', () => {
      let target: Container | null = null;
      const { renderer, world } = setup({ hitTester: { hitTest: () => target }, interactive: true });
      const id = spawn(world);
      const pass = renderer.addPass({ create: () => new Container(), select: w => w.query(PositionDef) });
      renderer.render({ world });
      target = must(pass.get(id));
      expect(renderer.entityAt(0, 0)).toBe(id);
      world.destroyEntity(id);
      renderer.render({ world });
      expect(renderer.entityAt(0, 0)).toBeNull();
    });
  });

  describe('dispose and world change', () => {
    it('dispose removes every pass object, destroys the built-in ones, and the next render rebuilds', () => {
      const { renderer, stage, world } = setup();
      const id = spawn(world);
      const remove = vi.fn();
      const pass = renderer.addPass({ remove, create: () => new Container(), select: w => w.query(PositionDef) });
      renderer.render({ world });
      const builtIn = must(renderer.get(id));
      const custom = must(pass.get(id));

      renderer.dispose();
      expect(renderer.worldLayer.children).toHaveLength(0);
      expect(builtIn.destroyed).toBe(true);
      expect(custom.destroyed).toBe(false);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(renderer.get(id)).toBeUndefined();
      expect(stage.children.length).toBe(2);
      expect(stage.children[0]).toBe(renderer.worldLayer);
      expect(stage.children[1]).toBe(renderer.screenLayer);

      renderer.render({ world });
      expect(renderer.get(id)).not.toBe(builtIn);
      expect(renderer.worldLayer.children).toHaveLength(2);
    });

    it('disposes every object when rendering a different world, so a reused id gets a fresh one', () => {
      const { renderer, world } = setup();
      const id = spawn(world);
      renderer.render({ world });
      const first = must(renderer.get(id));

      const other = makeWorld();
      const reused = spawn(other);
      expect(reused).toBe(id);
      renderer.render({ world: other });
      expect(first.destroyed).toBe(true);
      expect(renderer.get(reused)).not.toBe(first);
      expect(renderer.worldLayer.children).toHaveLength(1);
    });

    it('removes screen-layer objects on dispose and runs a custom pass remove on a world change', () => {
      const { renderer, world } = setup();
      const id = spawn(world);
      world.getStore(ScreenSpaceDef).set(id, { value: true });
      const remove = vi.fn();
      renderer.addPass({ remove, create: () => new Container(), select: w => w.query(PositionDef) });
      renderer.render({ world });
      expect(renderer.screenLayer.children).toHaveLength(2);

      renderer.dispose();
      expect(renderer.screenLayer.children).toHaveLength(0);
      expect(remove).toHaveBeenCalledTimes(1);

      renderer.render({ world });
      renderer.render({ world: makeWorld() });
      expect(remove).toHaveBeenCalledTimes(2);
    });

    it('forgets disposed objects in entityAt', () => {
      let target: Container | null = null;
      const { renderer, world } = setup({ hitTester: { hitTest: () => target }, interactive: true });
      const id = spawn(world);
      renderer.render({ world });
      target = must(renderer.get(id));
      renderer.dispose();
      expect(renderer.entityAt(0, 0)).toBeNull();
    });
  });
});
