# `@pierre/ecs/modules/render-three`

Connects a game to [three.js](https://threejs.org): show a `Camera3D` entity
through a three.js camera with one call, and size the three.js renderer with
another.

You own the scene, the renderer and the draw call (`renderer.render(scene,
camera)`); this module only keeps the camera and the renderer's size in step
with your data.

Requires `three` 0.187 or later, an optional peer dependency: install it in your
game (`npm install three`). Nothing in the engine imports it: the module types
the parts of three.js it touches structurally, so it adds nothing to your bundle.

## Dependencies

- [`modules/camera-3d`](../camera-3d/README.md): the `Camera3D` lens, the
  `CameraPose` and `getCameraPose` the copy reads.
- [`modules/math`](../math/README.md): `radToDeg`, since three.js takes its field
  of view in degrees.

## API

```ts
function copyCamera3DToThree(camera: ThreeCamera, lens: Camera3D, pose: CameraPose): void;
function syncThreeCamera(world: EcsWorld, entity: EntityId, camera: ThreeCamera): boolean;

interface RenderSize { width: number; height: number; pixelRatio: number; scale?: number } // scale: CSS px per unit, default 1
interface ResizeThreeRendererOptions { updateStyle?: boolean }              // default true
function resizeThreeRenderer(
  renderer: ThreeRenderer,
  size: RenderSize,
  options?: ResizeThreeRendererOptions,
): void;

type ThreeCamera = ThreePerspectiveCamera | ThreeOrthographicCamera;
```

`ThreePerspectiveCamera`, `ThreeOrthographicCamera` and `ThreeRenderer` list the
fields and methods the calls use. `THREE.PerspectiveCamera`,
`THREE.OrthographicCamera` and `THREE.WebGLRenderer` satisfy them as they are
(`WebGPURenderer` satisfies `ThreeRenderer` too).

- `copyCamera3DToThree` sets the camera's position, rotation, `near` and `far`,
  then `fov` (converted to degrees) and `aspect` for a perspective lens, or the
  view box for an orthographic one (`orthoSize` high, `orthoSize × aspect`
  wide). It then calls `updateProjectionMatrix()` and `updateMatrixWorld()`, so
  the camera's `projectionMatrix` and `matrixWorldInverse` equal
  `camera3DProjectionMatrix(lens)` and `camera3DViewMatrix(pose)`, and code that
  reads `matrixWorld` before the draw sees this frame's pose.
- It throws, changing nothing, when the lens and the camera disagree: an
  orthographic lens on a `PerspectiveCamera`, or the reverse. The error names
  both.
- `syncThreeCamera` is the per-frame call: it reads the entity's `Camera3D` and
  its pose and copies them. It returns `false`, changing nothing, when the entity
  has no `Camera3D`. A missing `Position3D` or `Rotation3D` means the origin or
  unrotated.
- `resizeThreeRenderer` sets the pixel ratio, then the size. The size is
  `width × scale` CSS pixels (`scale` defaults to 1): the drawing buffer is that
  times `pixelRatio` wide, and the canvas keeps its on-page size. A
  [`modules/viewport`](../viewport/README.md) `Viewport` has these fields, so
  pass it as it is. By default it also writes the canvas's CSS size, as three.js
  does, so a canvas never ends up `pixelRatio` times too large on a high-DPI
  screen. Pass `{ updateStyle: false }` when your layout owns the canvas's CSS
  size.

## Usage

```ts
import type { EcsWorld, EntityId } from '@pierre/ecs';

import { resizeThreeRenderer, syncThreeCamera } from '@pierre/ecs/modules/render-three';
import { PerspectiveCamera, Scene, WebGLRenderer } from 'three';

declare const world: EcsWorld;
declare const cameraEntity: EntityId;

const renderer = new WebGLRenderer();
const scene = new Scene();
const camera = new PerspectiveCamera();
document.body.append(renderer.domElement);

resizeThreeRenderer(renderer, { height: 540, pixelRatio: window.devicePixelRatio, width: 960 });

// Each frame, after the camera entity's pose is final:
syncThreeCamera(world, cameraEntity, camera);
renderer.render(scene, camera);
```

When the size changes, call `resizeThreeRenderer` and update the lens's
`viewportW` / `viewportH` from the same size; the next copy carries the new
aspect across.

## With the viewport

Let a `Viewport` own the canvas's CSS size, and give three.js that canvas. Pass
`updateStyle: false` so three.js leaves the CSS size to the viewport, and call
it again on every resize, which includes a change of pixel ratio. three.js sets
the backing store itself, rounding down where the viewport rounds to nearest, so
the two can differ by one device pixel:

```ts
import { resizeThreeRenderer } from '@pierre/ecs/modules/render-three';
import { createViewport } from '@pierre/ecs/modules/viewport';
import { WebGLRenderer } from 'three';

declare const stage: HTMLElement;

const vp = createViewport({ parent: stage, width: 800, height: 600, mode: 'resize' });
const renderer = new WebGLRenderer({ canvas: vp.canvas });
resizeThreeRenderer(renderer, vp, { updateStyle: false });
vp.onResize(() => {
  resizeThreeRenderer(renderer, vp, { updateStyle: false });
  // Also set the camera lens's viewportW / viewportH to vp.width / vp.height.
});
```

## Left to you

- **`zoom` and `setViewOffset`** are not touched. Keep `zoom` at 1: a camera
  zoomed in no longer matches `screenPointToRay` and `worldToScreen`, which
  follow the lens.
- **The camera has no parent** (or an identity one) and `matrixAutoUpdate` on,
  since the pose is copied as a local transform. A camera added straight to the
  scene is fine; a camera inside a moving group is not.

## Not included (by design)

- **Drawing and the scene.** You call `renderer.render`; an `Object3D` already
  is a [`SceneGraph`](../render-scene-graph/README.md) node, so
  `render-scene-graph` keeps entities and objects in step.
- **Render targets** (render-to-texture, portal views).
- **Copying `Position3D` / `Rotation3D` / `Scale3D` onto meshes.** Set them in
  your `render-scene-graph` pass's `sync`.
- **Creating the canvas or the renderer.**
