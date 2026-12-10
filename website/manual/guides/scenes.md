# Scenes: screens and level changes between ticks

A game is more than one screen: a title, a level, a pause menu, a dialog. Moving
between them by tearing down one world and building another is exactly what a
running tick cannot tolerate: a system half-way through iterating a store would
find its world replaced underneath it. `modules/scene` keeps the screens on a
stack and moves between them at the tick boundary.

## The rule first

A tick is atomic. Destroys, events and lifecycle work all drain at the end of the
tick, so a system never observes a partially-changed world. Changing the screen
is the largest possible change, so it happens at the same boundary, never inside
a system.

A request to change screens only queues. The stack changes when you call
`scenes.apply(ctx)` between ticks.

## Declare scenes, then push and pop

```ts
import type { EcsWorld } from '@pierre/ecs';
import { SceneStack } from '@pierre/ecs/modules/scene';

interface Ctx { world: EcsWorld }

const defs = {
  level: {
    enter: (ctx: Ctx, data: { level: number }) => buildLevel(ctx.world, data.level),
  },
  pause: {
    below: 'pause' as const,
  },
};

const scenes = new SceneStack<Ctx, typeof defs>(defs);

// Boot, then every tick boundary (for `TickRunner`, `onTickComplete`):
scenes.push('level', { level: 1 });
scenes.apply(ctx);

// Inside a system, when the level is cleared:
scenes.replace('level', { level: 2 });

// From the pause key:
scenes.push('pause');
```

`push('level', { level: 2 })` is type-checked against what the `level` scene's
`enter` takes. A scene's hooks are `enter`, `exit`, `cover` (something was pushed
over it) and `uncover` (it is on top again). A request that cannot apply, such as
a `pop` on an empty stack, throws where it is made.

## Freeze what sits under a pause

`below` says what the scenes beneath a scene do while it is on top: `'run'` keeps
them updating and drawn, `'pause'` freezes them but keeps them drawn, `'sleep'`
(the default) freezes and hides them. Systems opt in with `runIf`:

```ts
import type { EcsWorld, SchedulableSystem } from '@pierre/ecs';
import type { SceneStack } from '@pierre/ecs/modules/scene';

declare const scenes: SceneStack<{ world: EcsWorld }, { level: object }>;
declare const movement: SchedulableSystem<{ world: EcsWorld }>;

scheduler.add({ ...movement, runIf: () => scenes.isUpdating('level') });
```

With a `pause` scene above it, `isUpdating('level')` is false and
`isVisible('level')` is true: the level stops and is still drawn behind the menu.

## Fade between screens

Give a request a transition and the stack covers the view first, changes screens
once it is covered, then uncovers it. `makeFadeTransition` does this with the
camera's fade:

```ts
import { makeFadeTransition } from '@pierre/ecs/modules/scene';

const fade = makeFadeTransition({ cameraTag: CameraTag, durationMs: 400 });
scenes.replace('level', { level: 2 }, { transition: fade });
```

`scenes.busy` is true until the change and its fade are done; check it before
requesting again. See the [scene module](../../modules/scene/) for the wash
system the fade needs.

## Carrying entities across

When a scene's `enter` builds a new world (the next floor of a dungeon), some
entities must survive the swap: the player, persistent inventory, a carried companion. `transferEntities` moves them
by id:

```ts
import { transferEntities } from '@pierre/ecs/modules/scene';

transferEntities(nextWorld, currentWorld, [playerId, lanternId]);
```

An entity keeps its id, and the destination's id counter moves past it so later
spawns cannot collide. Values are deep-copied, so the two worlds never share an
object. Components travel only if the destination registers them; restrict the
transfer with the optional component-name list when only part of each entity
should. Tags do not travel at all, so re-add the ones that follow an entity on
the destination.

Pass `getWorld` to the stack when an `enter` hook replaces the game's world, so
scoped entities and the fade use the current one.

## See also

- [Ticks, frames and system order](../../concepts/ticks-and-order/): the tick
  ceremony the boundary comes from.
- [`modules/scene`](../../modules/scene/): the module.
- [`world`](../../core/world/): `clearAll`, and how ids are allocated.
