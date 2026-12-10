# `modules/debug`

Delivers the Ready backlog entry `modules/debug`: gizmos, a diagnose-only
entity inspector, frame and system timing, and a physics debug draw. Adopted
in `examples/platformer` (hitboxes, overlay) and `examples/physics-sandbox`
(Rapier lines) in the same branch.

Canon: Unity `Gizmos` / `Debug.DrawLine(…, duration)`, Unreal
`DrawDebugHelpers` (line, box, sphere, circle, capsule, point, arrow,
coordinate system, string; lifetime; compiled out of shipping builds), Bevy
`Gizmos` (immediate mode, 2D and 3D, arcs, axes, config groups toggled at
runtime, fixed-tick gizmos kept until the next fixed tick), Box2D
`b2DebugDraw`, Rapier `world.debugRender()`, Godot debugger (Monitors,
Profiler, remote scene tree), Bevy `World::inspect_entity`, stats.js.

Scope: **diagnose, not author** ([decisions](../decisions.md#visual-editor--inspector-as-part-of-the-engine--declined)).
The inspector reads; it never edits a value, spawns or destroys.

## Goal

A developer presses F3 in a running game and sees frame time, the cost of each
system, the live entities with their component values, and outlines of
hitboxes and physics bodies, without any of it reaching a production build.

## Acceptance criteria

- **AC1** With a profiler set, `Scheduler.run` calls `begin(name)` then
  `end(name)` around each system that runs, in run order; a system skipped by
  `setEnabled`, `setPhaseEnabled` or `runIf` gets no call; `init` and `dispose`
  are not timed; `end` fires when `run` throws, and the error propagates.
  `setProfiler(null)` detaches. Check: `scheduler.test.ts`.
- **AC2** `world.componentNames()` and `world.tagNames()` list registered names
  in registration order. `world.inspectEntity(id)` returns the component and
  tag names a live entity holds, in registration order, and `undefined` for a
  dead or stale id. Check: `world.test.ts`.
- **AC3** `Gizmos` records each call as an entry; nothing is recorded while
  `enabled` is false or the call's group is off, and `isGroupEnabled` is then
  false. `advance(dtMs)` drops entries without `durationMs` and ages the rest,
  dropping each once its duration has elapsed; between two `advance` calls the
  entries can be drawn any number of times. Past 20,000 entries or 200,000 raw
  segments a call records nothing and warns once in DEV. `groups()` lists every
  group recorded or switched. Check: tests.
- **AC4** Colours are CSS hex strings (`#rgb`, `#rgba`, `#rrggbb`,
  `#rrggbbaa`); any other string throws. Check: tests.
- **AC5** `drawGizmos(ctx2d, gizmos, view?)` puts a world point on the same
  pixel `Canvas2DRenderer` does for the same `view` and base transform; line
  widths, point sizes and text keep one size in the context's base units at
  any zoom; the context state is unchanged afterwards; 3D entries are skipped.
  Check: tests with a recording context (`draw-test-utils.ts`) that tracks the
  transform like the mock `render-canvas2d.test.ts` uses, and a comparison with
  `Canvas2DRenderer`.
- **AC6** `gizmos.lineBuffers({ vertices, colors }, { dims })` keeps its own
  copy, with `colors` as RGBA floats 0–1 per point. `toLineBuffers(dims)`
  returns every entry in that layout: circles, arcs, capsules and spheres as
  32-segment loops, 2D entries at z = 0 in 3D, z dropped in 2D, text left out.
  Check: tests; a test in `modules/physics-rapier/` feeds a real 2D
  `debugRender()` and finds the body's outline at its position.
- **AC7** `drawColliderShapes(gizmos, world)` outlines each entity with
  `PositionDef` + `ShapeAabbDef` (top-left anchor) or `ShapeCircleDef`
  (centre); `drawColliderShapes3(gizmos, world)` does the same for
  `Position3DDef` + `ShapeAabb3Def` / `ShapeSphere3Def`. Entities without a
  position, or components never registered, are skipped. Check: tests.
- **AC8** `SystemProfiler` keeps, per system, the last, average and maximum
  duration over its last `historySize` (default 120) runs, without allocating
  per run; the tick total is the sum of each system's last duration; a system
  that stops running keeps its last figures; `reset()` clears. With
  `userTiming: true` each run is also a `performance.measure` named
  `system <name>`. Check: tests with an injected clock.
- **AC9** The panel shows, as the user chose at item 3: frame (the
  `drawStatsOverlay` readout and graph, entity count as a counter), systems
  (by average cost, highest first, only systems in `scheduler.order`), gizmo
  groups (one checkbox each), entities (filter by component or tag, id search,
  at most 200 rows sorted by index with the total; the selection shows each
  component's fields and the tags; a destroyed selection says so). All text
  goes through `textContent`. Check: jsdom tests; headless screenshots at
  1280 × 720 and 390 × 844 compared with the item 3 pictures.
- **AC10** F3 (`KeyboardEvent.code`, default prevented) or `toggle()` shows and
  hides the overlay. Showing enables the gizmos and attaches the profiler;
  hiding disables and clears the gizmos, detaches the profiler and stops the
  overlay's frame loop and 4 Hz refresh. Keys pressed in the panel never reach a
  `window` listener (a release does, so a game key held while the panel is
  clicked is not left held). `dispose()` removes the DOM, the `<style>` element, its
  listeners and the profiler. Check: jsdom tests.
- **AC11** `Gizmos` and the overlay default to on in a dev build and off in a
  production one, read from `import.meta.env.DEV` at construction; an off
  overlay builds nothing and returns an inert handle. With the README's
  guarded dynamic import, a production bundle holds none of the module. Check:
  tests with `vi.stubEnv`; `vite build` of the platformer, grep for a
  panel-only string.
- **AC12** Platformer: F3 shows the overlay with its systems timed and its
  AABB hitboxes outlined over the bodies; without F3 the game looks and plays
  as before. Check: headless screenshots with and without the overlay.
- **AC13** Physics sandbox: the `physics` group outlines every collider and
  joint over the bodies; `debugRender()` is not called while the group is off.
  Check: headless screenshot; a test that the feed skips when off.
- **AC14** The module imports core, `modules/stats`, `modules/collision`,
  `modules/collision-3d`, `modules/transform`, `modules/transform-3d`, the
  `Vec2` / `Vec3` types from `modules/math` and a type from
  `modules/render-canvas2d`, each named in its README. Check:
  `scripts/architecture.test.ts`.
- **AC15** Gate green after every item: lint, `typecheck`,
  `typecheck:examples`, `test`, `docs:api` and `docs:usage` regenerated,
  README samples compiled.

## Design

- **Core.** `interface SchedulerProfiler { begin(name: string): void;
  end(name: string): void }` and `Scheduler.setProfiler(p | null)`: a hook, not
  a wrapper per system, so systems added later are timed too. One null check
  per system when unset. Loops built on `shouldRun` are not timed
  (`scheduler.md` says so). `EcsWorld.componentNames()`, `tagNames()`,
  `inspectEntity(id): EntityInspection | undefined`, read through the
  archetype index. Both types exported from `src/index.ts`.
- **Module.** `src/modules/debug/`: `color.ts`, `gizmos.ts`, `line-buffers.ts`
  (shapes to line buffers), `draw-gizmos.ts`, `draw-test-utils.ts` (test
  recorder), `collider-shapes.ts`, `system-profiler.ts`, `inspector.ts`
  (entity listing and value printing), `panel-view.ts` (renders a
  `DebugPanelSnapshot` into a root element, no timers), `overlay.ts` (data,
  keys, timers), `index.ts`, `README.md`, tests beside each. Listed next to
  `stats` in `MODULE_CATEGORIES`. README and JSDoc describe use only; its
  three.js and Pixi recipes import nothing.
- **Gizmos.** `new Gizmos({ enabled? })`. 2D: `line`, `ray`, `arrow`, `rect`
  (`Aabb`), `circle`, `arc`, `capsule`, `polyline(points, closed)`, `point`,
  `axes`, `text`, `grid`. 3D: `line3`, `ray3`, `arrow3`, `box3` (`Aabb3`),
  `sphere3`, `point3`, `axes3`; drawn by `toLineBuffers` consumers only.
  Raw: `lineBuffers`. Each takes a trailing `GizmoStyle { color?, durationMs?,
  group? = 'default' }`. Also `setGroupEnabled`, `isGroupEnabled`, `groups()`,
  `advance(dtMs)`, `clear()`. Colours are stored as RGBA floats; the canvas
  drawer batches raw segments by colour into one path each.
- **Physics.** `modules/physics-rapier` is unchanged: `physics.world` is typed
  as the game's Rapier build, and `debugRender()` returns fresh `vertices` (2
  floats per point, game units) and `colors` (RGBA 0–1), checked on 0.21. The
  game feeds it from a system after the physics step, only when
  `isGroupEnabled('physics')`. Contacts are not drawn: rapier.js's
  `debugRender` takes no mode (backlog). The 3D build is a README recipe.
- **Inspector.** Values come from `Object.entries(getStoreByName(n).get(id))`
  (column views enumerate their fields), depth-capped at 3 and guarded against
  throws; entity ids print with `formatEntityId`. A component or tag filter
  walks only that store; no filter walks `liveEntities()`, and only while the
  entities section is open. `select(id)` lets a game's own picking choose an
  entity; click-to-pick waits for the canvas hit-testing backlog entry.
- **Overlay.** `createDebugOverlay({ getWorld, scheduler?, gizmos?, parent? =
  document.body, toggleKey? = 'F3' | null, enabled? })`. `getWorld` is a
  function because games swap worlds. Styles in one scoped `<style>` element.
  Panel position, size and phone layout come from the user's choice at item 3.
- **Platformer.** In `start()`, under `if (import.meta.env.DEV)`, a dynamic
  import builds the gizmos and overlay, guarded by a `stopped` flag as in
  `physics-sandbox/main.ts`. A `debug-gizmos` system after kinematics calls
  `advance` and `drawColliderShapes`; `render()` calls `drawGizmos` after the
  renderer. `examples/manifest.ts` lists `debug` for both examples.

## Checklist

Status: items 1–5 are committed; the user chose look A (side dock) at item 3
and item 4 built it. Next is item 6.

- [x] **1. Core hooks.** `SchedulerProfiler`, `setProfiler`,
  `componentNames`, `tagNames`, `inspectEntity`, tests, `src/scheduler.md`
  and `src/world.md` sections, regenerated docs. Verify AC1, AC2, AC15.
  - Visible after: nothing: engine surface only.
  - Needs you: nothing.
- [x] **2. Gizmos.** `color.ts`, `gizmos.ts`, `draw-gizmos.ts`,
  `collider-shapes.ts`, `index.ts`, the Rapier test, README (gizmos, physics,
  recipes, dev-only import), `MODULE_CATEGORIES`. Verify AC3–AC7, AC11
  (gizmo defaults), AC14, AC15.
  - Visible after: the module's Manual page.
  - Needs you: nothing.
- [x] **3. Panel look.** `panel-view.ts` with sample snapshots (busy and
  empty, long names, a selected and a destroyed entity), screenshots from a
  scratch page at 1280 × 720 and 390 × 844, colours through `color-pairs`.
  Verify AC15.
  - Visible after: nothing in the games; the screenshots.
  - Needs you: choose the panel's look from the screenshots (stops the run).
  - Decided: the entity listing and value printing live in `inspector.ts`
    (`listEntities`, `formatValue`), so the samples come from a real world
    through the same code the overlay will call. The view adds and removes
    its own `<style>` element, keeps rows and checkboxes across refreshes
    (scroll, focus and clicks survive the 4 Hz refresh), skips the frame
    graph while folded, and hides with `root.hidden`. An id search still
    prints each candidate's id, which is fine at the 4 Hz rate.
  - Decided: `color-pairs` passes every pair that must be told apart (graph
    good/bad bars 19.0, selected row against row and panel 12.4 and 19.8,
    destroyed label against text and dim 27.5 and 33.0, text against dim
    21.1); hover against the panel is 7.8, fine as a full-width row.
  - Decided: the options shown were A (side dock, 340 px, full height; phone:
    bottom 55 %), B (floating top-left, 320 px; phone: top 55 %) and C
    (lil-gui 0.21 folders, frame graph and entity list as custom DOM inside).
    C would add lil-gui as an optional peer and turn the overlay into an
    adapter, and its read-only fields are dimmed and truncate long names; A
    is recommended. The scratch page rebuilds the pictures from
    `panel-view.ts`, so item 4's screenshots compare against the same code.
- [x] **4. Profiler and overlay, in the platformer.** `system-profiler.ts`,
  `overlay.ts`, README sections, the platformer wiring and manifest. Verify
  AC8–AC12, AC15.
  - Visible after: F3 in the platformer opens the overlay and outlines hitboxes.
  - Needs you: press F3 in the platformer in the hub (at the end).
  - Decided: the overlay starts hidden and, at construction, switches the
    gizmos off, so a game that never presses F3 pays one check per gizmo call.
    Its own frame loop samples render frames (gaps over 1 s, a hidden tab or a
    breakpoint, are skipped) and, with a scheduler, the profiler's tick total
    as the `logic` line; the 4 Hz refresh builds the snapshot. `scheduler` is
    typed as the two members the overlay uses (`order`, `setProfiler`), so any
    `Scheduler<T>` fits. The platformer's `debug-gizmos` system skips
    `drawColliderShapes` unless the `colliders` group is on. The Systems total
    sums only systems still in the scheduler. "A run allocates nothing" has no
    test; it rests on the preallocated ring in `system-profiler.ts`.
- [x] **5. Physics debug draw in the sandbox.** Wiring, the feed test,
  manifest. Verify AC13, AC15.
  - Visible after: F3 in the physics sandbox outlines every collider and joint.
  - Needs you: press F3 in the physics sandbox in the hub (at the end).
  - Decided: the feed is `physicsDebugSystem` in `examples/physics-sandbox/src/debug.ts`
    (type-only import of the module, so it stays out of a production bundle),
    added by the same guarded dynamic import as the platformer. It calls
    `advance` every tick, so lines clear when the group goes off. `GameState.physics`
    is now typed with the real `@dimforge/rapier2d-compat` namespace, which is
    what gives `physics.world` its `debugRender`. A `vite build` of the sandbox
    holds no debug code.
- [ ] **6. Finish.** Delete the backlog entry and its name in the modules
  "Order by value" line; add a Deferred backlog entry for contact debug draw;
  log the hand-rolled frame graphs of `stress-storage`, `parallel-kernel` and
  `worker-offload` as an untriaged gap; point
  `website/manual/guides/debug-overlay.md` at `modules/debug`; record "the
  profiler is a scheduler hook" in `decisions.md`; delete this plan. Verify
  AC15.
  - Visible after: nothing new.
  - Needs you: "finish" to merge the branch (at the end).
