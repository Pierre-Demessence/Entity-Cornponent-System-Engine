# @pierre/ecs/modules/scene

A stack of scenes: title, level, pause menu, dialog. Push, pop and replace
screens between ticks, freeze what sits under a pause, and destroy a scene's
entities when it leaves.

A scene is a bundle of hooks, not a world. Every scene shares the game's one
world and scheduler, and systems opt in to a scene with `runIf`. The stack
replaces a game's hand-kept `phase` string or `dead` flag.

## API

```ts
type SceneBelow = 'run' | 'pause' | 'sleep';

interface SceneDef<TCtx, TData = void> {
  below?: SceneBelow;                                   // default 'sleep'
  enter?: (ctx: TCtx, data: TData) => void;
  exit?: (ctx: TCtx) => void;
  cover?: (ctx: TCtx) => void;
  uncover?: (ctx: TCtx, result: unknown) => void;
}

interface SceneRequestOptions { transition?: SceneTransition }
interface SceneStackOptions { getWorld?: () => EcsWorld }

class SceneStack<TCtx extends { world: EcsWorld }, TScenes extends Record<string, SceneDef<TCtx, any>>> {
  constructor(scenes: TScenes, options?: SceneStackOptions);

  // Requests: queued, applied by apply(). Each throws at once on a bad shape.
  push(key, data?, options?): void;
  pop(result?, options?): void;
  replace(key, data?, options?): void;
  popTo(key, result?, options?): void;
  remove(key, options?): void;
  reset(key, data?, options?): void;
  apply(ctx: TCtx): void;

  // Queries read the applied stack.
  readonly top: string | undefined;
  readonly keys: readonly string[];      // bottom to top
  readonly size: number;
  has(key: string): boolean;
  dataOf(key): TData | undefined;        // what the scene entered with
  isUpdating(key: string): boolean;
  isVisible(key: string): boolean;
  readonly busy: boolean;
  readonly transitioning: 'out' | 'in' | null;
}

interface SceneScoped { scene: string }
const SceneScopedDef: ComponentDef<SceneScoped>;      // registered as 'sceneScoped'

interface SceneTransition {
  start(world: EcsWorld, phase: 'out' | 'in'): void;
  isDone(world: EcsWorld, phase: 'out' | 'in'): boolean;
  cancel(world: EcsWorld): void;
}

interface FadeTransitionOptions {
  cameraTag: TagDef;
  durationMs: number;
  color?: string;          // default '#000'
  inDurationMs?: number;   // default durationMs
}

function makeFadeTransition(options: FadeTransitionOptions): SceneTransition;

function transferEntities(
  to: EcsWorld,
  from: EcsWorld,
  ids: readonly EntityId[],
  componentNames?: readonly string[],
): void;
```

`push('level', { level: 2 })` type-checks against the data the `level` scene's
`enter` takes. A wrong shape does not compile, and a scene whose `enter` takes no
data needs none.

## Usage

```ts
import type { EcsWorld } from '@pierre/ecs';
import type { SceneDef } from '@pierre/ecs/modules/scene';
import { SceneScopedDef, SceneStack } from '@pierre/ecs/modules/scene';

interface Ctx { world: EcsWorld }

const defs = {
  level: {
    enter: (ctx: Ctx, data: { level: number }) => startLevel(ctx, data.level),
  },
  pause: {
    below: 'pause',
    enter: (ctx: Ctx) => {
      const id = ctx.world.createEntity();
      ctx.world.getStore(SceneScopedDef).set(id, { scene: 'pause' });
    },
  },
} satisfies Record<string, SceneDef<Ctx, never>>;

const scenes = new SceneStack<Ctx, typeof defs>(defs);

// Boot, then once per tick boundary:
scenes.push('level', { level: 1 });
scenes.apply(ctx);

// During a tick, e.g. from the pause key:
if (!scenes.busy) {
  if (scenes.top === 'pause')
    scenes.pop();
  else
    scenes.push('pause');
}
```

Register `SceneScopedDef` on the world to use scoped entities.

## The boundary

A request never changes the stack. It queues, and `apply(ctx)` runs the queue
at the tick boundary (`TickRunner`'s `onTickComplete`) and once at boot, so a
change never lands inside a tick. Call `apply` every boundary, not only when
something was requested: it also advances a running transition.

- Requests are checked against the stack as the queued requests will leave it.
  An unknown key, a `push` of a key already there, `pop` or `replace` on an
  empty stack, and `popTo` or `remove` of a key not there throw at once and name
  the key. So `apply` never fails on a request's shape. An empty stack is
  legal.
- Requests made by hooks run in the same `apply`, in order. `apply` called from
  a hook throws.
- `busy` is true from a request until it, and its transition, are done. Games
  check it before requesting again; the stack does not de-duplicate.

## Hooks

| Request | Hooks, in order |
| --- | --- |
| `push(key, data)` | old top `cover`, new `enter(data)` |
| `pop(result)` | top `exit`, new top `uncover(result)` |
| `replace(key, data)` | top `exit`, new `enter(data)` (the same key exits and enters again) |
| `popTo(key, result)` | each scene above `key` `exit`, top first, then `key` `uncover(result)`; nothing when `key` is the top |
| `remove(key)` | that scene's `exit`, then the new top's `uncover` only if it was the top |
| `reset(key, data)` | every scene `exit`, top first, then `key` `enter(data)` |

A scene is on the stack while its `enter` and `exit` run, so `enter` can spawn
entities scoped to itself and `exit` still sees them.

When a hook throws during `apply`, the error propagates, the hooks that already
ran stay done, the queue is emptied, `busy` and `transitioning` reset and the
running transition is cancelled. The stack then holds exactly what the hooks
that ran left: a scene whose `enter` threw is on it, and a scene whose `exit`
threw is still on it, with its scoped entities. The game decides what to do
next; the stack does not roll back.

## Layers

`below` is set on the scene that sits on top and says what the scenes beneath it do.

| `below` | Beneath it |
| --- | --- |
| `'run'` | updates and is drawn (a HUD over a level) |
| `'pause'` | frozen but drawn (a pause menu) |
| `'sleep'` | frozen and hidden (a full-screen scene; the default) |

`isUpdating(key)` is true when every scene above `key` has `below: 'run'`;
`isVisible(key)` when every scene above has `'run'` or `'pause'`. A key not on
the stack is neither. Both read the applied stack, so neither changes while a
transition is covering the view.

Gate systems with `runIf`, and draw from `isVisible`:

```ts
import type { EcsWorld, SchedulableSystem } from '@pierre/ecs';
import type { SceneStack } from '@pierre/ecs/modules/scene';

declare const scenes: SceneStack<{ world: EcsWorld }, { level: object }>;
declare const movement: SchedulableSystem<{ world: EcsWorld }>;

scheduler.add({ ...movement, runIf: () => scenes.isUpdating('level') });
```

## Scoped entities

`SceneScopedDef` ties an entity to a scene key. When that scene exits, the stack
destroys every entity naming it, right after the `exit` hook. A covered scene
keeps its entities, and entities scoped to other scenes stay. An entity carried
into a new world, such as a player moved between floors, must not be scoped.

## Carrying entities across worlds

When an `enter` builds a new world, `transferEntities` moves the entities that
survive it (the player, an inventory) with `EcsWorld.transferEntity` semantics:
each keeps its id, values are deep-copied, and components travel only if the
destination registers them (restrict them with `componentNames`). Tags do not
travel; re-add the ones that follow an entity. Such an entity must not carry
`SceneScopedDef`, or the old scene's exit would destroy it before the move.

## Worlds

The scoped entities and any transition use `ctx.world`, or `getWorld()` when
given, read at each use. Pass `getWorld` when a scene's `enter` builds a new
world and stores it elsewhere.

## Transitions

A request's `transition` option takes a `SceneTransition`: `start('out')` runs
when the request is reached, the hooks run once `isDone('out')` is true, then
`start('in')` runs on the world current after them and later requests wait
until `isDone('in')`. The stack never advances time; it only polls at `apply`.
On an empty stack the fade-out is skipped, since there is nothing to cover.
`cancel` runs when a hook throws after the transition started, and must tolerate a phase that never ran.

### Fade

`makeFadeTransition` fades every `cameraTag` camera to a colour before the change
and back after it, with [`modules/camera`](../camera/README.md)'s fade; the
module depends on `modules/camera` for it.

```ts
import type { EcsWorld, TagDef } from '@pierre/ecs';
import type { SceneDef, SceneStack } from '@pierre/ecs/modules/scene';
import { CameraWashDef, makeCameraWashSystem } from '@pierre/ecs/modules/camera';
import { makeFadeTransition } from '@pierre/ecs/modules/scene';

declare const CameraTag: TagDef;
declare const scenes: SceneStack<{ dtMs: number, world: EcsWorld }, { level: SceneDef<{ dtMs: number, world: EcsWorld }, { level: number }> }>;

world.registerComponent(CameraWashDef);
// Not gated by scenes: it must keep running through the fade.
scheduler.add(makeCameraWashSystem({ cameraTag: CameraTag }));

const fade = makeFadeTransition({ cameraTag: CameraTag, durationMs: 400 });
scenes.replace('level', { level: 2 }, { transition: fade });
```

The game draws the wash after the world, as the camera README shows. The fade-out
is done when every camera's wash has run its full length; the hooks then run and
a fade-in starts on the cameras of the world current after them, so a camera that
`enter` respawns after `clearAll` fades in too. The fade-in is done when those
washes have cleared. With no tagged camera both halves are done at once.

The transition owns the wash of every tagged camera while it runs:

- A flash set on a tagged camera replaces the fade, so a fade-out is treated as
  done and the hooks run with the view uncovered. Skip flashes during a change.
- A camera spawned after the fade-out started has no wash and is not waited for;
  it is covered only by the fade-in.
- `cancel` removes the fade from every tagged camera, a game's own included.

Import via `@pierre/ecs/modules/scene`. Depends on
[`modules/camera`](../camera/README.md) (`makeFadeTransition` uses its fade and
wash).
