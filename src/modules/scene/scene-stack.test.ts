import type { SceneDef, SceneTransition, SceneTransitionPhase } from './scene-stack';

import { describe, expect, it } from 'vitest';

import { EcsWorld } from '#world';

import { SceneStack } from './scene-stack';
import { SceneScopedDef } from './scoped';

interface Ctx { log: string[]; world: EcsWorld }

function makeCtx(): Ctx {
  const world = new EcsWorld();
  world.registerComponent(SceneScopedDef);
  return { log: [], world };
}

/** Scenes that log every hook as `key:hook`; `overrides` replaces a scene's below. */
function logging(keys: string[], below: Record<string, SceneDef<Ctx>['below']> = {}): Record<string, SceneDef<Ctx, unknown>> {
  const scenes: Record<string, SceneDef<Ctx, unknown>> = {};
  for (const key of keys) {
    scenes[key] = {
      below: below[key],
      cover: ctx => ctx.log.push(`${key}:cover`),
      enter: (ctx, data) => ctx.log.push(data === undefined ? `${key}:enter` : `${key}:enter(${String(data)})`),
      exit: ctx => ctx.log.push(`${key}:exit`),
      uncover: (ctx, result) => ctx.log.push(result === undefined ? `${key}:uncover` : `${key}:uncover(${String(result)})`),
    };
  }
  return scenes;
}

function stackOf(keys: string[], below: Record<string, SceneDef<Ctx>['below']> = {}): SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>> {
  return new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>(logging(keys, below));
}

describe('sceneStack hooks', () => {
  it('push covers the old top, then enters the new scene with its data', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b']);
    scenes.push('a', 1);
    scenes.push('b', 2);
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['a:enter(1)', 'a:cover', 'b:enter(2)']);
    expect(scenes.keys).toEqual(['a', 'b']);
    expect(scenes.top).toBe('b');
    expect(scenes.dataOf('a')).toBe(1);
    expect(scenes.dataOf('b')).toBe(2);
  });

  it('pop exits the top, then uncovers the new top with the result', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b']);
    scenes.push('a');
    scenes.push('b');
    scenes.apply(ctx);
    ctx.log.length = 0;
    scenes.pop('ok');
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['b:exit', 'a:uncover(ok)']);
    expect(scenes.keys).toEqual(['a']);
  });

  it('pop of the last scene leaves an empty stack', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a']);
    scenes.push('a');
    scenes.apply(ctx);
    scenes.pop();
    scenes.apply(ctx);
    expect(scenes.size).toBe(0);
    expect(scenes.top).toBeUndefined();
  });

  it('replace exits the top then enters, and the same key exits and enters again', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b']);
    scenes.push('a', 1);
    scenes.apply(ctx);
    ctx.log.length = 0;
    scenes.replace('b', 2);
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['a:exit', 'b:enter(2)']);
    ctx.log.length = 0;
    scenes.replace('b', 3);
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['b:exit', 'b:enter(3)']);
    expect(scenes.dataOf('b')).toBe(3);
  });

  it('popTo exits every scene above the key, top first, then uncovers the key', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b', 'c']);
    scenes.push('a');
    scenes.push('b');
    scenes.push('c');
    scenes.apply(ctx);
    ctx.log.length = 0;
    scenes.popTo('a', 'back');
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['c:exit', 'b:exit', 'a:uncover(back)']);
    expect(scenes.keys).toEqual(['a']);
  });

  it('popTo the top scene does nothing', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b']);
    scenes.push('a');
    scenes.push('b');
    scenes.apply(ctx);
    ctx.log.length = 0;
    scenes.popTo('b');
    scenes.apply(ctx);
    expect(ctx.log).toEqual([]);
    expect(scenes.keys).toEqual(['a', 'b']);
  });

  it('remove exits a scene in the middle without uncovering anything', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b', 'c']);
    scenes.push('a');
    scenes.push('b');
    scenes.push('c');
    scenes.apply(ctx);
    ctx.log.length = 0;
    scenes.remove('b');
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['b:exit']);
    expect(scenes.keys).toEqual(['a', 'c']);
  });

  it('remove of the top uncovers the new top', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b']);
    scenes.push('a');
    scenes.push('b');
    scenes.apply(ctx);
    ctx.log.length = 0;
    scenes.remove('b');
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['b:exit', 'a:uncover']);
  });

  it('reset exits every scene top first, then enters the key', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b', 'c']);
    scenes.push('a');
    scenes.push('b');
    scenes.apply(ctx);
    ctx.log.length = 0;
    scenes.reset('c', 9);
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['b:exit', 'a:exit', 'c:enter(9)']);
    expect(scenes.keys).toEqual(['c']);
  });

  it('dataOf is undefined for a scene not on the stack', () => {
    expect(stackOf(['a']).dataOf('a')).toBeUndefined();
  });
});

describe('sceneStack deferral', () => {
  it('leaves the stack unchanged until apply, and is busy meanwhile', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a']);
    expect(scenes.busy).toBe(false);
    scenes.push('a');
    expect(scenes.size).toBe(0);
    expect(scenes.busy).toBe(true);
    scenes.apply(ctx);
    expect(scenes.size).toBe(1);
    expect(scenes.busy).toBe(false);
  });

  it('runs requests made by hooks in the same apply, in order', () => {
    const ctx = makeCtx();
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({
      b: { enter: c => c.log.push('b:enter') },
      a: {
        enter: (c) => {
          c.log.push('a:enter');
          scenes.push('b');
        },
      },
    });
    scenes.push('a');
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['a:enter', 'b:enter']);
    expect(scenes.keys).toEqual(['a', 'b']);
  });

  it('checks a hook-made request against the stack as queued so far', () => {
    const ctx = makeCtx();
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({
      a: { enter: () => scenes.push('a') },
    });
    scenes.push('a');
    expect(() => scenes.apply(ctx)).toThrow(/'a'.*already/);
  });

  it('throws when apply is called from a hook', () => {
    const ctx = makeCtx();
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({
      a: { enter: c => scenes.apply(c) },
    });
    scenes.push('a');
    expect(() => scenes.apply(ctx)).toThrow(/apply/);
  });

  it('is busy while a hook runs, and not after apply', () => {
    const ctx = makeCtx();
    const seen: boolean[] = [];
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({
      a: { enter: () => seen.push(scenes.busy) },
    });
    scenes.push('a');
    scenes.apply(ctx);
    expect(seen).toEqual([true]);
    expect(scenes.busy).toBe(false);
  });
});

/** A transition the test finishes by hand. */
function fakeTransition(log: string[]): SceneTransition & { done: Record<SceneTransitionPhase, boolean> } {
  const done = { in: false, out: false };
  return {
    done,
    cancel: () => log.push('t:cancel'),
    isDone: (_world, phase) => done[phase],
    start: (_world, phase) => log.push(`t:start-${phase}`),
  };
}

describe('sceneStack transitions', () => {
  it('holds the hooks until the fade-out is done, and holds later requests until the fade-in is done', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b', 'c']);
    scenes.push('a');
    scenes.apply(ctx);
    ctx.log.length = 0;

    const transition = fakeTransition(ctx.log);
    scenes.replace('b', undefined, { transition });
    scenes.push('c');
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['t:start-out']);
    expect(scenes.transitioning).toBe('out');
    expect(scenes.busy).toBe(true);
    expect(scenes.keys).toEqual(['a']);

    scenes.apply(ctx);
    expect(ctx.log).toEqual(['t:start-out']);

    transition.done.out = true;
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['t:start-out', 'a:exit', 'b:enter', 't:start-in']);
    expect(scenes.transitioning).toBe('in');
    expect(scenes.keys).toEqual(['b']);
    expect(scenes.busy).toBe(true);

    transition.done.in = true;
    scenes.apply(ctx);
    expect(scenes.transitioning).toBeNull();
    expect(scenes.keys).toEqual(['b', 'c']);
    expect(scenes.busy).toBe(false);
  });

  it('skips the fade-out on an empty stack but still fades in', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a']);
    const transition = fakeTransition(ctx.log);
    scenes.push('a', undefined, { transition });
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['a:enter', 't:start-in']);
    expect(scenes.transitioning).toBe('in');
  });

  it('keeps the applied stack during the fade-out for isUpdating and isVisible', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b']);
    scenes.push('a');
    scenes.apply(ctx);
    const transition = fakeTransition(ctx.log);
    scenes.push('b', undefined, { transition });
    scenes.apply(ctx);
    expect(scenes.isUpdating('a')).toBe(true);
    expect(scenes.isVisible('a')).toBe(true);
    expect(scenes.has('b')).toBe(false);
    transition.done.out = true;
    scenes.apply(ctx);
    expect(scenes.isUpdating('a')).toBe(false);
    expect(scenes.isVisible('a')).toBe(false);
  });

  it('does not cancel a transition that never started when a hook throws', () => {
    const ctx = makeCtx();
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({
      a: { enter: () => { throw new Error('boom'); } },
    });
    const transition = fakeTransition(ctx.log);
    scenes.push('a', undefined, { transition });
    expect(() => scenes.apply(ctx)).toThrow('boom');
    expect(ctx.log).toEqual([]);
  });

  it('cancels the transition when a hook throws', () => {
    const ctx = makeCtx();
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({
      a: {},
      b: { enter: () => { throw new Error('boom'); } },
    });
    scenes.push('a');
    scenes.apply(ctx);
    const transition = fakeTransition(ctx.log);
    transition.done.out = true;
    scenes.replace('b', undefined, { transition });
    expect(() => scenes.apply(ctx)).toThrow('boom');
    expect(ctx.log).toEqual(['t:start-out', 't:cancel']);
    expect(scenes.transitioning).toBeNull();
    expect(scenes.busy).toBe(false);
  });
});

describe('sceneStack layers', () => {
  it('isUpdating needs every scene above to run, isVisible needs run or pause', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b', 'c'], { b: 'run', c: 'pause' });
    scenes.push('a');
    scenes.push('b');
    scenes.push('c');
    scenes.apply(ctx);
    expect(scenes.isUpdating('c')).toBe(true);
    expect(scenes.isUpdating('b')).toBe(false);
    expect(scenes.isUpdating('a')).toBe(false);
    expect(scenes.isVisible('c')).toBe(true);
    expect(scenes.isVisible('b')).toBe(true);
    expect(scenes.isVisible('a')).toBe(true);
  });

  it('defaults below to sleep', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b']);
    scenes.push('a');
    scenes.push('b');
    scenes.apply(ctx);
    expect(scenes.isUpdating('a')).toBe(false);
    expect(scenes.isVisible('a')).toBe(false);
    expect(scenes.isUpdating('b')).toBe(true);
  });

  it('a sleep layer hides everything beneath it, even through a run layer', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b', 'c'], { b: 'run', c: 'sleep' });
    scenes.push('a');
    scenes.push('b');
    scenes.push('c');
    scenes.apply(ctx);
    expect(scenes.isVisible('a')).toBe(false);
    expect(scenes.isVisible('b')).toBe(false);
  });

  it('a key not on the stack is neither updating nor visible', () => {
    const scenes = stackOf(['a']);
    expect(scenes.isUpdating('a')).toBe(false);
    expect(scenes.isVisible('a')).toBe(false);
    expect(scenes.isUpdating('nope')).toBe(false);
  });
});

describe('sceneStack request errors', () => {
  it('throws at once, naming the key', () => {
    const scenes = stackOf(['a', 'b']);
    expect(() => scenes.push('nope')).toThrow(/Unknown scene 'nope'/);
    expect(() => scenes.pop()).toThrow(/empty/);
    expect(() => scenes.replace('a')).toThrow(/'a'.*empty/);
    expect(() => scenes.popTo('a')).toThrow(/'a'.*not on the stack/);
    expect(() => scenes.remove('a')).toThrow(/'a'.*not on the stack/);
    scenes.push('a');
    expect(() => scenes.push('a')).toThrow(/'a'.*already/);
    expect(() => scenes.remove('b')).toThrow(/'b'/);
    expect(() => scenes.reset('nope')).toThrow(/Unknown scene 'nope'/);
  });

  it('checks against the stack as the queued requests will leave it', () => {
    const scenes = stackOf(['a', 'b']);
    scenes.push('a');
    scenes.pop();
    expect(() => scenes.pop()).toThrow(/empty/);
    scenes.push('a');
    scenes.push('b');
    expect(() => scenes.replace('a')).toThrow(/'a'.*already/);
    scenes.remove('a');
    expect(() => scenes.popTo('a')).toThrow(/'a'/);
  });

  it('a rejected request leaves the queue and the check unchanged', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a', 'b']);
    scenes.push('a');
    scenes.push('b');
    expect(() => scenes.push('a')).toThrow();
    expect(() => scenes.replace('a')).toThrow();
    expect(() => scenes.popTo('nope')).toThrow();
    expect(() => scenes.remove('nope')).toThrow();
    expect(() => scenes.reset('nope')).toThrow();
    scenes.pop();
    scenes.apply(ctx);
    expect(scenes.keys).toEqual(['a']);
  });

  it('accepts reset on an empty stack and a replace by the top key', () => {
    const ctx = makeCtx();
    const scenes = stackOf(['a']);
    scenes.reset('a');
    scenes.replace('a');
    scenes.apply(ctx);
    expect(scenes.keys).toEqual(['a']);
  });
});

describe('sceneStack hook errors', () => {
  it('propagates, keeps the hooks already run, empties the queue and resets busy', () => {
    const ctx = makeCtx();
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({
      a: { enter: c => c.log.push('a:enter') },
      b: { enter: () => { throw new Error('boom'); } },
      c: { enter: c => c.log.push('c:enter') },
    });
    scenes.push('a');
    scenes.push('b');
    scenes.push('c');
    expect(() => scenes.apply(ctx)).toThrow('boom');
    expect(ctx.log).toEqual(['a:enter']);
    expect(scenes.busy).toBe(false);
    expect(scenes.transitioning).toBeNull();
    scenes.apply(ctx);
    expect(ctx.log).toEqual(['a:enter']);
    expect(() => scenes.push('c')).not.toThrow();
  });

  it('leaves a scene whose exit threw on the stack, with its scoped entities', () => {
    const ctx = makeCtx();
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({
      a: { exit: () => { throw new Error('boom'); } },
    });
    scenes.push('a');
    scenes.apply(ctx);
    const id = ctx.world.createEntity();
    ctx.world.getStore(SceneScopedDef).set(id, { scene: 'a' });
    scenes.pop();
    expect(() => scenes.apply(ctx)).toThrow('boom');
    expect(scenes.keys).toEqual(['a']);
    expect(ctx.world.isAlive(id)).toBe(true);
  });

  it('checks the next request against the applied stack after an error', () => {
    const ctx = makeCtx();
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({
      a: {},
      b: { enter: () => { throw new Error('boom'); } },
    });
    scenes.push('a');
    scenes.apply(ctx);
    scenes.push('b');
    expect(() => scenes.apply(ctx)).toThrow('boom');
    expect(scenes.keys).toEqual(['a', 'b']);
    expect(() => scenes.push('b')).toThrow(/already/);
  });
});

describe('sceneStack scoped entities', () => {
  function scopedTo(ctx: Ctx, scene: string): number {
    const id = ctx.world.createEntity();
    ctx.world.getStore(SceneScopedDef).set(id, { scene });
    return id as number;
  }

  it('destroys the exiting scene\'s entities and no others', () => {
    const ctx = makeCtx();
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({ a: {}, b: {} });
    scenes.push('a');
    scenes.push('b');
    scenes.apply(ctx);
    const inA = scopedTo(ctx, 'a');
    const inB = scopedTo(ctx, 'b');
    const free = ctx.world.createEntity();
    expect(ctx.world.entityCount()).toBe(3);
    scenes.pop();
    scenes.apply(ctx);
    expect(ctx.world.isAlive(inB as never)).toBe(false);
    expect(ctx.world.isAlive(inA as never)).toBe(true);
    expect(ctx.world.isAlive(free)).toBe(true);
  });

  it('keeps a covered scene\'s entities', () => {
    const ctx = makeCtx();
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({ a: {}, b: {} });
    scenes.push('a');
    scenes.apply(ctx);
    const inA = scopedTo(ctx, 'a');
    scenes.push('b');
    scenes.apply(ctx);
    expect(ctx.world.isAlive(inA as never)).toBe(true);
  });

  it('destroys them after exit runs, so exit still sees them', () => {
    const ctx = makeCtx();
    let aliveInExit = false;
    let id = 0;
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({
      a: { exit: (c) => { aliveInExit = c.world.isAlive(id as never); } },
    });
    scenes.push('a');
    scenes.apply(ctx);
    id = scopedTo(ctx, 'a');
    scenes.pop();
    scenes.apply(ctx);
    expect(aliveInExit).toBe(true);
    expect(ctx.world.isAlive(id as never)).toBe(false);
  });

  it('works without the component registered', () => {
    const world = new EcsWorld();
    const ctx: Ctx = { log: [], world };
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({ a: {} });
    scenes.push('a');
    scenes.pop();
    expect(() => scenes.apply(ctx)).not.toThrow();
  });

  it('uses getWorld when given', () => {
    const ctx = makeCtx();
    const other = new EcsWorld();
    other.registerComponent(SceneScopedDef);
    const id = other.createEntity();
    other.getStore(SceneScopedDef).set(id, { scene: 'a' });
    const scenes = new SceneStack<Ctx, Record<string, SceneDef<Ctx, unknown>>>({ a: {} }, { getWorld: () => other });
    scenes.push('a');
    scenes.pop();
    scenes.apply(ctx);
    expect(other.isAlive(id)).toBe(false);
  });
});

describe('sceneStack typing', () => {
  const scenes = {
    level: { enter: (_ctx: Ctx, _data: { level: number }) => {} },
    optional: { enter: (_ctx: Ctx, _data?: { n: number }) => {} },
    pause: { below: 'pause' as const },
    title: { enter: (_ctx: Ctx) => {} },
  } satisfies Record<string, SceneDef<Ctx, never>>;

  it('checks data against the scene\'s enter', () => {
    const stack = new SceneStack<Ctx, typeof scenes>(scenes);
    stack.push('level', { level: 2 });
    stack.push('pause');
    stack.push('title', undefined, {});
    stack.push('optional');
    new SceneStack<Ctx, typeof scenes>(scenes).reset('level', { level: 1 });
    const other = new SceneStack<Ctx, typeof scenes>(scenes);
    other.push('title');
    other.replace('level', { level: 1 });
    const level: { level: number } | undefined = stack.dataOf('level');
    expect(level).toBeUndefined();
    // Type-only: never called.
    const rejected = (): void => {
      // @ts-expect-error a wrong shape
      stack.push('level', { level: 'two' });
      // @ts-expect-error missing required data
      stack.push('level');
      // @ts-expect-error unknown key
      stack.push('nope');
      // @ts-expect-error a scene that takes no data does not take any
      stack.push('title', 5);
      // @ts-expect-error replace checks data too
      stack.replace('level');
      // @ts-expect-error reset checks data too
      stack.reset('level');
    };
    expect(rejected).toBeTypeOf('function');
  });
});
