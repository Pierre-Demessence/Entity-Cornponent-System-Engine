# `@pierre/ecs/modules/texture-atlas`

Load sprite sheets — TexturePacker / Kenney XML, TexturePacker and Aseprite
JSON, or a plain grid of equal frames — and resolve sprite names to
drawable image rectangles. Pairs with the `sprite` renderable kind in
[`modules/render-canvas2d`](../render-canvas2d/README.md). `parseAsepriteAtlas`
also returns the sheet's animation tags as clips for
[`modules/animation`](../animation/README.md) (a type-only dependency).

## `parseTexturePackerAtlas(xml)`

Pure, DOM-free parser for the common atlas XML shape Kenney ships:

```xml
<TextureAtlas imagePath="simpleSpace_sheet@2.png">
  <SubTexture name="enemy_A.png" x="400" y="256" width="96" height="96"/>
</TextureAtlas>
```

Returns `{ imagePath, frames }` where `frames` maps each `name` to a
source rectangle `{ x, y, w, h }`.

Rotated frames are not supported: a `rotated="true"` attribute throws rather
than mis-rendering.

## `parseJsonAtlas(json)`

Reads a TexturePacker JSON export, in either form — `frames` as an object
keyed by name (JSON hash), or as a list of `{ filename, … }` (JSON array).
Takes the JSON text or the parsed object (what `jsonAsset` returns), and
returns the same `{ imagePath, frames }`, with `imagePath` from `meta.image`.

Rotated and trimmed frames throw; export with rotation and trimming off.

## `parseAsepriteAtlas(json)`

Reads an Aseprite export (`aseprite -b --sheet sheet.png --data sheet.json
--list-tags file.aseprite`, hash or array format) and also turns each frame
tag into a `SpriteClip` named after the tag:

```ts
const { imagePath, frames, clips } = parseAsepriteAtlas(json);
registry.add('hero', image, frames);
for (const [name, clip] of Object.entries(clips))
  clipRegistry.register(name, clip);
```

Frames keep the names Aseprite gives them (`hero 0.aseprite` by default), and a
clip lists those names. A tag's `from` / `to` index the sheet's frame list, so
export one entry per frame of the document (not `--split-layers` or
`--split-tags`).

- A tag's `direction` — `forward`, `reverse`, `pingpong`, `pingpong_reverse` —
  sets the order its frames play in.
- Aseprite times each frame; a clip has one `fps`. A clip ticks at the finest
  step its frames' durations share and lists a longer frame several times, so
  a 200 ms frame among 100 ms ones appears twice.
- A tag with no `repeat` loops. A tag with `repeat: n` plays its frames n
  times and stops on the last one (for a `pingpong` tag, one play is the trip
  out and back, ending on the frame after the first).
- Clip names are the tags' names, so two sheets that both have an `idle` tag
  need a prefix before they share one `SpriteClipRegistry`.

## `sliceGrid(options)`

Cuts a sheet of equally sized frames — a Phaser spritesheet, a Godot
`Sprite2D` with `hframes` / `vframes` — into a frame map keyed by index
(`'0'`, `'1'`, …), row by row from the top-left:

```ts
registry.add('hero', image, sliceGrid({
  frameWidth: 16,
  frameHeight: 16,
  imageWidth: image.width,
  imageHeight: image.height,
  spacing: 1, // gap between frames; `margin` is the border before the first one
}));
```

`startIndex` shifts the keys (a Tiled sheet counts from its `firstgid`),
`frameCount` stops short of a half-empty last row, and `columns` sets the column
count when the width alone would give the wrong one (a margin wider than a frame). It throws on an image smaller than one frame or a
`frameCount` the grid cannot hold.
[`buildTilemapAtlas`](../tilemap/README.md) slices a map's tileset with it.

## `TextureAtlasRegistry`

Holds one or more loaded atlases and resolves `atlas` + `frame` names to
`{ image, sx, sy, sw, sh }`:

```ts
const registry = new TextureAtlasRegistry();
registry.add('space', image, parseTexturePackerAtlas(xml).frames);
registry.getFrame('space', 'enemy_A.png');
// → { image, sx: 400, sy: 256, sw: 96, sh: 96 }
```

Pass the registry to the renderer via
`Canvas2DRenderContext.atlases`; it structurally satisfies the
renderer's `SpriteFrameSource` contract, so the two modules stay
decoupled.

## End-to-end

The consumer composes loading itself — typically with
[`modules/asset-loader`](../asset-loader/README.md):

```ts
const [image, xml] = await loader.loadMany([
  imageAsset('/sheet.png'),
  textAsset('/sheet.xml'),
]);
const registry = new TextureAtlasRegistry();
registry.add('space', image, parseTexturePackerAtlas(xml).frames);

// later, per render:
renderer.render({ atlases: registry, ctx2d, world });
```

Set a sprite renderable on an entity:

```ts
world.getStore(RenderableDef).set(id, {
  atlas: 'space',
  frame: 'enemy_A.png',
  kind: 'sprite',
});
```

Import via `@pierre/ecs/modules/texture-atlas`.
