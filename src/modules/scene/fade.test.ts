import type { EntityId, TagDef } from '#index';

import { describe, expect, it } from 'vitest';

import { EcsWorld } from '#world';

import { CameraWashDef, makeCameraFlash, makeCameraWashSystem } from '../camera';
import { makeFadeTransition } from './fade';
import { SceneStack } from './scene-stack';
import { SceneScopedDef } from './scoped';

const CameraTag: TagDef = { name: 'cameraEntity' };

interface Ctx { dtMs: number; log: string[]; world: EcsWorld }

function makeWorld(): EcsWorld {
  const world = new EcsWorld();
  world.registerComponent(SceneScopedDef);
  world.registerComponent(CameraWashDef);
  world.registerTag(CameraTag);
  return world;
}

function spawnCamera(world: EcsWorld): EntityId {
  const id = world.createEntity();
  world.getTag(CameraTag).add(id);
  return id;
}

const washSystem = makeCameraWashSystem<Ctx>({ cameraTag: CameraTag });

const defs = {
  a: {
    enter: (c: Ctx) => c.log.push('a:enter'),
    exit: (c: Ctx) => c.log.push('a:exit'),
  },
  b: {
    enter: (c: Ctx) => c.log.push('b:enter'),
    exit: (c: Ctx) => c.log.push('b:exit'),
  },
};

type Stack = SceneStack<Ctx, typeof defs>;

/** One tick boundary: advance the wash by `dtMs`, then apply the stack. */
function tick(scenes: Stack, ctx: Ctx, dtMs: number): void {
  ctx.dtMs = dtMs;
  washSystem.run(ctx);
  scenes.apply(ctx);
}

function setup(): { camera: EntityId; ctx: Ctx; scenes: Stack } {
  const world = makeWorld();
  const camera = spawnCamera(world);
  const ctx: Ctx = { dtMs: 0, log: [], world };
  return { camera, ctx, scenes: new SceneStack<Ctx, typeof defs>(defs) };
}

describe('makeFadeTransition', () => {
  it('holds the hooks until the fade-out is done, then fades in until the wash clears', () => {
    const { camera, ctx, scenes } = setup();
    const washes = ctx.world.getStore(CameraWashDef);
    scenes.push('a');
    scenes.apply(ctx);
    ctx.log.length = 0;

    scenes.replace('b', undefined, { transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 400 }) });
    scenes.apply(ctx);
    expect(scenes.transitioning).toBe('out');
    expect(washes.get(camera)).toMatchObject({ kind: 'fade', to: 1 });

    tick(scenes, ctx, 200);
    expect(ctx.log).toEqual([]);
    expect(washes.get(camera)!.alpha).toBeCloseTo(0.5);
    expect(scenes.transitioning).toBe('out');

    tick(scenes, ctx, 200);
    expect(ctx.log).toEqual(['a:exit', 'b:enter']);
    expect(scenes.transitioning).toBe('in');
    expect(washes.get(camera)).toMatchObject({ kind: 'fade', to: 0 });
    expect(scenes.busy).toBe(true);

    tick(scenes, ctx, 200);
    expect(scenes.transitioning).toBe('in');
    tick(scenes, ctx, 200);
    expect(washes.has(camera)).toBe(false);
    expect(scenes.transitioning).toBeNull();
    expect(scenes.busy).toBe(false);
  });

  it('uses inDurationMs and color', () => {
    const { camera, ctx, scenes } = setup();
    const washes = ctx.world.getStore(CameraWashDef);
    scenes.push('a', undefined, {
      transition: makeFadeTransition({ cameraTag: CameraTag, color: '#fff', durationMs: 100, inDurationMs: 300 }),
    });
    scenes.apply(ctx);
    expect(washes.get(camera)).toMatchObject({ color: '#fff', durationMs: 300, to: 0 });
  });

  it('fades out over durationMs and in over inDurationMs', () => {
    const { camera, ctx, scenes } = setup();
    const washes = ctx.world.getStore(CameraWashDef);
    scenes.push('a');
    scenes.apply(ctx);
    scenes.replace('b', undefined, {
      transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 100, inDurationMs: 300 }),
    });
    scenes.apply(ctx);
    expect(washes.get(camera)).toMatchObject({ durationMs: 100, to: 1 });
    tick(scenes, ctx, 100);
    expect(washes.get(camera)).toMatchObject({ durationMs: 300, to: 0 });
  });

  it('waits for every tagged camera', () => {
    const { camera, ctx, scenes } = setup();
    const second = spawnCamera(ctx.world);
    const washes = ctx.world.getStore(CameraWashDef);
    scenes.push('a');
    scenes.apply(ctx);
    ctx.log.length = 0;
    scenes.replace('b', undefined, { transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 100 }) });
    scenes.apply(ctx);
    tick(scenes, ctx, 100);
    expect(ctx.log).toEqual(['a:exit', 'b:enter']);
    expect(washes.get(camera)).toMatchObject({ to: 0 });
    expect(washes.get(second)).toMatchObject({ to: 0 });
    tick(scenes, ctx, 100);
    expect(scenes.busy).toBe(false);

    // A second camera whose fade-out has not finished holds the hooks back.
    scenes.replace('a', undefined, { transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 100 }) });
    scenes.apply(ctx);
    washes.set(second, { ...washes.get(second)!, durationMs: 300 });
    tick(scenes, ctx, 100);
    expect(scenes.transitioning).toBe('out');
    tick(scenes, ctx, 200);
    expect(scenes.transitioning).toBe('in');
  });

  it('is done at once with a zero duration', () => {
    const { ctx, scenes } = setup();
    scenes.push('a');
    scenes.apply(ctx);
    ctx.log.length = 0;
    scenes.replace('b', undefined, { transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 0 }) });
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['a:exit', 'b:enter']);
    tick(scenes, ctx, 16);
    expect(scenes.busy).toBe(false);
  });

  it('does not wait for a wash that is not its own fade', () => {
    const { camera, ctx, scenes } = setup();
    const washes = ctx.world.getStore(CameraWashDef);
    scenes.push('a');
    scenes.apply(ctx);
    ctx.log.length = 0;
    scenes.replace('b', undefined, { transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 400 }) });
    scenes.apply(ctx);
    // A flash replaces the camera's one wash, so the fade-out no longer covers the view.
    washes.set(camera, makeCameraFlash({ durationMs: 100 }));
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['a:exit', 'b:enter']);
  });

  it('skips the fade-out on an empty stack but fades in', () => {
    const { camera, ctx, scenes } = setup();
    scenes.push('a', undefined, { transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 400 }) });
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['a:enter']);
    expect(scenes.transitioning).toBe('in');
    expect(ctx.world.getStore(CameraWashDef).get(camera)).toMatchObject({ to: 0 });
  });

  it('does not wait with no tagged camera', () => {
    const { camera, ctx, scenes } = setup();
    ctx.world.destroyEntity(camera);
    scenes.push('a');
    scenes.apply(ctx);
    scenes.replace('b', undefined, { transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 400 }) });
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['a:enter', 'a:exit', 'b:enter']);
    expect(scenes.busy).toBe(false);
    expect(scenes.transitioning).toBeNull();
  });

  it('fades in on a camera respawned after clearAll', () => {
    const { ctx } = setup();
    const swapDefs = {
      a: {},
      b: {
        enter: (c: Ctx) => {
          c.world.clearAll();
          spawnCamera(c.world);
        },
      },
    };
    const swapping = new SceneStack<Ctx, typeof swapDefs>(swapDefs);
    swapping.push('a');
    swapping.apply(ctx);
    swapping.replace('b', undefined, { transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 100 }) });
    swapping.apply(ctx);
    ctx.dtMs = 100;
    washSystem.run(ctx);
    swapping.apply(ctx);
    expect(swapping.transitioning).toBe('in');
    const [newCamera] = [...ctx.world.getTag(CameraTag)];
    expect(ctx.world.getStore(CameraWashDef).get(newCamera!)).toMatchObject({ kind: 'fade', to: 0 });
    washSystem.run(ctx);
    swapping.apply(ctx);
    expect(swapping.transitioning).toBeNull();
    expect(ctx.world.getStore(CameraWashDef).has(newCamera!)).toBe(false);
  });

  it('fades in on the world returned by getWorld after a swap', () => {
    const ctx = { dtMs: 0, log: [], world: makeWorld() } as Ctx;
    spawnCamera(ctx.world);
    let current = ctx.world;
    const defs = {
      a: {},
      b: {
        enter: () => {
          current = makeWorld();
          spawnCamera(current);
        },
      },
    };
    const scenes = new SceneStack<Ctx, typeof defs>(defs, { getWorld: () => current });
    scenes.push('a');
    scenes.apply(ctx);
    scenes.replace('b', undefined, { transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 100 }) });
    scenes.apply(ctx);
    ctx.dtMs = 100;
    washSystem.run(ctx);
    scenes.apply(ctx);
    expect(scenes.transitioning).toBe('in');
    const [camera] = [...current.getTag(CameraTag)];
    expect(current.getStore(CameraWashDef).get(camera!)).toMatchObject({ kind: 'fade', to: 0 });
    ctx.dtMs = 100;
    // The wash system runs on the swapped-in world, where the fade-in lives.
    washSystem.run({ ...ctx, world: current });
    scenes.apply(ctx);
    expect(scenes.transitioning).toBeNull();
    expect(scenes.busy).toBe(false);
  });

  it('removes the held fade when a hook throws', () => {
    const { camera, ctx } = setup();
    const defs = {
      a: {},
      b: { enter: () => { throw new Error('boom'); } },
    };
    const scenes = new SceneStack<Ctx, typeof defs>(defs);
    scenes.push('a');
    scenes.apply(ctx);
    scenes.replace('b', undefined, { transition: makeFadeTransition({ cameraTag: CameraTag, durationMs: 100 }) });
    scenes.apply(ctx);
    ctx.dtMs = 100;
    washSystem.run(ctx);
    expect(() => scenes.apply(ctx)).toThrow('boom');
    expect(ctx.world.getStore(CameraWashDef).has(camera)).toBe(false);
    expect(scenes.busy).toBe(false);
  });
});
