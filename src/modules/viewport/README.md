# `@pierre/ecs/modules/viewport`

Creates and sizes the game canvas: scale modes, a backing store that matches
the screen's pixel density, resize tracking, and a pointer projection into game
units. Coming from Phaser, this maps to `ScaleManager`; from Godot, to the
window's stretch modes; from Pixi, to `resizeTo` with `resolution`.

Game code draws in **game units**, the size the game was designed at. The
viewport decides how many CSS pixels a game unit takes (`scale`) and how many
backing pixels (`resolution`), so shapes and text stay sharp on a high-density
screen and the game keeps its size when the window changes.

## API

```ts
type ScaleMode = 'fixed' | 'fit' | 'cover' | 'expand' | 'resize';

function createViewport(options: {
  parent: HTMLElement;
  width: number; // design size, game units
  height: number;
  canvas?: HTMLCanvasElement; // adopt a canvas the page already has
  mode?: ScaleMode; // default 'fixed'
  zoom?: number; // 'fixed' and 'resize' only; default 1
  integerScale?: boolean; // 'fit' and 'expand'; default false
  expandAxis?: 'both' | 'horizontal' | 'vertical'; // 'expand' only
  backing?: 'device' | 'design'; // default 'device'
  pixelArt?: boolean; // image-rendering: pixelated
  pixelRatio?: number; // default: window.devicePixelRatio, tracked
  maxPixelRatio?: number;
}): Viewport;

interface Viewport {
  readonly canvas: HTMLCanvasElement;
  readonly width: number; // game units visible
  readonly height: number;
  readonly scale: number; // CSS px per game unit
  readonly pixelRatio: number; // backing px per CSS px
  readonly resolution: number; // backing px per game unit
  readonly projectPointer: (ev: { clientX: number; clientY: number }) => { x: number; y: number };
  onResize(listener: (vp: Viewport) => void): () => void;
  refresh(): void;
  dispose(): void;
}
```

`createViewport` lays out synchronously, so the canvas is ready to draw on when
it returns. A canvas it creates is appended to `parent`; one passed as `canvas`
stays where the page put it.

```ts
import { createViewport } from '@pierre/ecs/modules/viewport';

declare const stage: HTMLElement;

const vp = createViewport({ parent: stage, width: 800, height: 600, mode: 'fit' });
const ctx = vp.canvas.getContext('2d')!;

vp.onResize(() => redraw());
function redraw(): void {
  ctx.setTransform(vp.resolution, 0, 0, vp.resolution, 0, 0);
  ctx.fillRect(0, 0, vp.width, vp.height);
}
redraw();
```

## Scale modes

The canvas is the **game area** only. The bars around it are the parent's
background.

| Mode | Scale | Visible size (`vp.width × vp.height`) |
| --- | --- | --- |
| `fixed` (default) | `zoom` | the design size |
| `fit` | the largest that fits the parent | the design size, centred with bars |
| `cover` | the smallest that fills the parent | the design size, overflowing on one axis |
| `expand` | as `fit` | grows to fill the parent |
| `resize` | `zoom` | the parent's size ÷ `zoom` |

- `fixed` sets only the canvas's CSS size and leaves its placement to the page.
  It never measures the parent.
- `integerScale` floors the scale of `fit` and `expand` to a whole number once it
  reaches 1×, which keeps pixel art free of uneven pixels. Below 1× the scale
  stays fractional so the game still fits.
- `expandAxis` lets `expand` grow one axis only, as in Godot's `keep_height`
  (`'horizontal'`: the width grows) and `keep_width` (`'vertical'`: the height
  grows). The other axis keeps the design size and the canvas is centred on it.
  Where the parent is narrower than the design shape, the canvas letterboxes
  instead of cropping, as in `fit`.
- Every mode but `fixed` measures `parent` and places the canvas absolutely
  inside it, so the parent's size never depends on the canvas and a DOM HUD or a
  second canvas can share it. The parent needs `position: relative` (or any
  positioned box) and a size of its own; add `overflow: hidden` for `cover`.

## Backing store

`backing: 'device'` (default) gives the canvas `round(css size × pixelRatio)`
pixels: one per device pixel. `resolution = scale · pixelRatio` is the factor
from game units to backing pixels.

`backing: 'design'` gives it `vp.width × vp.height` pixels and lets the browser
scale it (`resolution` is 1). Use it for pixel art, with `pixelArt: true` so the
browser scales with hard edges, and for code that writes a design-size buffer
with `putImageData`.

The pixel ratio follows `window.devicePixelRatio` and updates when the window
moves to another screen or the page zoom changes. `maxPixelRatio` caps it (a
cheaper backing store on a 3× phone); an explicit `pixelRatio` fixes it and
turns the tracking off.

## Resizing

When the parent's size or the pixel ratio changes, the viewport recomputes its
layout, rewrites the canvas's backing store **only if its size changed**, then
calls every `onResize` listener synchronously. Writing the backing store clears
the canvas and resets the 2D context's state, so a listener redraws what the
canvas holds and sets state such as `imageSmoothingEnabled` again. A listener
that throws is reported with `console.error` and the others still run.

Without `ResizeObserver` or `matchMedia` (a headless test), the viewport lays
out once; `refresh()` measures the parent again and re-reads the pixel ratio.

A measuring mode whose parent measures 0 × 0 (hidden, or not laid out yet) keeps
its last layout, which is the design size at scale 1 before there is one. In
development it warns once, as it does for a statically positioned parent.
`dispose()` stops all tracking, drops the listeners and removes a canvas the
viewport created.

## Canvas 2D

Start each frame with the scale, then draw in game units:

```ts
import { createViewport } from '@pierre/ecs/modules/viewport';

declare const stage: HTMLElement;

const vp = createViewport({ parent: stage, width: 800, height: 600 });
const ctx = vp.canvas.getContext('2d')!;

function frame(): void {
  ctx.setTransform(vp.resolution, 0, 0, vp.resolution, 0, 0);
  ctx.clearRect(0, 0, vp.width, vp.height);
  ctx.fillRect(10, 10, 100, 50);
}
```

[`modules/render-canvas2d`](../render-canvas2d/README.md) draws under whatever
transform the context holds, so the call above is all it needs; its camera `view`
and culling work in game units. Bitmaps you load or bake stay at their own
resolution; re-bake one in `onResize` from `vp.resolution` to keep it sharp when
it is drawn larger than it was made.

## Pixi

Pixi's `Renderer` takes the size in game units and the resolution separately.
Turn `autoDensity` off, so Pixi writes only the backing store and leaves the
canvas's CSS size to the viewport:

```ts
import { createViewport } from '@pierre/ecs/modules/viewport';
import { Application } from 'pixi.js';

declare const stage: HTMLElement;

const vp = createViewport({ parent: stage, width: 800, height: 600, mode: 'fit' });
const app = new Application();
await app.init({ autoDensity: false, canvas: vp.canvas, height: vp.height, resolution: vp.resolution, width: vp.width });
vp.onResize(() => app.renderer.resize(vp.width, vp.height, vp.resolution));
```

For three.js, [`modules/render-three`](../render-three/README.md)'s
`resizeThreeRenderer(renderer, vp, { updateStyle: false })` takes the viewport as
it is; the `false` leaves the CSS size to the viewport.

## Pointer

`vp.projectPointer({ clientX, clientY })` returns the point in game units, for
every mode: the letterbox offset and the part of a `cover` canvas that overflows
are accounted for. It is bound, so it can be passed on detached.

[`modules/input`](../input/README.md)'s default projection reports **backing
pixels**, which under a viewport differ from game units by `resolution`. Pass the
viewport's projection instead:

```ts
import { PointerProvider } from '@pierre/ecs/modules/input';
import { createViewport } from '@pierre/ecs/modules/viewport';

declare const stage: HTMLElement;

const vp = createViewport({ parent: stage, width: 800, height: 600, mode: 'fit' });
const pointer = new PointerProvider({ target: vp.canvas, project: vp.projectPointer });
```

When the canvas is hidden (`display: none`) it has no rect to divide by, so the
projection falls back to `vp.scale`.

## With the camera

[`modules/camera`](../camera/README.md)'s `viewportW` and `viewportH` are the
visible size in game units: set them to `vp.width` and `vp.height`, and again in
`onResize`, so a growing `expand` or `resize` viewport shows more of the world.
