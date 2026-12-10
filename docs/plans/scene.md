# `modules/scene`

Delivers the Ready backlog entry `modules/scene` V2: a scene stack with
push/pop, pause/modal layers and transitions, replacing the V1
`modules/scene-transition` (deleted in item 4, so not linked).
The entry has no ID, so items and commits say "item n", as earlier plans did.

Status: approved; items 1-4 done, next is item 5.

## Goal

A game declares its screens (title, level, pause menu, dialog) as scenes and
moves between them with push, pop and replace. A pause menu pushed over a level
freezes the level but keeps it drawn; a level change fades to black and back
through the camera's fade. Each change happens between ticks, never inside one.

## Acceptance criteria

- **AC1 Hook order.** `push` calls the old top's `cover`, then the new scene's
  `enter(ctx, data)`; `pop(result)` calls the top's `exit`, then the new top's
  `uncover(ctx, result)`; `replace` is `exit` then `enter` (the same key exits
  and enters again); `popTo(key, result)` exits each scene above `key`, top
  first, then `uncover`s `key` (a no-op when `key` is the top); `remove(key)`
  exits that scene wherever it is, and `uncover`s the new top if it was the top;
  `reset(key, data)` exits every scene, top first, then enters `key`.
  `dataOf(key)` returns the data the scene entered with. Check: unit tests.
- **AC2 Deferred.** WHEN a request is made, the stack is unchanged until
  `apply(ctx)`; `busy` is true from the request until it and its transition are
  done. `apply` runs queued requests in order, requests made by hooks included;
  a request with a transition stops the loop until its fade-out is done, and
  later requests wait for its fade-in. `apply` called from a hook throws.
  Check: unit tests.
- **AC3 Layers.** `isUpdating(key)` is true only when every scene above `key`
  has `below: 'run'`; `isVisible(key)` when every scene above has `'run'` or
  `'pause'`; default `below` is `'sleep'`; a key not in the stack is neither.
  Both read the applied stack, so they do not change during a fade-out.
  Check: unit tests over three-deep stacks.
- **AC4 Request errors.** A request is checked against the stack as the queued
  requests will leave it, and throws at once, naming the key, for: an unknown
  key, a `push` of a key already there, `pop` on an empty stack, `replace` on
  an empty stack (use `push`), `popTo` or `remove` of a key not there. So
  `apply` never fails on a request's shape. An empty stack is legal (the start,
  or after popping the last scene). Check: unit tests.
- **AC5 Hook errors.** WHEN a hook throws during `apply`, the error propagates,
  the hooks already run stay done, the queue is emptied, `busy` and
  `transitioning` are reset, and the running transition is cancelled (the fade
  is removed, the screen is not left black). Check: unit test.
- **AC6 Scoped entities.** WHEN a scene exits, every entity whose
  `SceneScopedDef` names it is destroyed; a covered scene keeps them; entities
  scoped to other scenes stay. Check: unit tests.
- **AC7 Fade.** WHEN a request carries `makeFadeTransition(…)`, `transitioning`
  is `'out'` and no hook runs until every `cameraTag` camera's fade-out is
  done; then the hooks run and a fade-in starts on the cameras of the world
  current after them (a world swapped in, or a camera respawned after
  `clearAll`, included); `transitioning` is `'in'` until those washes clear,
  then `null` (polled at `apply`). On an empty stack, or with no tagged camera,
  the fade-out is skipped. Check: unit tests with the real wash system.
- **AC8 Typing.** `push('level', { level: 2 })` type-checks against a `level`
  scene whose `enter` takes `{ level: number }`; a wrong shape or a missing
  required `data` does not; a scene whose `enter` takes no data needs none.
  Check: `@ts-expect-error` lines in a test file under `npm run typecheck`.
- **AC9 Pac-Man.** `game.test.ts`: with the pause scene pushed, ghosts, the
  frightened timer, fruit and popups do not advance; popping resumes them; a
  level clear moves to the next level only after the fade-out. In headless
  Chrome: P shows "PAUSED" over the frozen maze and P again resumes; a cleared
  level fades to black and back; no console error. Check: the tests, a one-off
  Playwright script, screenshots paused and mid-fade.
- **AC10 Roguelike.** In headless Chrome: the stairs fade out, the next floor
  fades in with HP and inventory carried; R and L fade into a new run or the
  save; no console error. Check: a one-off Playwright script, a mid-fade
  screenshot.
- **AC11 V1 gone.** `git grep -n "scene-transition\|SceneTransitionQueue"`
  finds nothing outside `docs/plans/`. Check: the command.
- **AC12 Gate.** Green after every item: `lint`, `typecheck`,
  `typecheck:examples`, `test`, with `docs:api`, `docs:usage` and, from item 3,
  `docs:examples` regenerated. Check: the commands.

## Design

- **Scenes share the game's world.** Every example runs one world and one
  scheduler and gates systems on a phase string or a `dead` flag; the stack
  replaces that flag, not the world. Systems opt in with
  `runIf: () => scenes.isUpdating('level')`; the render loop reads `isVisible`.
  Worlds stay game-owned: an `enter` hook may build a new one (roguelike).
  Per-scene worlds and schedulers (Phaser) are not built.
- **Types.** `SceneDef<TCtx, TData = void>`: `below?: 'run' | 'pause' |
  'sleep'`, `enter?(ctx, data: TData)`, `exit?(ctx)`, `cover?(ctx)`,
  `uncover?(ctx, result: unknown)`. `SceneStack<TCtx extends { world: EcsWorld },
  TScenes extends Record<string, SceneDef<TCtx, any>>>`; a key's data type is
  its `enter`'s second parameter, optional in the request when that is `void`.
- **Stack.** `new SceneStack(scenes, { getWorld?: () => EcsWorld })`; the world
  for scoped entities and transitions is `getWorld()` when given, else
  `ctx.world`, read at each use. Requests: `push(key, data, opts?)`,
  `pop(result?, opts?)`, `replace(key, data, opts?)`, `popTo(key, result?,
  opts?)`, `remove(key, opts?)`, `reset(key, data, opts?)`, with
  `opts.transition?: SceneTransition`. `apply(ctx)` runs at the tick boundary
  (`TickRunner`'s `onTickComplete`, or between frames) and once at boot.
  Queries: `top`, `keys` (bottom to top), `size`, `has`, `dataOf`,
  `isUpdating`, `isVisible`, `busy`, `transitioning`.
- **Transitions.** `SceneTransition`: `start(world, phase)`, `isDone(world,
  phase)` for `phase` `'out' | 'in'`, and `cancel(world)`. Item 1 ships the
  interface and the state machine, tested with a fake; item 2 ships
  `makeFadeTransition({ cameraTag, durationMs, color?, inDurationMs? })` over
  `makeCameraFade`, so the module depends on `modules/camera` (README). The game
  registers `CameraWashDef`, runs the wash system ungated by scenes and draws
  the wash, as the camera README shows.
- **`SceneScopedDef`** (`{ scene: string }`, name `sceneScoped`): destroyed
  with `world.destroyEntity` after its scene's `exit`. An entity carried into
  the next world (roguelike's player) must not be scoped.
- **`transferEntities`** moves to this module with its tests in item 4, when V1
  is deleted, so no two modules export it at once.
- **Pac-Man.** Scenes `level` (`{ level }`) and `pause` (`below: 'pause'`).
  `startLevel` (the `level` enter) respawns a tagged camera entity after
  `clearAll`. Every gameplay system, including `lifetime`, `animation` and
  `particles`, gets `runIf: isUpdating('level')`; render and wash stay ungated.
  `clear` requests `replace('level', { level: n + 1 }, fade)` once, then stays
  in `clear` until the level re-enters. R after game over resets score and
  lives and requests `reset('level', { level: 1 }, fade)`. P toggles `pause`
  while not `busy`; the pause scene spawns a scoped "PAUSED" text where
  READY! shows, in its yellow. Fades are black, 400 ms each way.
- **Roguelike.** Scene `floor`; stairs `replace` it with the fade; R and L
  `reset` with the fade; `!scenes.busy` replaces `!transitions.hasPending()`
  and meta keys are ignored while busy. `frame()` runs the wash system next to
  `followCamera.run` and draws the wash after `renderer.render`.
- **Not built:** per-scene worlds or schedulers, a global transition event (the
  hooks cover it), an `exit` reason, saving the stack (its `data` is
  game-owned), automatic de-duplication of requests (games check `busy`),
  slide or wipe transitions (the interface admits them).
- **Gates to keep green:** a JSDoc summary on every export
  (`jsdoc-coverage`), the README summary within `SUMMARY_MAX`
  (`scripts/manual.ts`), README samples compiling (`doc-samples`,
  `readme-symbols`: a README names only symbols already shipped), and each
  manifest `modules` list equal to the example's imports (`examples.test.ts`).

## Checklist

- [x] **Item 1 — Scene stack.** `src/modules/scene/{scene-stack,scoped,index}.ts`
  with tests (AC8's type test included), `README.md` (API, `runIf` gating,
  layers, scoped entities, the boundary, the transition interface),
  `MODULE_CATEGORIES` in `scripts/manual.ts`. Verify AC1–AC6, AC8, AC12.
  Visible after: nothing: no example uses it yet.
  Needs you: nothing.
- [x] **Item 2 — Fade transition.** `src/modules/scene/fade.ts` with tests
  against the real `makeCameraWashSystem`; README section. Verify AC7, AC12.
  Visible after: nothing: no example uses it yet.
  Needs you: nothing.
- [x] **Item 3 — Pac-Man.** As Design; drop `SceneTransitionQueue`; register
  `CameraDef`, `CameraWashDef` and a camera tag; `game.test.ts` harness adds
  the wash system and `scenes.apply` in `onTickComplete`; manifest `modules`
  and `controls` (P pause), example README. Verify AC9, AC12.
  Visible after: Pac-Man pauses on P and fades between levels.
  Needs you: play one level and judge the pause text and fade speed (at the end).
  Decided: the wash system sits in `RULE_SYSTEMS` ungated (the harness and the
  game share it); the example has no README of its own, so the manifest
  `controls` and the on-page hint carry the P key; the HUD blanks READY!/GAME OVER
  while a scene covers the level; P and R are ignored while `busy`, turns are not
  (the level still updates during a fade); R zeroes score and lives at once, then
  fades into level 1.
- [x] **Item 4 — Roguelike and V1 removal.** As Design; move
  `transferEntities` and its tests into `src/modules/scene/transfer.ts`;
  delete `src/modules/scene-transition/`; rewrite
  `website/manual/guides/scenes.md` around the stack; fix the other mentions:
  `scripts/manual.ts`, both `examples/manifest.ts` entries, the roguelike
  README, `docs/roadmap.md` (Match-3 line); link `modules/scene` from
  `website/manual/concepts/ticks-and-order.md`. Verify AC10, AC11, AC12.
  Visible after: roguelike fades between floors; the Manual's scenes guide
  describes `modules/scene`.
  Needs you: take the stairs once and judge the fade (at the end).
  Decided: the roguelike gives the stack a ctx whose `world` getter reads
  `game.world`, instead of passing `getWorld`: the stack needs a ctx with a
  world anyway, and the getter serves both; keys pressed (and a load that
  resolves) while a change is under way are dropped.
- [ ] **Item 5 — Finish.** Decision "scenes share the game's world" to
  `docs/decisions.md`; indy-500's menu/race/results flow as an example-adoption
  entry in the backlog; delete the `modules/scene` V2 entry and this plan.
  Visible after: nothing: docs only.
  Needs you: nothing.
