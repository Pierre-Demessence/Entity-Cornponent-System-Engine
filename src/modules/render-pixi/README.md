# `@pierre/ecs/modules/render-pixi`

Draws entities through [PixiJS](https://pixijs.com): GPU batching, tint,
filters, masks, nine-slice panels, bitmap text and pointer hit-testing. The
same `PositionDef + RenderableDef` data that `Canvas2DRenderer` draws works
unchanged, and any PixiJS display object can be added for what that data cannot
express.

You own the PixiJS `Application` and call `app.render()` after `render`; the
renderer only keeps the scene in step with the world.

Requires `pixi.js` 8.23 or later (8.x), an optional peer dependency: install it in
your game (`npm install pixi.js`). Nothing else in the engine imports it.

## Dependencies

- [`modules/transform`](../transform/README.md): `PositionDef`, `RotationDef`
  and `ScaleDef` place every object.
- [`modules/render-canvas2d`](../render-canvas2d/README.md): `RenderableDef`,
  `OpacityDef`, `RenderOrderDef`, `ScreenSpaceDef` and the `RenderView` camera
  transform are shared with the Canvas 2D renderer.
- [`modules/render-scene-graph`](../render-scene-graph/README.md): each pass is
  a `SceneGraphRenderer`.

## API

```ts
interface PixiRendererOptions {
  stage: Container;
  textures?: PixiTextureSource;
  hitTester?: PixiHitTester;
  interactive?: boolean;
}

interface PixiRenderContext {
  world: EcsWorld;
  view?: RenderView;
}

interface PixiHitTester {
  hitTest: (x: number, y: number) => Container | null;
}

interface PixiTextureSource {
  getTexture: (atlas: string, frame: string) => Texture | undefined;
}

interface PixiTextureSourceOptions {
  scaleMode?: 'linear' | 'nearest';
}

function pixiTextureSource(
  frames: SpriteFrameSource,
  options?: PixiTextureSourceOptions,
): PixiTextureSource;

class PixiRenderer implements Renderer<PixiRenderContext> {
  readonly worldLayer: Container;
  readonly screenLayer: Container;
  constructor(options: PixiRendererOptions);
  render(ctx: PixiRenderContext): void;
  addPass<TObject extends Container, TRow extends unknown[] = unknown[]>(
    options: SceneGraphRendererOptions<TObject, TRow>,
  ): SceneGraphRenderer<TObject, TRow>;
  get(entityId: EntityId): Container | undefined;
  entityAt(x: number, y: number): EntityId | null;
  dispose(): void;
}

interface Tint { color: string }
const TintDef: ComponentDef<Tint>;
```

## Usage

```ts
import type { EcsWorld } from '@pierre/ecs';

import { PixiRenderer } from '@pierre/ecs/modules/render-pixi';
import { Application } from 'pixi.js';

declare const world: EcsWorld;

const app = new Application();
await app.init({ width: 800, height: 600 });
document.body.append(app.canvas);

const renderer = new PixiRenderer({ stage: app.stage });

// Each frame:
renderer.render({ world });
app.render();
```

`PixiRenderer` adds two layers to `stage`: `worldLayer`, which the camera moves,
and `screenLayer`, drawn above it and never moved. An entity with
`ScreenSpaceDef` lives in the screen layer, with `PositionDef` read as pixels;
adding or removing the component moves its object between the layers.

### Camera

`view` is the same `RenderView` `Canvas2DRenderer` takes, so `cameraToView` from
[`modules/camera`](../camera/README.md) drives it:

```ts
renderer.render({ world, view: { x: 100, y: 50, zoom: 2 } });
```

`(x, y)` is the world point at the top-left corner and `zoom` (default 1)
magnifies. Leave `view` out and the world layer is back at identity. The renderer
does no culling; PixiJS's GPU handles the volume, and `cullable` stays yours to
set on a custom pass's objects.

### What every object gets

Each frame, before a pass's own `sync`, the renderer sets these from the entity.
A component the entity lacks puts the property back to its default.

| Component | Sets | Default |
| --- | --- | --- |
| `PositionDef` | `position` | left where it is |
| `RotationDef` | `rotation` | 0 |
| `ScaleDef` | `scale` | 1 |
| `OpacityDef` | `alpha` | 1 |
| `RenderOrderDef` | `zIndex` | 0 |
| `TintDef` | `tint` | white |
| `ScreenSpaceDef` | the parent layer | world layer |

Set these properties through the components, or from the pass's `sync`, which
runs after and wins: anything `create` sets on them is overwritten. That
includes `width` and `height` on a `Sprite`, which are stored in `scale`: size
such an object with `ScaleDef`, or in the pass's `sync`.

Draw order is `zIndex`, low first. Objects with the same `zIndex` draw in the
order they joined their layer (their entity's first frame), not in component
store order, so give entities that must stack a distinct `RenderOrderDef`.

### Tint

`TintDef` is `{ color: string }`, a CSS colour multiplied into the object's
colours (`'#ff0000'`, `'red'`, `'rgb(0, 128, 255)'`; white leaves them as they
are). A colour PixiJS cannot read is rejected when the component is loaded or
deserialized, not while drawing. Canvas 2D ignores it.

### Drawing `RenderableDef`

The built-in pass draws every entity with `PositionDef + RenderableDef`, with the
same anchors, `lineWidth`, `flipH` / `flipV` and `dw` / `dh` as `Canvas2DRenderer`.
`renderer.get(id)` returns its object, a `Container` that holds one drawable
(`Graphics`, `Text` or `Sprite`; none while the renderable draws nothing). The
object leaves the layer and is destroyed when its entity stops matching.

The drawable follows the renderable: set it with `set`, or edit the object
`get` returns in place (a polygon's points too), and the next `render` shows
it. A renderable that has not changed is not redrawn. Changing between `rect`,
`circle` and `polygon` redraws the same `Graphics`; changing to or from `text` or
`sprite` replaces the drawable.

| `kind` | Drawn as | Notes |
| --- | --- | --- |
| `rect` | `Graphics` | `anchor` is `'top-left'` (default) or `'center'`. |
| `circle` | `Graphics` | `anchor` is `'center'` (default) or `'top-left'` of the bounding box. |
| `polygon` | `Graphics` | `points` are relative to the position; `closed: false` strokes an open line. |
| `text` | `Text` | See below. |
| `sprite` | `Sprite` | See below. |

A shape with neither `fill` nor `stroke` draws nothing, and `stroke` is
`lineWidth` (default 1) wide, centred on the outline. `fill` and `stroke` are
CSS colour strings; one PixiJS cannot read draws nothing and, in development,
logs a warning once.

`blendMode` is a canvas `globalCompositeOperation`; `'source-over'`,
`'lighter'`, `'multiply'` and `'screen'` map to PixiJS's `normal`, `add`,
`multiply` and `screen`, and any other value draws normally. It is set on the
wrapper, so it also applies to a drawable the pass replaces.

#### Text

`font` takes the form `[italic] [bold|<weight>] <n>px <family>` (`'16px sans'`,
`'italic bold 20px Georgia, serif'`, `'600 13px system-ui'`), with a weight of
`100` to `900`. Any other form (`'12px/1.6 monospace'`, `'1.5em serif'`, an empty
string) draws nothing and, in development, logs a warning once; it never throws.
Text with neither `fill` nor `stroke` draws nothing; with only `stroke` it draws
the outline. A `\n` in `text` starts a new line in PixiJS, where Canvas 2D's
`fillText` draws it as a space.

`align` maps to the text's `anchor.x` (`left` / `start` 0, `center` 0.5,
`right` / `end` 1). `baseline` places the text from the font's metrics through
the same 2D canvas the browser measures with, so `top`, `middle`, `bottom`,
`hanging` and `ideographic` sit where `fillText` puts them, and `alphabetic`
(the default) at the font's measured ascent. With no 2D canvas to ask
(a test environment), `top` and `hanging` fall back to the top of the text box,
`middle` to its middle and `bottom` and `ideographic` to its bottom. The text
and its measurement are the browser's: PixiJS rasterizes it, so it can differ
from `fillText` by a pixel or two, and PixiJS measures the ascent once per font, so
load a web font before the first frame that uses it. In PixiJS the stroke is
drawn under the fill, where Canvas 2D draws it on top.

#### Sprites

A `sprite` resolves its `atlas` + `frame` through the `textures` option, a
`PixiTextureSource` with `getTexture(atlas, frame)`. `pixiTextureSource` adapts
a `SpriteFrameSource` to one, so the registry that feeds `Canvas2DRenderer`
feeds `PixiRenderer` too:

```ts
import type { EcsWorld } from '@pierre/ecs';

import { PixiRenderer, pixiTextureSource } from '@pierre/ecs/modules/render-pixi';
import { TextureAtlasRegistry } from '@pierre/ecs/modules/texture-atlas';
import { Container } from 'pixi.js';

declare const world: EcsWorld;
declare const stage: Container;
declare const image: HTMLImageElement; // the loaded atlas image

const atlases = new TextureAtlasRegistry().add('sheet', image, {
  hero: { x: 0, y: 0, w: 32, h: 32 },
});
const renderer = new PixiRenderer({ stage, textures: pixiTextureSource(atlases) });

// An entity with RenderableDef { kind: 'sprite', atlas: 'sheet', frame: 'hero' } is drawn.
renderer.render({ world });
```

All the frames of one atlas image share one PixiJS texture source, which lets
PixiJS batch their sprites, and asking for a frame twice returns the same
`Texture`. The sprite is drawn at the frame's size, or at `dw` x `dh`, centred on
the position (`anchor: 'top-left'` puts its corner there). `flipH` / `flipV`
mirror its content: a centred sprite around its centre, and a top-left one inside
the rectangle it fills unflipped, as `Canvas2DRenderer` does.

A frame that does not resolve, or no `textures` option, draws nothing and never
throws; the pass asks again each frame until the frame resolves, so an atlas can
load after the first `render`. Once resolved, the texture is kept until the
renderable changes, so replacing an atlas that live sprites already use shows on
the next change to each sprite's renderable, not on the next frame.

`pixiTextureSource(frames, { scaleMode: 'nearest' })` samples the textures
without smoothing, which keeps pixel art sharp as `imageSmoothingEnabled = false`
does on a canvas; leave it out for PixiJS's default (`'linear'`).

Textures from PixiJS `Assets` can be handed over directly with your own
`getTexture`:

```ts
import type { PixiTextureSource } from '@pierre/ecs/modules/render-pixi';
import type { Texture } from 'pixi.js';

declare const loaded: Record<string, Texture>;

const textures: PixiTextureSource = {
  getTexture: (atlas, frame) => loaded[`${atlas}/${frame}`],
};
```

The pass never destroys a texture; the sprite's `Texture` outlives it.

## Custom passes

`addPass` takes the same options as a `SceneGraphRenderer` and returns that
renderer, so `pass.get(id)` finds the object a pass holds. `create` builds any
PixiJS object, which gets the shared sync above. `remove` runs once the object
has left its layer; the renderer destroys only the objects its own built-in pass
built, so an object a custom pass built is yours to destroy in `remove`.

Filters, masks, nine-slice panels and bitmap text hold GPU objects or setup that
a serializable component cannot carry, so they are built in a pass:

```ts
import type { EcsWorld } from '@pierre/ecs';

import { PixiRenderer } from '@pierre/ecs/modules/render-pixi';
import { PositionDef } from '@pierre/ecs/modules/transform';
import { BitmapText, BlurFilter, Container, Graphics, NineSliceSprite, Sprite, Texture } from 'pixi.js';

declare const world: EcsWorld;
declare const renderer: PixiRenderer;
declare const panelTexture: Texture;
declare const PanelTag: { name: string };
declare const LabelTag: { name: string };
declare const GlowTag: { name: string };
declare const FogTag: { name: string };

// Nine-slice panel: the corners keep their size while the middle stretches.
renderer.addPass({
  select: w => w.query(PositionDef).withTag(w.getTag(PanelTag)),
  create: () => new NineSliceSprite({
    texture: panelTexture,
    leftWidth: 12,
    topHeight: 12,
    rightWidth: 12,
    bottomHeight: 12,
    width: 200,
    height: 80,
  }),
});

// Bitmap text: install a `BitmapFont` first, or PixiJS builds one from the style.
renderer.addPass({
  select: w => w.query(PositionDef).withTag(w.getTag(LabelTag)),
  create: () => new BitmapText({ text: 'Score', style: { fontFamily: 'Arial', fontSize: 24 } }),
  sync: (label, [id]) => {
    label.text = `Entity ${id}`;
  },
});

// Filter: the object holds the filter instance, so build it in `create`.
renderer.addPass({
  select: w => w.query(PositionDef).withTag(w.getTag(GlowTag)),
  create: () => {
    const sprite = new Sprite(Texture.WHITE);
    sprite.filters = [new BlurFilter({ strength: 4 })];
    return sprite;
  },
  remove: (sprite) => {
    sprite.destroy();
  },
});

// Mask: a Container holds the content and the mask, so the mask moves and is
// destroyed with it. (PixiJS 8 deprecates adding children to a Sprite.)
renderer.addPass({
  select: w => w.query(PositionDef).withTag(w.getTag(FogTag)),
  create: () => {
    const fog = new Container();
    const content = new Sprite(Texture.WHITE);
    content.setSize(120, 80);
    const hole = new Graphics().circle(60, 40, 40).fill(0xFFFFFF);
    fog.addChild(content, hole);
    fog.mask = hole;
    return fog;
  },
  remove: (fog) => {
    fog.destroy({ children: true });
  },
});

renderer.render({ world });
```

## Picking

`entityAt(x, y)` answers "which entity is under the pointer?" for what the
renderer drew. It asks `hitTester` for the topmost object at the point and walks
up its parents to the nearest object a pass built, so a hit on a child of a
custom object still resolves to its entity.

```ts
import type { PixiRenderer } from '@pierre/ecs/modules/render-pixi';
import type { Viewport } from '@pierre/ecs/modules/viewport';
import type { Application } from 'pixi.js';

declare const app: Application;
declare const renderer: PixiRenderer;
declare const vp: Viewport; // the viewport that sizes app.canvas

// Created with:
// new PixiRenderer({
//   stage: app.stage,
//   hitTester: app.renderer.events.rootBoundary,
//   interactive: true,
// });
app.canvas.addEventListener('pointermove', (ev) => {
  const { x, y } = vp.projectPointer(ev);
  console.log('hovered entity', renderer.entityAt(x, y));
});
```

- Coordinates are PixiJS screen coordinates: the size passed to `app.renderer.resize`, which
  under a [`modules/viewport`](../viewport/README.md) is game units, so `vp.projectPointer`
  gives them. For a canvas drawn at one pixel per CSS pixel, they are the offset from
  `getBoundingClientRect()`. `render-dom`'s
  `entityAtPoint` also returns an id or `null`, but takes client coordinates.
- `interactive` (default `false`) sets `eventMode = 'static'` on every object still at
  PixiJS's default mode so PixiJS can hit-test it, which wakes PixiJS's event system. While it is off,
  `entityAt` returns `null`.
- Without `hitTester`, `entityAt` throws and names the option.
- A custom object can set its own `eventMode` (kept as long as it is not
  PixiJS's default) or `hitArea` in `create`.

## Resetting the world

`dispose()` removes every pass's objects from the layers, destroying the
built-in pass's objects and calling each custom pass's `remove`; the next
`render` rebuilds what is still selected. The two layers stay in the stage.
Entity ids restart after `world.clearAll()` or `world.loadJSON(...)`, so call
`dispose()` then. Rendering a different `world` object disposes the same way
first.

## Not included (by design)

- **The `Application`, its canvas and ticker.** You create them, size them and
  call `app.render()`.
- **Culling.** PixiJS draws everything on the layers; set `cullable` on objects
  that need it.
- **Filters, masks, nine-slice and bitmap text as components.** They come from
  a custom pass.
- **Loading textures.** Load them with PixiJS `Assets` and hand them over
  through `textures`.
