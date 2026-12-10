import type { EcsWorld, EntityId } from '#index';
import type { SceneScoped } from './scoped';

import { SceneScopedDef } from './scoped';

/** How the scenes beneath a scene behave while it is on top of them. */
export type SceneBelow = 'pause' | 'run' | 'sleep';

/**
 * One screen of a game: a title, a level, a pause menu, a dialog. Every hook is
 * optional. `TData` is what the scene is entered with, the second parameter of
 * its `enter`.
 */
export interface SceneDef<TCtx, TData = void> {
  /**
   * What the scenes below this one do while it is on top: `'run'` keeps them
   * updating and drawn, `'pause'` freezes them but keeps them drawn, `'sleep'`
   * freezes and hides them. Default `'sleep'`.
   */
  below?: SceneBelow;
  /** A scene was pushed over this one. */
  cover?: (ctx: TCtx) => void;
  /** The scene was pushed, replaced in, or reset to. */
  enter?: (ctx: TCtx, data: TData) => void;
  /** The scene is leaving the stack; its scoped entities are destroyed right after. */
  exit?: (ctx: TCtx) => void;
  /** The scene above this one left; `result` is what `pop` or `popTo` was given. */
  uncover?: (ctx: TCtx, result: unknown) => void;
}

/** Which half of a change a {@link SceneTransition} is asked about. */
export type SceneTransitionPhase = 'in' | 'out';

/**
 * A visual cover for a stack change: it plays out before the hooks run and in
 * after them. The {@link SceneStack} polls `isDone` at each `apply`; it never
 * advances time itself.
 */
export interface SceneTransition {
  /** Remove whatever the transition put on screen; called when a hook throws after `start` ran. Must tolerate a phase that was never started. */
  cancel: (world: EcsWorld) => void;
  /** Whether `phase` has finished. Polled at each `apply` until it returns `true`. */
  isDone: (world: EcsWorld, phase: SceneTransitionPhase) => boolean;
  /** Begin `phase`. `'out'` runs before the hooks, `'in'` after, on the world current at that point. */
  start: (world: EcsWorld, phase: SceneTransitionPhase) => void;
}

/** Options every {@link SceneStack} request accepts. */
export interface SceneRequestOptions {
  /** Play this transition around the change; none by default. */
  transition?: SceneTransition;
}

/** Options for {@link SceneStack}. */
export interface SceneStackOptions {
  /**
   * The world scoped entities are destroyed in and transitions run on, read at
   * each use. Default: `ctx.world`. Pass it when a scene's `enter` swaps the
   * game's world.
   */
  getWorld?: () => EcsWorld;
}

/** What {@link SceneStack} needs from the game's context: its world. */
export interface SceneCtx { world: EcsWorld }

/** The scenes a {@link SceneStack} is built from, by key. */
// `any` is the "enters with anything" bound; SceneData reads each scene's real
// data type back from its own `enter`.

export type SceneMap<TCtx> = Record<string, SceneDef<TCtx, any>>;

// Read from the parameter list, not by inference: a `data` parameter that
// accepts `void` (including `unknown`) would otherwise look like no parameter.
type SceneData<TDef> = TDef extends { enter?: infer F }
  ? NonNullable<F> extends (...args: infer P) => unknown
    ? P extends { length: 1 } ? void : P[1]
    : void
  : void;

type DataOf<TScenes, K extends keyof TScenes> = SceneData<TScenes[K]>;

/** The `data` and options arguments of a request; `data` may be left out when the scene's `enter` takes none. */
export type SceneRequestArgs<TData> = [undefined] extends [TData]
  ? [data?: TData, options?: SceneRequestOptions]
  : [data: TData, options?: SceneRequestOptions];

type SceneKey<TScenes> = keyof TScenes & string;

type SceneRequest
  = | { data: unknown; key: string; options: SceneRequestOptions | undefined; type: 'push' | 'replace' | 'reset' }
    | { key: string; options: SceneRequestOptions | undefined; result: unknown; type: 'popTo' }
    | { key: string; options: SceneRequestOptions | undefined; type: 'remove' }
    | { options: SceneRequestOptions | undefined; result: unknown; type: 'pop' };

interface StackEntry {
  data: unknown;
  key: string;
}

/**
 * A stack of scenes. A game declares its screens as {@link SceneDef}s and moves
 * between them with `push`, `pop`, `replace`, `popTo`, `remove` and `reset`.
 *
 * A request only queues; the stack changes when the game calls `apply(ctx)`
 * between ticks (and once at boot), so a change never lands inside a tick.
 * Requests are checked when made and throw at once on a shape that cannot
 * apply, so `apply` never fails on a request itself.
 *
 * A scene is on the stack while its `enter` and `exit` hooks run. Systems opt
 * into a scene with `runIf: () => scenes.isUpdating('level')`; the render loop
 * reads `isVisible`.
 */
export class SceneStack<TCtx extends SceneCtx, TScenes extends SceneMap<TCtx>> {
  private activeTransition: SceneTransition | null = null;
  private applying = false;
  private fadePhase: SceneTransitionPhase | null = null;
  private readonly getWorld: (() => EcsWorld) | undefined;
  /** Whether the head request's fade-out has started, or was skipped on an empty stack. */
  private headOut: 'skipped' | 'started' | null = null;
  /** The stack as the queued requests will leave it, for checking each new request. */
  private projected: string[] = [];
  private readonly queue: SceneRequest[] = [];
  private readonly scenes: TScenes;
  private readonly stack: StackEntry[] = [];

  constructor(scenes: TScenes, options: SceneStackOptions = {}) {
    this.scenes = scenes;
    this.getWorld = options.getWorld;
  }

  private abort(ctx: TCtx): void {
    this.queue.length = 0;
    this.projected = this.stack.map(entry => entry.key);
    this.headOut = null;
    this.fadePhase = null;
    const transition = this.activeTransition;
    this.activeTransition = null;
    transition?.cancel(this.worldOf(ctx));
  }

  /**
   * Run the queued requests in order, and poll the running transition. Call it
   * at the tick boundary and once at boot. It stops at a request whose
   * transition has not finished covering the view, and resumes at the next call.
   * A hook that throws propagates from here after the queue is emptied and the
   * transition cancelled. Calling it from a hook throws.
   */
  apply(ctx: TCtx): void {
    if (this.applying)
      throw new Error('SceneStack.apply called from a scene hook');
    this.applying = true;
    try {
      this.drain(ctx);
    }
    catch (error) {
      this.abort(ctx);
      throw error;
    }
    finally {
      this.applying = false;
    }
  }

  private assertKnown(key: string): void {
    if (!Object.hasOwn(this.scenes, key))
      throw new Error(`Unknown scene '${key}'`);
  }

  /** A request is queued or running, or its transition is still fading in. */
  get busy(): boolean {
    return this.applying || this.queue.length > 0 || this.fadePhase === 'in';
  }

  /** Start the head request's fade-out, or poll it; `true` once the view is covered and the hooks may run. */
  private coverView(ctx: TCtx, transition: SceneTransition): boolean {
    if (this.headOut === null) {
      if (this.stack.length === 0) {
        this.headOut = 'skipped';
      }
      else {
        this.headOut = 'started';
        this.activeTransition = transition;
        this.fadePhase = 'out';
        transition.start(this.worldOf(ctx), 'out');
      }
    }
    if (this.headOut === 'started' && !transition.isDone(this.worldOf(ctx), 'out'))
      return false;
    this.fadePhase = null;
    return true;
  }

  /** The data scene `key` entered with, or `undefined` when it is not on the stack. */
  dataOf<K extends SceneKey<TScenes>>(key: K): DataOf<TScenes, K> | undefined {
    return this.stack.find(entry => entry.key === key)?.data as DataOf<TScenes, K> | undefined;
  }

  private destroyScoped(world: EcsWorld, key: string): void {
    const store = world.getStoreByName(SceneScopedDef.name);
    if (!store)
      return;
    const doomed: EntityId[] = [];
    for (const [id, scoped] of store.entries()) {
      if ((scoped as SceneScoped).scene === key)
        doomed.push(id);
    }
    for (const id of doomed)
      world.destroyEntity(id);
  }

  private drain(ctx: TCtx): void {
    for (;;) {
      if (this.fadePhase === 'in') {
        if (!this.activeTransition!.isDone(this.worldOf(ctx), 'in'))
          return;
        this.activeTransition = null;
        this.fadePhase = null;
      }
      const request = this.queue[0];
      if (!request)
        return;
      const transition = request.options?.transition;
      if (transition && !this.coverView(ctx, transition))
        return;
      this.queue.shift();
      this.headOut = null;
      this.run(ctx, request);
      if (transition) {
        this.activeTransition = transition;
        this.fadePhase = 'in';
        transition.start(this.worldOf(ctx), 'in');
      }
    }
  }

  private enterScene(ctx: TCtx, key: string, data: unknown): void {
    this.stack.push({ data, key });
    this.scenes[key]!.enter?.(ctx, data);
  }

  private exitScene(ctx: TCtx, key: string): void {
    this.scenes[key]!.exit?.(ctx);
    this.destroyScoped(this.worldOf(ctx), key);
    this.stack.splice(this.stack.findIndex(entry => entry.key === key), 1);
  }

  /** Whether `key` is on the applied stack. */
  has(key: string): boolean {
    return this.stack.some(entry => entry.key === key);
  }

  /** Whether `key` is on the applied stack and every scene above it lets it run (`below: 'run'`). */
  isUpdating(key: string): boolean {
    return this.layerAbove(key, below => below === 'run');
  }

  /** Whether `key` is on the applied stack and every scene above it leaves it drawn (`'run'` or `'pause'`). */
  isVisible(key: string): boolean {
    return this.layerAbove(key, below => below !== 'sleep');
  }

  /** Scene keys from the bottom to the top of the applied stack. */
  get keys(): readonly string[] {
    return this.stack.map(entry => entry.key);
  }

  private layerAbove(key: string, allows: (below: SceneBelow) => boolean): boolean {
    const index = this.stack.findIndex(entry => entry.key === key);
    if (index < 0)
      return false;
    for (let i = index + 1; i < this.stack.length; i++) {
      if (!allows(this.scenes[this.stack[i]!.key]!.below ?? 'sleep'))
        return false;
    }
    return true;
  }

  /** Leave the top scene and uncover the one below with `result`. */
  pop(result?: unknown, options?: SceneRequestOptions): void {
    if (this.projected.length === 0)
      throw new Error('Cannot pop: the stack is empty');
    this.projected.pop();
    this.queue.push({ options, result, type: 'pop' });
  }

  /** Leave the scenes above `key`, top first, then uncover `key` with `result`. Nothing happens when `key` is the top. */
  popTo<K extends SceneKey<TScenes>>(key: K, result?: unknown, options?: SceneRequestOptions): void {
    const index = this.projected.indexOf(key);
    if (index < 0)
      throw new Error(`Cannot popTo scene '${key}': it is not on the stack`);
    this.projected.length = index + 1;
    this.queue.push({ key, options, result, type: 'popTo' });
  }

  /** Cover the top scene with `key`, entered with `data`. */
  push<K extends SceneKey<TScenes>>(key: K, ...args: SceneRequestArgs<DataOf<TScenes, K>>): void {
    this.assertKnown(key);
    if (this.projected.includes(key))
      throw new Error(`Cannot push scene '${key}': it is already on the stack`);
    this.projected.push(key);
    this.queue.push({ data: args[0], key, options: args[1], type: 'push' });
  }

  /** Leave scene `key` wherever it is on the stack; uncover the new top when it was the top. */
  remove<K extends SceneKey<TScenes>>(key: K, options?: SceneRequestOptions): void {
    const index = this.projected.indexOf(key);
    if (index < 0)
      throw new Error(`Cannot remove scene '${key}': it is not on the stack`);
    this.projected.splice(index, 1);
    this.queue.push({ key, options, type: 'remove' });
  }

  /** Leave the top scene and enter `key` in its place; the same key leaves and enters again. */
  replace<K extends SceneKey<TScenes>>(key: K, ...args: SceneRequestArgs<DataOf<TScenes, K>>): void {
    this.assertKnown(key);
    if (this.projected.length === 0)
      throw new Error(`Cannot replace with scene '${key}': the stack is empty (use push)`);
    if (this.projected.includes(key) && this.projected.indexOf(key) !== this.projected.length - 1)
      throw new Error(`Cannot replace with scene '${key}': it is already on the stack`);
    this.projected[this.projected.length - 1] = key;
    this.queue.push({ data: args[0], key, options: args[1], type: 'replace' });
  }

  /** Leave every scene, top first, then enter `key` with `data` on an empty stack. */
  reset<K extends SceneKey<TScenes>>(key: K, ...args: SceneRequestArgs<DataOf<TScenes, K>>): void {
    this.assertKnown(key);
    this.projected = [key];
    this.queue.push({ data: args[0], key, options: args[1], type: 'reset' });
  }

  private run(ctx: TCtx, request: SceneRequest): void {
    switch (request.type) {
      case 'pop':
        this.exitScene(ctx, this.stack.at(-1)!.key);
        this.uncoverTop(ctx, request.result);
        break;
      case 'popTo': {
        const exiting = this.stack.length - 1 - this.stack.findIndex(entry => entry.key === request.key);
        for (let i = 0; i < exiting; i++)
          this.exitScene(ctx, this.stack.at(-1)!.key);
        if (exiting > 0)
          this.uncoverTop(ctx, request.result);
        break;
      }
      case 'push': {
        const covered = this.stack.at(-1);
        if (covered)
          this.scenes[covered.key]!.cover?.(ctx);
        this.enterScene(ctx, request.key, request.data);
        break;
      }
      case 'remove': {
        const wasTop = this.stack.at(-1)!.key === request.key;
        this.exitScene(ctx, request.key);
        if (wasTop)
          this.uncoverTop(ctx, undefined);
        break;
      }
      case 'replace':
        this.exitScene(ctx, this.stack.at(-1)!.key);
        this.enterScene(ctx, request.key, request.data);
        break;
      case 'reset':
        while (this.stack.length > 0)
          this.exitScene(ctx, this.stack.at(-1)!.key);
        this.enterScene(ctx, request.key, request.data);
        break;
    }
  }

  get size(): number {
    return this.stack.length;
  }

  /** The top scene's key, or `undefined` on an empty stack. */
  get top(): string | undefined {
    return this.stack.at(-1)?.key;
  }

  /** `'out'` while a transition covers the view before its change, `'in'` while it uncovers it after; `null` otherwise. */
  get transitioning(): SceneTransitionPhase | null {
    return this.fadePhase;
  }

  private uncoverTop(ctx: TCtx, result: unknown): void {
    const top = this.stack.at(-1);
    if (top)
      this.scenes[top.key]!.uncover?.(ctx, result);
  }

  private worldOf(ctx: TCtx): EcsWorld {
    return this.getWorld ? this.getWorld() : ctx.world;
  }
}
