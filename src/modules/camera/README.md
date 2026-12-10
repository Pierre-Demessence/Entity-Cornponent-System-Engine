# `@pierre/ecs/modules/camera`

2D camera component, follow system, and world↔view transforms. Zoom, offset,
limits, exponential smoothing, and a drag-margin deadzone, plus full-view colour
flashes and fades. Coming from Godot, the camera maps closely to `Camera2D`; the
flash and fade follow Phaser's `Camera.flash` and `Camera.fade`.

## API

```ts
interface Camera {
  x: number; // anchor centre, world coords
  y: number;
  viewportW: number; // viewport size, screen units
  viewportH: number;
  zoom: number; // magnification; screen = (world − topLeft) · zoom
  offsetX: number; // view shift from the anchor (Godot Camera2D.offset)
  offsetY: number;
  limitLeft: number; // world rect the view never shows past (Godot limit_*)
  limitTop: number;
  limitRight: number;
  limitBottom: number;
}

const CameraDef: ComponentDef<Camera>;
const CAMERA_NO_LIMIT: number; // large finite sentinel (JSON-safe, unlike Infinity)

// Construct with canonical defaults (zoom 1, no offset, no limits):
function makeCamera(options: {
  x: number; y: number; viewportW: number; viewportH: number;
  zoom?: number; offsetX?: number; offsetY?: number;
  limitLeft?: number; limitTop?: number; limitRight?: number; limitBottom?: number;
}): Camera;

// Zoom- and offset-aware transforms (vx/vy are screen units):
function worldToView(wx: number, wy: number, cam: Camera): { vx: number; vy: number };
function viewToWorld(vx: number, vy: number, cam: Camera): { wx: number; wy: number };

function cameraViewRect(cam: Camera): { x: number; y: number; w: number; h: number }; // world rect seen
function cameraToView(cam: Camera): { x: number; y: number; zoom: number };           // renderer input
function clampCameraToLimits(cam: Camera): void;                                       // enforce limit_*

interface CameraFollowTickCtx { world: EcsWorld; dtMs?: number }

interface CameraFollowOptions {
  cameraTag: TagDef;
  targetTag: TagDef;
  positionDef: ComponentDef<{ x: number; y: number }>;
  name?: string;
  runAfter?: string[];
  smoothing?: number; // exponential ease toward target (per second); needs ctx.dtMs
  deadzoneW?: number; // chase horizontally only once the target leaves this half-width
  deadzoneH?: number;
}

function makeFollowCameraSystem<TCtx extends CameraFollowTickCtx>(
  options: CameraFollowOptions,
): SchedulableSystem<TCtx>;

// Flash and fade — a colour wash over the whole view, one per camera entity:
interface CameraWash {
  color: string; // any CSS colour
  alpha: number; // current opacity 0..1, rewritten by the wash system each tick
  from: number; // alpha at the start
  to: number; // alpha at the end
  durationMs: number;
  elapsedMs: number;
  kind: 'flash' | 'fade';
}

const CameraWashDef: ComponentDef<CameraWash>;

function makeCameraFlash(options: {
  durationMs: number; color?: string; intensity?: number; // defaults '#fff', 1
}): CameraWash;
function makeCameraFade(options: {
  durationMs: number; color?: string; direction?: 'in' | 'out'; // defaults '#000', 'out'
}): CameraWash;

interface CameraWashSystemOptions {
  cameraTag: TagDef;
  flashEasing?: Easing; // default linear
  fadeInEasing?: Easing; // default linear
  fadeOutEasing?: Easing; // default linear
  name?: string;
  runAfter?: string[];
}

function makeCameraWashSystem<TCtx extends { world: EcsWorld; dtMs?: number }>(
  options: CameraWashSystemOptions,
): SchedulableSystem<TCtx>;
```

## Driving a renderer

`cameraToView(cam)` returns `{ x, y, zoom }` — the viewport's top-left in world
coords plus zoom — which is exactly the `view` shape
[`modules/render-canvas2d`](../render-canvas2d/README.md) consumes. This keeps
the renderer **decoupled** from this module: it never imports `camera`, it just
takes a plain view transform.

```ts
renderer.render({ atlases, ctx2d, world, view: cameraToView(cam) });
```

For zoom-aware **pointer picking**, `viewToWorld(screenX, screenY, cam)` is the
canonical unproject (replaces hand-rolled `(px − tx) / zoom`).

## Units

- `cam.x, cam.y` is the **anchor centre** of the view in world coords
  (Bevy/Godot convention, not top-left). `offsetX/Y` shift the view from it.
- `viewportW, viewportH` are the size of the view in **screen units**; the world
  span seen on an axis is `viewport / zoom`. When driving
  `modules/render-canvas2d`, set these to the game-unit size of the canvas:
  [`modules/viewport`](../viewport/README.md)'s `vp.width` and `vp.height`, set
  again in `onResize`. Without a viewport, a canvas drawn at one pixel per unit
  uses `canvas.width` and `canvas.height`. The renderer derives its cull rect from
  the canvas's backing size and the context's scale, so a mismatch would offset
  culling.
- `worldToView` returns a **screen-unit** offset from the viewport top-left
  (zoom-applied). A world point at the camera centre maps to
  `(viewportW/2, viewportH/2)` at any zoom.
- `limit*` are world coords; `clampCameraToLimits` (and the follow system) keep
  the visible rect inside them, centring on the midpoint when a limit span is
  narrower than the view.

## Flash and fade

A wash is a `CameraWashDef` component on the camera entity. Set one to start an
effect; it replaces any wash already running there. `makeCameraWashSystem`
advances every `cameraTag`-tagged camera's wash by `ctx.dtMs`, eases `alpha`
(clamped to `[0, 1]`) and removes the component once the colour has cleared.

- **Flash** — the colour appears at `intensity` and clears over `durationMs`:
  a hit, a pickup, a lightning strike.
- **Fade-out** (`direction: 'out'`) — the view dissolves into the colour and
  stays there until you delete the component, so the scene stays hidden across a
  level change.
- **Fade-in** (`direction: 'in'`) — the view clears from the colour; the
  component is removed at the end.

```ts
import { easeOutQuad } from '@pierre/ecs/modules/easing';
import { CameraWashDef, makeCameraFade, makeCameraFlash, makeCameraWashSystem } from '@pierre/ecs/modules/camera';

world.registerComponent(CameraWashDef);
scheduler.add(makeCameraWashSystem({ cameraTag: CameraTag, flashEasing: easeOutQuad }));

const washes = world.getStore(CameraWashDef);
washes.set(cameraId, makeCameraFlash({ color: '#f33', durationMs: 250, intensity: 0.6 }));

// Level change: fade out, swap the level, then fade back in.
washes.set(cameraId, makeCameraFade({ durationMs: 400 }));
// …once the fade-out has finished (wash.elapsedMs >= wash.durationMs) and the
// level is loaded:
washes.set(cameraId, makeCameraFade({ direction: 'in', durationMs: 400 }));
```

The module has no completion event: read `wash.elapsedMs >= wash.durationMs` to
know a held fade-out has finished. A camera has one wash slot, so a flash set
while a fade-out is held replaces it, and the flash's end then reveals the
scene. Skip the flash while a fade-out is held.

The module draws nothing. After the world, fill the whole view with the wash in
the same units as `viewportW` and `viewportH`:

```ts
const wash = world.getStore(CameraWashDef).get(cameraId);
if (wash) {
  ctx2d.globalAlpha = wash.alpha;
  ctx2d.fillStyle = wash.color;
  ctx2d.fillRect(0, 0, cam.viewportW, cam.viewportH);
  ctx2d.globalAlpha = 1;
}
```

Each effect's duration is set per call. Its curve is set per kind on the
system (`flashEasing`, `fadeInEasing`, `fadeOutEasing`), so a wash saves as plain
data and restores with the curves its system is configured with.
`modules/easing`'s ease-out curves give a flash a bright start that settles
quickly.

## Tags

The follow system requires **two** tags (the wash system needs only the first):

- `cameraTag` — identifies the camera entity (the observer). The
  system updates `CameraDef` components on every entity with this tag.
- `targetTag` — identifies what to follow (the subject). The system
  reads the position of the first entity with this tag (via
  `positionDef`) and centers all tagged cameras on it.

The module does not export built-in tags — games provide their own,
keeping tag ownership in app code.

**Naming caveat.** `CameraDef` serializes under the key `'camera'` (its
component name). Tag names share the same save-file namespace as
component names, so the `cameraTag` you pass **must not be named
`'camera'`** or save/load will collide. Use e.g. `'cameraEntity'` or
anything else distinct.

## `positionDef` parameter

The follow system reads target positions via a
`ComponentDef<{ x: number; y: number }>` passed in config. Any
component with `x` and `y` fields works — `PositionDef` from
`modules/transform` is the typical choice, but games with custom
position components (e.g. grid-cell integer coordinates) can pass
those instead. Keeps the module decoupled from `modules/transform`.

## Usage

```ts
import { EcsWorld } from '@pierre/ecs';
import { CameraDef, cameraToView, makeCamera, makeFollowCameraSystem } from '@pierre/ecs/modules/camera';
import { PositionDef } from '@pierre/ecs/modules/transform';

// Not 'camera' — tag names share the save namespace with component names.
const CameraTag = { name: 'cameraEntity' };
const PlayerTag = { name: 'player' };

const world = new EcsWorld();
world.registerComponent(PositionDef);
world.registerComponent(CameraDef);
world.registerTag(CameraTag);
world.registerTag(PlayerTag);

const playerId = world.createEntity();
world.getStore(PositionDef).set(playerId, { x: 0, y: 0 });
world.getTag(PlayerTag).add(playerId);

const cameraId = world.createEntity();
world.getStore(CameraDef).set(cameraId, makeCamera({
  x: 0, y: 0, viewportW: 400, viewportH: 250,
  limitLeft: 0, limitTop: 0, limitRight: mapW, limitBottom: mapH,
}));
world.getTag(CameraTag).add(cameraId);

const followSys = makeFollowCameraSystem({
  cameraTag: CameraTag,
  targetTag: PlayerTag,
  positionDef: PositionDef,
  smoothing: 10, // ease toward the player; pass ctx.dtMs each tick
});

// Schedule `followSys` before the render system each tick; then:
//   renderer.render({ ctx2d, world, view: cameraToView(cam) });
```

## Multi-camera

Multiple `cameraTag`-tagged entities are supported (splitscreen,
picture-in-picture, minimap). Every tagged camera follows the same
target — one `targetTag` applies to all. For distinct follow targets
per camera, register multiple follow-system instances with different
tag pairs.

Multiple `targetTag`-tagged entities are **not** supported — tag
exactly one, or the choice of follow target is undefined (iteration
order).

## Out of scope

- **Rotation** — not yet implemented. It needs a full affine transform and a
  conservative rotated-AABB cull, which the axis-aligned cull does not give.
- **Parallax layers** — a layer/scroll-factor model; also planned.
- **Shake** — not yet implemented.

Import via `@pierre/ecs/modules/camera`. Depends on
[`modules/math`](../math/README.md) (`clamp`, `clamp01`, `lerp`) and
[`modules/easing`](../easing/README.md) (the wash curves).
