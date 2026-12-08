# `modules/render-pixi`

Delivers the Ready backlog entry `modules/render-pixi`, built on the adapter
rule in [decisions.md](../decisions.md#standard-libraries-are-wrapped-by-adapter-modules-not-rebuilt).

## Goal

A game draws its entities through PixiJS (GPU batching, tint, filters, masks,
nine-slice, bitmap text, pointer hit-testing) by swapping one renderer. The
same `PositionDef + RenderableDef` data that `Canvas2DRenderer` draws works
unchanged, in-place edits included, and any Pixi display object can be added
for what the data cannot express.

## Acceptance criteria

- **AC1** WHEN the rename lands, no tracked file outside `docs/plans` contains
  `scene3d` (any case), and every example using it type-checks. Check:
  `git grep -i scene3d -- ':!docs/plans'` prints nothing; `typecheck:examples`.
- **AC2** WHEN an entity has `PositionDef + RenderableDef`, `render` keeps one
  Pixi object for it with position, `RotationDef`, `ScaleDef`, `OpacityDef`
  (alpha) and `RenderOrderDef` (`zIndex`) applied; WHEN one of those
  components is removed, its default returns (rotation 0, scale 1, alpha 1,
  zIndex 0); WHEN the entity stops matching, the object leaves the stage and is
  destroyed. Check: unit tests on real Pixi scene objects.
- **AC3** WHEN a renderable changes by `set` or by editing the object returned
  from `get` (as frogger and space-invaders do), the object shows it next frame;
  WHEN its `kind` changes, the drawable is replaced; WHEN nothing changed,
  nothing is rebuilt. Check: test counting rebuilds.
- **AC4** `rect`, `circle`, `polygon`, `text` and `sprite` keep Canvas2D's
  anchors, `lineWidth`, `flipH` / `flipV` and `dw` / `dh`; `blendMode` maps to
  Pixi's and an unsupported one falls back to normal; an unresolved sprite
  frame or an unparsable font draws nothing and never throws mid-frame. Check:
  tests on bounds and properties (not text size, see Testing); side-by-side
  screenshots (AC11) for text.
- **AC5** WHEN a `view` is given the world layer shows the scene through it,
  and WHEN it is dropped the layer returns to identity; entities with
  `ScreenSpaceDef` stay in pixels, and WHEN that component is added or removed
  at runtime the object moves between layers. Check: tests.
- **AC6** WHEN `TintDef` is present the object is tinted, and WHEN removed it is
  white; an invalid colour string is rejected by `TintDef`'s validation, not
  at draw time. Check: tests.
- **AC7** WHEN a custom pass creates any Pixi object (`NineSliceSprite`,
  `BitmapText`, one with filters or a mask), it gets the same transform, alpha,
  order, screen-space and tint sync, `remove` runs when its entity leaves, and
  the renderer destroys only objects it built itself. Check: tests with plain
  `Container`s; the real types in the example.
- **AC8** `entityAt(x, y)` returns the entity whose object, or a child of it,
  is topmost at the point; `null` on a miss or when `interactive` is off;
  an error naming the missing option when no hit tester was given. It matches
  `render-dom`'s `entityAtPoint` in returning an id or `null`, and differs in
  taking Pixi screen coordinates instead of client ones. Check: tests with a
  stub; the example in a real browser.
- **AC9** `dispose()` and a changed `world` behave as `SceneGraphRenderer`'s do:
  every pass's objects leave the layers (the built-in ones destroyed) and the
  next `render` rebuilds; the two layers stay in the stage. Check: test.
- **AC10** `pixi.js` is imported only under `src/modules/render-pixi/`, and is
  an optional peer. Check: a new test in `scripts/architecture.test.ts`
  asserting both, plus its existing sibling-import rule.
- **AC11** WHEN the playground runs in headless Chrome (WebGL), both renderers
  draw the same scene with no console error; shapes, anchors, text and order
  agree by eye (tint, filter, mask and nine-slice are Pixi-only and excluded);
  at 10,000 sprites the page shows ms per frame for each renderer. Check:
  Playwright screenshots side by side; the times go in the report, not a gate,
  since headless runs its own frame clock.
- **AC13** Sprites from one atlas image share one Pixi texture source, so Pixi
  batches them; a frame asked twice returns the same texture. Check: test on
  the texture helper.
- **AC12** The gate is green after every item: lint, `typecheck`,
  `typecheck:examples`, `test`, with `docs:api` and `docs:usage` regenerated and
  README samples compiled.

## Design

- **Rename.** `render-scene3d` becomes `render-scene-graph`: files
  `scene-graph-renderer.ts` and its test (`scene-graph.ts` keeps the interface);
  `SceneGraphRenderer`, `SceneGraphRenderContext`, `SceneGraphEntry`,
  `SceneGraphRendererOptions` (`SceneGraph` stays). One commit across `src/`, the
  five 3D examples, `examples/manifest.ts`, `scripts/manual.ts`, the decisions and
  backlog text; generated docs are regenerated. The backlog line naming
  `render-scene3d` in the `render-three` entry changes too.
- **`PixiRenderer`** takes `{ stage, textures?, hitTester?, interactive? }` and
  creates `worldLayer` and `screenLayer` in `stage`, both `sortableChildren`.
  `render({ world, view? })` syncs the scene; the consumer owns the
  `Application` and calls `app.render()`. `view` is `render-canvas2d`'s
  `RenderView`, so `cameraToView` drives it. No culling: Pixi's GPU handles
  the volume, and `cullable` stays the consumer's to set.
- **One pass kind.** Each pass is a `SceneGraphRenderer`. Its graph adds to the
  world layer and removes from the object's parent. A wrapper around the pass's
  `sync` applies shared sync first (transform, alpha, `zIndex`, tint, and the
  layer: reparent when `ScreenSpaceDef` disagrees with the parent), then the
  user's `sync`. A `Map<object, EntityId>` filled in the `create` wrapper serves
  `entityAt`. The built-in pass draws `RenderableDef`; `addPass({ select,
  create, sync?, remove? })` adds a custom one and returns it, so its `get(id)`
  finds that pass's object; `PixiRenderer.get(id)` is the built-in pass's. Ties
  in `zIndex` follow Pixi's insertion order, not store order (documented).
- **Built-in objects are wrappers.** The reconciler keeps one object per entity
  for its whole life, so the built-in pass's object is a `Container` holding one
  drawable (`Graphics`, `Text` or `Sprite`); a change of `kind` swaps the child.
  Shared sync sets transform, alpha, tint and blend mode on the wrapper, which
  Pixi passes down to the child. Cost: one extra `Container` per entity.
- **Redraw on change.** The built-in pass keeps a snapshot of each renderable's
  fields (polygon points compared one by one) and rebuilds the drawable when it
  differs. It does not use change ticks, which only advance when a
  change-filtered query runs, and which miss edits through `get`. Cost: one
  field compare per entity per frame.
- **Mapping.** Text `align` maps to Pixi `anchor.x`; `baseline` to `anchor.y`,
  with `alphabetic` (Canvas's default) placed from the font's measured ascent
  and the other baselines from the em square, as Canvas places them.
  `font` accepts `[italic] [bold|<weight>] <n>px <family>`, which covers every
  font in the repo; anything else draws nothing and warns once in development.
  `blendMode` covers `source-over`, `lighter`, `multiply`, `screen`.
- **Textures.** `PixiTextureSource.getTexture(atlas, frame)`; a helper adapts a
  `SpriteFrameSource` (so `TextureAtlasRegistry` works), caching one Pixi
  source per image and one texture per frame.
- **Not data.** Filters, masks, nine-slice and bitmap text hold GPU objects or
  setup a serializable component cannot carry, so they come from a custom
  pass's `create`; the README has a recipe for each. `TintDef` (`{ color:
  string }`, validated, defined in this module) is data, as in Unity, Godot,
  Phaser and Bevy; Canvas 2D ignores it.
- **Hit-testing.** `hitTester` is anything with `hitTest(x, y)` (Pixi's
  `renderer.events.rootBoundary`); `interactive` (default false, to keep the
  event system idle) sets `eventMode = 'static'` on objects. `entityAt` walks up
  from the hit to a tracked object.
- **Dependencies.** Imports `transform`, `render-canvas2d` and
  `render-scene-graph`, all named in the README. `pixi.js` is `^8.23.0` in both
  `devDependencies` and the optional peer: 8.23.0 is the version tried, and
  released 2026-11-11, past the 7-day gate. Approving this plan approves adding
  it, and adding it to the playground's own `dependencies`.
- **Testing.** A proof of concept (Pixi 8.23.0, Vitest jsdom) built and changed
  scene objects, but `Text` sizing and `EventBoundary.hitTest` fail without a
  browser. Unit tests cover scene state and a stub hit tester; text layout, real
  hit-testing, `BitmapText` and filters are checked in the browser.

## Checklist

- [x] **Rename** as in Design. Verify AC1, AC12.
  - Visible after: nothing: names only.
  - Needs you: nothing.
- [x] **Dependency and core.** Add `pixi.js`; `PixiRenderer`, layers, `view`,
  passes, shared sync, `TintDef`, `entityAt`, `dispose`; the architecture test;
  README, `MODULE_CATEGORIES` in `scripts/manual.ts`, regenerated API docs.
  Verify AC5–AC10, AC12.
  - Visible after: nothing: no example uses it yet.
  - Needs you: nothing.
- [x] **Renderable pass.** Built-in `RenderableDef` pass, texture helper, blend
  and font mapping. Verify AC2–AC4, AC12, AC13.
  - Visible after: nothing: no example uses it yet.
  - Needs you: nothing.
- [x] **Playground.** `examples/render-pixi` (group `subsystem`) with a Canvas 2D /
  Pixi switch, 10,000 sprites with per-renderer ms per frame, tint, a filter, a
  mask, a nine-slice panel, bitmap text and a hover highlight. Its manifest
  `modules` list exactly the modules it imports; it also needs a `loaders.ts`
  entry, the hub dependency, and `pixi.js` in its package. Verify AC11, AC12.
  - Visible after: the "Pixi renderer" example in the hub.
  - Needs you: look at it once (at the end).
  - Decided during the run: the browser check found two real defects in the module, fixed in this item. (1) `baseline` `top` / `middle` / `bottom` / `hanging` / `ideographic` sat 2 to 3 px below Canvas 2D; they now use the browser's em-square metrics (test in `font.test.ts`). (2) The README mask recipe put a mask child on a `Sprite`, which PixiJS 8 deprecates (console warning); it is now a `Container` holding the sprite and the mask. A `\n` in text breaks the line in Pixi but draws as a space in Canvas 2D: documented in the README, not changed (the alternative, replacing `\n` with a space, removes a Pixi capability; change it in `buildText`). The shared scene's "Outline" sample is stroke-only: Pixi draws a stroke under the fill and Canvas 2D over it (documented in the README), so a fill-and-stroke sample would differ by design; stroke-only agrees in both.
- [ ] **Finish.** Delete the backlog entry and fix its "Order by value" line, add
  the "Pixi-only effects are code, not components" decision, regenerate docs,
  delete this plan.
  - Visible after: nothing: docs only.
  - Needs you: nothing.
