# `modules/render-three`

Delivers the Ready backlog entry `modules/render-three`, built on the adapter
rules in [decisions.md](../decisions.md#standard-libraries-are-wrapped-by-adapter-modules-not-rebuilt).

Status: items 1–4 are done (`modules/viewport` is on `main` and merged here).
Next step: item 5, the finish.

## Goal

A three.js game shows its `Camera3D` camera and sizes its three.js renderer with
one call each instead of hand-written copies. doom, minecraft, platformer-3d,
portal and starfighter use it and look and play exactly as before; their canvas
size comes from `modules/viewport`.

## Acceptance criteria

- **AC1** WHEN `copyCamera3DToThree` copies a perspective lens and pose onto a
  real `THREE.PerspectiveCamera` (zoom 1, no parent), its `projectionMatrix`
  equals `camera3DProjectionMatrix(lens)` and its `matrixWorldInverse` equals
  `camera3DViewMatrix(pose)`, element by element within 1e-9. Check: unit test.
- **AC2** The same holds for an orthographic lens on a `THREE.OrthographicCamera`.
  Check: unit test.
- **AC3** WHEN the lens projection does not match the camera's class
  (orthographic lens, perspective camera, or the reverse), the copy throws an
  error naming both, and changes nothing. Check: unit test.
- **AC4** `syncThreeCamera(world, entity, camera)` copies the entity's
  `Camera3D` and pose and returns `true`; WHEN the entity has no `Camera3D` it
  changes nothing and returns `false`; a missing `Position3D` / `Rotation3D`
  means origin / unrotated, as `getCameraPose` says. Check: unit test.
- **AC5** `resizeThreeRenderer(renderer, { width, height, pixelRatio })` sets
  the pixel ratio, then the size in CSS pixels, writing the canvas's CSS size;
  WHEN called with `{ updateStyle: false }` it leaves the CSS size alone.
  Check: unit test on a recording stub.
- **AC6** Real `THREE.PerspectiveCamera`, `THREE.OrthographicCamera` and
  `THREE.WebGLRenderer` type-check against the module's structural types.
  Check: compile test in the module's tests.
- **AC7** `three` is imported only by `src/modules/render-three/*.test.ts`, and
  is an optional peer and a dev dependency, not a runtime one. Check: new rules
  in `scripts/architecture.test.ts`.
- **AC8** No `updateCamera` copy and no `radToDeg(lens.fovY)` remain in the five
  examples; each imports `@pierre/ecs/modules/render-three`. Check:
  `git grep -n "radToDeg(lens" -- examples` prints nothing; the manifest test.
- **AC9** WHEN each of the five examples runs in headless Chrome after an
  item that touches it, its screenshot matches the one taken before that item
  (same framing and field of view, nothing stretched), moving the camera
  works, and the console has no error. Portal is shot with both portals
  placed and visible, so its portal views (which reuse the main camera's
  matrices) are exercised. Check: Playwright, the same scripted input before
  and after, screenshots side by side.
- **AC10** WHEN starfighter's container is resized, the scene fills it without
  stretching and the reticle stays centred on the ship's nose; doom,
  minecraft, platformer-3d and portal keep their fixed size. Check: Playwright,
  two window sizes.
- **AC11** WHEN the five examples run at device pixel ratio 2, each canvas's
  on-page size equals its view size (fixed examples) or its container
  (starfighter), the picture is sharp, and starfighter's reticle sits on the
  nose. Check: Playwright with `deviceScaleFactor: 2`, `getBoundingClientRect`.
- **AC12** The gate is green after every item: `lint`, `typecheck`,
  `typecheck:examples`, `test`, with `docs:api` and `docs:usage` regenerated
  and the README samples compiled.

## Design

- **API** (`src/modules/render-three/`):
  - `copyCamera3DToThree(camera: ThreeCamera, lens: Camera3D, pose: CameraPose): void`
    — checks the projection matches the camera's class first, then sets
    position, quaternion (three.js orders `x, y, z, w`), near, far, and either
    `fov` (degrees) + `aspect`, or `left/right/top/bottom` from `orthoSize` ×
    aspect; then `updateProjectionMatrix()` and `updateMatrixWorld()`, so code
    reading `matrixWorld` before the draw (portal's virtual cameras) sees this
    frame's pose.
  - `syncThreeCamera(world, entity, camera): boolean` — the per-frame call the
    examples make: reads `Camera3DDef` and `getCameraPose`, then copies.
  - `resizeThreeRenderer(renderer: ThreeRenderer, size: RenderSize, options?: { updateStyle?: boolean }): void`
    — `setPixelRatio(size.pixelRatio)`, then `setSize(width, height,
    updateStyle ?? true)`. The default writes the canvas's CSS size, as
    three.js does, so a game without `modules/viewport` never gets a canvas at
    `css × pixelRatio` on a high-DPI screen (starfighter's `CANVAS_STYLE`
    comment records that bug). `false` is for a caller whose layout owns the
    CSS size.
  - `RenderSize = { width, height, pixelRatio }`, CSS pixels. A plain value,
    not an import from `modules/viewport`, so this module does not depend on
    it. The sizing item checks the shape against viewport's real output and may
    rename it to match.
  - **Left to the caller, in the README:** `zoom` and `setViewOffset` are not
    touched, and zoom must stay 1 for `screenPointToRay` / `worldToScreen` to
    match the picture; the camera must have no parent (or an identity one) and
    `matrixAutoUpdate` on, since the pose is copied as a local transform.
- **Structural types**, per the decision "Adapter modules type their library
  structurally": `ThreePerspectiveCamera` (`isPerspectiveCamera: true`, the
  fields above), `ThreeOrthographicCamera` (`isOrthographicCamera: true`),
  their union `ThreeCamera`, and `ThreeRenderer` (`setPixelRatio`, `setSize`,
  which `WebGPURenderer` also has). The module constructs no three.js object,
  so unlike `render-pixi` it never needs a runtime import; nothing in `src/`
  outside its tests names `three`. The compile test pins them (AC6).
- **Dependencies.** Imports `camera-3d` (named in the README) and `math` for
  `radToDeg`. `three` and `@types/three` `^0.187.0` (latest past the 7-day
  gate; re-checked at install) go in `devDependencies`, and `three`
  `>=0.187.0` in optional `peerDependencies`: `^0.187.0` would accept only
  0.187.x, since three.js ships a new minor each month, and the structural
  types keep working across them. Approving this plan approves adding them.
- **One three.js version.** The five examples move from `^0.170.0` to
  `^0.187.0` with their `@types/three`, in an item of its own after the camera
  swap, so a visual difference is traceable to one change. The repo then
  installs one copy and the examples run the version the module is tested
  against.
- **Architecture rules.** `LIBRARY_IMPORT_ALLOWED` gains `three` for
  `modules/render-three/`, matched as `'three'` or `'three/…'` exactly (the
  current prefix match would also catch `'threeX'`), plus a peer/dev test like
  the Rapier one.
- **Examples, camera.** Each `updateCamera` becomes one `syncThreeCamera` call;
  `examples/manifest.ts` gains `render-three` and drops `math` where
  `radToDeg` was its only use.
- **Examples, sizing.** doom, minecraft, platformer-3d and portal use
  viewport's fixed mode at their current `VIEW_W × VIEW_H`; doom,
  platformer-3d and portal lose their never-called `resize` methods.
  Starfighter uses fill mode; its `onResize` / `sizeOf` / `CANVAS_STYLE` give
  way to viewport's resize tracking. Each viewport change feeds
  `resizeThreeRenderer` and the lens's `viewportW` / `viewportH`. Portal's four
  render targets take their pixel size from the same pixel ratio.
- **Docs.** Module `README.md` (API, usage, the caller-owned items above, Not
  included: drawing, the scene, render targets, copying entity transforms,
  canvas creation); `scripts/manual.ts` lists it beside `render-scene-graph`.
  camera-3d's README: the intro (lines on "copies the pose and lens onto
  it"), the "Driving three.js" section (its compiled sample becomes a
  `syncThreeCamera` call, still compile-checked), the resize and `fromArray`
  paragraph, and "Not included: A renderer camera" all point to
  render-three. render-scene-graph's "Not included: A camera" line too.
- **Not built here:** copying entity `Position3D` / `Rotation3D` / `Scale3D`
  onto meshes (not in the Ready entry; examples keep their `sync` callbacks),
  render targets (`modules/render-target`).
- **If viewport is late.** Items 1–3 land and are usable on their own. Items 4
  and 5 wait; the plan stays in `docs/plans/` with a `Status:` line until
  viewport is on `main`.

## Checklist

- [x] **1. Module.** Dependencies, the three functions and structural types,
  unit and compile tests, architecture rules, README, `scripts/manual.ts`, the
  camera-3d and render-scene-graph README edits, `docs:api` / `docs:usage`.
  Verify AC1–AC7, AC12.
  - Visible after: nothing: no example uses it yet.
  - Needs you: nothing.
- [x] **2. Examples: camera copy.** Screenshot all five first, still on
  three.js 0.170; replace each `updateCamera`; update the manifest;
  `docs:usage`. Verify AC8, AC9, AC12.
  - Visible after: nothing: the five examples look and play the same.
  - Needs you: nothing.
- [x] **3. Examples: three.js 0.187.** Bump `three` and `@types/three` in the
  five examples; one copy in `package-lock.json`. Verify AC9, AC12.
  - Visible after: nothing, unless three.js changed a default; any difference
    goes in the report.
  - Needs you: nothing.
- [x] **4. Examples: sizing from `modules/viewport`.** Depends on: viewport on
  `main`. Merge `main`, read viewport's API, adjust `RenderSize` and this
  item's wiring to it if they differ, then size the five examples as in
  Design. Verify AC9, AC10, AC11, AC12.
  - Visible after: starfighter resizes through the engine; the others look
    the same.
  - Needs you: play starfighter and resize the window (at the end).
  - Done as: `RenderSize` gained an optional `scale` (CSS px per unit, default
    1) because viewport's `width` / `height` are game units, so a `Viewport`
    is passed as it is. All five `Renderer3D`s keep a `resize(size)`, now
    called from `vp.onResize`: a pixel-ratio change (browser zoom, another
    screen) resizes a fixed viewport too. Each example's manifest row gained
    `viewport`.
- [ ] **5. Finish.** Depends on: 4. Delete the backlog entry and its name in
  the Modules "Order by value" line; update viewport's entry if it still
  names render-three's part; add render-three to the structural-typing
  decision with the one-line reason it differs from render-pixi; delete this
  plan. Verify AC12.
  - Visible after: nothing.
  - Needs you: nothing.
