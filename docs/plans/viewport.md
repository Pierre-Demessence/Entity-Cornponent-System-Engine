# `modules/viewport`

## Goal

Ship `modules/viewport`, which creates and sizes the game canvas — scale modes,
a high-DPI backing store, resize tracking and a pointer projection into game
units — and move every 2D canvas example onto it, so their shapes and text
stop blurring on high-DPI screens while each example keeps its on-screen size.

Evidence (backlog entry, Ready): Phaser `ScaleManager` (`NONE`, `FIT`,
`ENVELOP`, `RESIZE`, `EXPAND`, `pixelArt`), Godot stretch (`canvas_items` /
`viewport` modes; `keep`, `expand`, `keep_width`, `keep_height` aspects; integer
scale), Pixi `resizeTo` + `resolution` + `autoDensity`.

## Acceptance criteria

AC1–AC11 are unit tests in `src/modules/viewport/` (pure layout math without a
DOM; jsdom with `ResizeObserver` and `matchMedia` stubbed for the rest).

- **AC1** `fixed` (default): CSS size `width·zoom × height·zoom`, backing store
  `round(css × pixelRatio)`, `vp.width/height` = design size,
  `vp.resolution = zoom · pixelRatio`. The parent is not measured.
- **AC2** `fit`: `scale = min(pw/W, ph/H)`, canvas centred with bars around it.
  With `integerScale`, the scale floors to a whole number (kept fractional below 1×).
- **AC3** `cover`: `scale = max(pw/W, ph/H)`, canvas centred, overflowing on one axis.
- **AC4** `expand`: scale as `fit`, then `vp.width/height` grow so the canvas fills
  the parent; `expandAxis: 'horizontal' | 'vertical'` lets only that axis grow
  (Godot `keep_height` / `keep_width`) and letterboxes the other.
- **AC5** `resize`: `vp.width/height = parent size / zoom`, scale = `zoom`.
  `zoom` is read only by `fixed` and `resize`.
- **AC6** `backing: 'design'`: the backing store is `vp.width × vp.height` and the
  browser scales it (`vp.resolution = 1`); `pixelArt: true` sets CSS
  `image-rendering: pixelated`. Default `backing: 'device'` as in AC1.
- **AC7** When the parent's size or the device pixel ratio changes, the viewport
  recomputes, writes the backing store only if its size changed (writing clears
  the canvas), then calls every `onResize` listener synchronously; a throwing
  listener is reported with `console.error` and the rest still run; `onResize`
  returns an unsubscribe. `createViewport` lays out synchronously.
- **AC8** `vp.projectPointer({ clientX, clientY })` returns game units in every
  mode (letterbox offset and cover overflow included), works detached
  (`const p = vp.projectPointer; p(ev)`, as `PointerProvider` calls it), and
  uses `vp.scale` when the canvas rect is 0 × 0 (`display: none`).
- **AC9** `pixelRatio` defaults to the tracked `window.devicePixelRatio`;
  `maxPixelRatio` (default none) caps it; an explicit `pixelRatio` turns tracking off.
- **AC10** `dispose()` stops all tracking, no listener fires afterwards, a canvas
  the viewport created is removed, an adopted canvas stays.
- **AC11** Failures: a non-positive or non-finite `width`, `height`, `zoom` or
  `pixelRatio` throws a `RangeError`; a measuring mode whose parent measures
  0 × 0 keeps its last layout (the design size at scale 1 before any) and, in
  development, warns once, as it does for a statically positioned parent;
  without `ResizeObserver` / `matchMedia` it lays out once and `refresh()` re-measures.
- **AC12** `Canvas2DRenderer` with `view: { x: 0, y: 0 }` under
  `setTransform(2, 0, 0, 2, 0, 0)` on a 1600 × 1200 backing store culls an entity
  at `x = 850` and draws one at `x = 750`; with `view.zoom = 2` the visible width is
  400; with an identity transform the cull is unchanged (`render-canvas2d.test.ts`).
- **AC13** Each of the 30 2D canvas examples builds its canvas through
  `createViewport`. A throwaway Playwright script (scratchpad) mounts each in the
  hub at windows 1280 × 900 and 420 × 900 and at `deviceScaleFactor` 1, 1.5 and 2,
  waits for its canvas, and checks the CSS size against the design constants
  (fixed: `W·zoom × H·zoom`; fit: wrapper width `min(container, W)`) and the backing
  store against AC1/AC6. Screenshots at 2 of asteroids, solitaire,
  top-down-shooter, pacman, render-pixi, and at 1.5 of rpg and tilemap, read by
  the main session: shapes and text sharp, no tile seams.
- **AC14** Pointer coordinates match at factors 1 and 2: solitaire (drag a card
  onto a pile), top-down-shooter (aim line ends at the cursor), render-pixi
  (hover highlights the sprite under the cursor), game-of-life (click toggles the
  cell under the cursor), physics-sandbox (drag moves the body under the
  cursor), tilemap (wheel zooms about the cursor). A grep finds no
  `new PointerProvider(` without `project:` in the 30 examples.
- **AC15** `git diff --stat main` lists no file under doom, minecraft,
  platformer-3d, portal or starfighter.
- **AC16** `npm run lint`, `typecheck`, `typecheck:examples` and `npm test` add no
  new failures (baseline: all green, 2794 tests).

## Design

```ts
type ScaleMode = 'fixed' | 'fit' | 'cover' | 'expand' | 'resize';
function createViewport(options: {
  parent: HTMLElement; width: number; height: number;
  canvas?: HTMLCanvasElement;            // adopt one where the page put it; else created, appended
  mode?: ScaleMode; zoom?: number; integerScale?: boolean;
  expandAxis?: 'both' | 'horizontal' | 'vertical';
  backing?: 'device' | 'design'; pixelArt?: boolean;
  pixelRatio?: number; maxPixelRatio?: number;
}): Viewport;
interface Viewport {
  readonly canvas: HTMLCanvasElement;
  readonly width: number; readonly height: number; // game units visible
  readonly scale: number;       // CSS px per game unit (CSS size = width · scale)
  readonly pixelRatio: number;  // backing px per CSS px
  readonly resolution: number;  // backing px per game unit
  readonly projectPointer: (ev: { clientX: number; clientY: number }) => { x: number; y: number };
  onResize(listener: (vp: Viewport) => void): () => void;
  refresh(): void; dispose(): void;
}
```

- **The canvas is the game area only.** Bars are the parent's background and the
  canvas rect drives `projectPointer`. Measuring modes place the canvas
  absolutely (`left/top/width/height`) in the parent, so the parent's size never
  depends on the canvas and two canvases or a DOM HUD can share it; the parent
  needs a positioned box with its own size (`overflow: hidden` for `cover`).
  `fixed` sets only the CSS size and leaves placement to the page.
- **Style ownership:** the viewport sets individual properties (`width`,
  `height`, and `position/left/top` or `image-rendering` when its options call
  for them), never `cssText`; examples set their own style properties one by one.
- **Renderers stay unaware of the viewport.** Canvas 2D: each frame starts with
  `ctx.setTransform(vp.resolution, 0, 0, vp.resolution, 0, 0)` and draws in game
  units; context state that a resize resets (`imageSmoothingEnabled`) is set again
  in `onResize`, which also redraws on-demand renderers. Pixi:
  `app.renderer.resize(vp.width, vp.height, vp.resolution)` at start and in
  `onResize`, `autoDensity` off (Pixi 8 then writes only the backing store).
  three.js: `setPixelRatio(vp.pixelRatio)` + `setSize(width·scale, height·scale,
  false)`, wired by `modules/render-three` later.
- **Tracking:** `ResizeObserver` on the parent (measuring modes) and
  `matchMedia('(resolution: <r>dppx)')`, re-armed after each change.
- **Pointer:** `modules/input`'s default projection maps to backing pixels, which
  become device pixels under a viewport, so adopters pass
  `project: vp.projectPointer`. Both READMEs say so.
- **Left out**, recorded in `docs/decisions.md`: Godot's distorting `ignore`
  (stretches pixels and pointer axes), min/max size clamps (the parent's CSS
  does it), fullscreen (the page picks which element goes fullscreen; the
  viewport follows the size change).

### Example adoption

Every example keeps its on-screen size. Examples that `putImageData` a
design-size buffer or upscale pixel art keep a design-size backing store.

- `fixed`, zoom 1, device backing: asteroids, breakout, flappy, frogger,
  game-of-life, jetpack, lunar-lander, physics-sandbox, platformer, solitaire,
  space-invaders, spacewar, top-down-shooter, tilemap, boids, critters,
  indy-500, rhythm, river-raid, snake, stealth-guard, woodcutter.
- `fixed`, zoom 2, `backing: 'design'`, `pixelArt` (today's CSS 2× upscale, no
  tile seams at fractional ratios): roguelike, rpg.
- `fit` in an `aspect-ratio` wrapper the example writes (they shrink with the
  page today): local-pong and pacman (`max-width` = design width; local-pong's
  border moves to the wrapper); worker-offload, and parallel-kernel and
  stress-storage with `backing: 'design'` for their `putImageData` buffers
  (their graph canvases use device backing), all `width: 100%`; render-pixi, both
  canvases in its stage, following the device ratio (its sprite counts are the
  same on both renderers, so the comparison stays fair).
- pacman re-bakes its maze and sprite sheet at `vp.resolution` in `onResize`
  (sprite renderables sized in game units); other loaded or baked bitmaps stay
  as they are.
- tilemap fills with `vp.width/height` instead of `ctx2d.canvas.width`.
- Hand-rolled pointer math (physics-sandbox, render-pixi, tilemap) and direct
  `projectPointer` calls (solitaire, game-of-life wheel) use `vp.projectPointer`;
  every `PointerProvider` gets `project: vp.projectPointer`.
- Each example's `modules` in `examples/manifest.ts` gains `viewport` in the same
  commit as its import (`scripts/examples.test.ts`).

## Checklist

Items 3–6 each run the AC13/AC14 script on their examples, lint,
`typecheck:examples` and `npm test`.

- [x] **viewport item 1 — module.** `src/modules/viewport/` (`layout.ts`,
  `viewport.ts`, `index.ts`, tests, `README.md`: modes, backing, Canvas 2D, Pixi,
  pointer and camera sections, no canon text); `viewport` in `scripts/manual.ts`
  `MODULE_CATEGORIES`; README samples compile or get a `SAMPLE_EXCLUSIONS`
  entry; `npm run docs:api` and `docs:usage`. AC1–AC11, AC16.
  - Visible after: nothing: no example uses it yet.
  - Needs you: nothing.
- [x] **viewport item 2 — renderer and doc fixes.** `applyView` divides the
  canvas size by the transform's scale (`ctx2d.getTransform()`, read before it
  scales) and by `zoom`; the test fake gains `getTransform`. READMEs: render-canvas2d
  ("Pixel scaling and DPI" → viewport; the overlay pass draws in the context's
  base units, game units under a viewport), camera (`viewportW/H` = `vp.width/height`,
  not `canvas.width`; drop the "DPI helpers stay in app code" line), render-pixi
  (hover sample uses `vp.projectPointer`), input (scaled canvases pass
  `project: vp.projectPointer`). AC12, AC16.
  - Visible after: nothing: no example scales its context yet.
  - Needs you: nothing.
- [x] **viewport item 3** — asteroids, breakout, flappy, frogger, game-of-life,
  jetpack, lunar-lander, physics-sandbox.
  - Visible after: these examples are sharp on a high-DPI screen.
  - Needs you: nothing.
- [x] **viewport item 4** — platformer, solitaire, space-invaders, spacewar,
  top-down-shooter, tilemap.
  - Visible after: these examples are sharp on a high-DPI screen.
  - Needs you: nothing.
- [x] **viewport item 5** — boids, critters, indy-500, rhythm, river-raid, snake,
  stealth-guard, woodcutter.
  - Visible after: these examples are sharp on a high-DPI screen.
  - Needs you: nothing.
- [ ] **viewport item 6** — roguelike, rpg, local-pong, pacman, worker-offload,
  parallel-kernel, stress-storage, render-pixi; plus one fit example mounted on
  the site (`npm run docs:dev`, Examples page).
  - Visible after: every 2D example is sharp on a high-DPI screen; roguelike and
    rpg look as before.
  - Needs you: open three examples in the hub on your own screen (at the end).
- [ ] **viewport item 7 — finish.** `docs/decisions.md`: narrow "Pixel / tile
  coordinate helpers stay in app code" to cell ↔ pixel (page ↔ canvas is the
  viewport's), add "the canvas is the game area; renderers stay unaware of the
  viewport" and the "Left out" list. `docs/backlog.md`: delete the viewport entry,
  rewrite the Modules order line to start "the audio unlock; canvas hit-testing;",
  add one Examples line "examples fill the hub stage in fullscreen (`fit`)".
  Delete this plan.
  - Visible after: nothing: docs only.
  - Needs you: nothing.
