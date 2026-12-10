# `@pierre/ecs/modules/ldtk`

Read [LDtk](https://ldtk.io/) projects (`.ldtk`, JSON major version 1) into
plain data: worlds, levels, layers, tiles, IntGrid values, entities with their
editor-set fields, and the tileset, layer, entity and enum definitions. Then
slice the tileset images into an atlas and spawn a level as sprite and entity
components. Parsing is pure, synchronous and DOM-free, so it runs unchanged in
the browser and under `jsdom`. Beside [`modules/tmx`](../tmx/README.md) and
[`modules/tilemap`](../tilemap/README.md), which do the same for Tiled maps.

Editor-only data is not parsed: auto-layer rule definitions, saved tile
selections and cached pixel data.

## `parseLdtk(json, options?)`

`json` is the file's text or the already parsed object. It returns an
`LdtkProject`:

```ts
import { parseLdtk } from '@pierre/ecs/modules/ldtk';

const project = parseLdtk(ldtkText);
// project.worlds    — LdtkWorld[]; one world unless Multi-Worlds is on
// project.levels    — every world's levels, in one flat list
// project.tilesets  — tileset definitions (image path, grid size, spacing, padding)
// project.layerDefs — layer definitions (IntGrid values, parallax)
// project.entityDefs, project.enums, project.toc
```

- **Levels and layers.** `level.layers` lists layers **bottom-most first**
  (LDtk stores them top-most first), so the index is a draw order. A layer
  carries `tiles` (the placed tiles of a Tiles layer, the auto-layer tiles of
  any other layer, first is beneath), `entities`, and `intGrid`.
- **Coordinates.** A tile's `x` / `y` and an entity's `x` / `y` are pixels in
  the layer and exclude the layer's `offsetX` / `offsetY`. An entity's `x` / `y`
  is its pivot point (`pivotX` / `pivotY`, 0 to 1). A level's `worldX` /
  `worldY` is its place in the world.
- **Tiles.** `tileId` is `row × columns + column` in the layer's tileset;
  `srcX` / `srcY` is the tile's corner in the image (spacing and padding
  included); `flipX` / `flipY` mirror it and `alpha` is 0 to 1. A layer's
  `tilesetUid` is the tileset its tiles come from, the instance's override
  applied.
- **IntGrid.** `layer.intGrid` is a row-major `Int32Array` of
  `cWidth × cHeight` values, `0` for an empty cell, and `null` on other layer
  types. An IntGrid layer can also carry auto-layer `tiles`.
- **Worlds.** Without the Multi-Worlds option the project has one world, built
  from the root fields. In the `LinearHorizontal` and `LinearVertical`
  layouts LDtk stores no position (`-1`); the parser places the levels as the
  editor shows them: in file order, in a row or a column, 48 px apart.
- **Enums.** The project's own and its external enums are merged in
  `project.enums`; their colours are `#rrggbb`.
- **Errors.** Invalid JSON, a `jsonVersion` whose major is not 1, a required
  field that is missing or of the wrong type, and an unknown layer type throw
  an `Error` whose message names the path, such as
  `ldtk: levels[2].layerInstances[0].__cWid is missing`.

### Levels saved in separate files

With the project option "Save levels separately", each level's layers live in
their own file. Pass the files' text (or parsed objects) keyed by the level's
`externalRelPath`:

```ts
const project = parseLdtk(ldtkText, {
  levels: { 'dungeon/Level_0.ldtkl': level0Text },
});
```

A level whose file is not passed has `layers: null` and keeps its
`externalRelPath`. Load it later with `parseLdtkLevel`, which fills the level
whose `iid` matches, in place, and returns it:

```ts
import { findLdtkLevel, parseLdtkLevel } from '@pierre/ecs/modules/ldtk';

const level = parseLdtkLevel(project, level1Text);
console.log(level === findLdtkLevel(project, 'Level_1')); // true
```

## Fields

Entities and levels carry `fields`: each editor-set value by field identifier,
with its LDtk type name. `ldtkField` and `ldtkArrayField` read one as a typed
value:

```ts
import { ldtkArrayField, ldtkField } from '@pierre/ecs/modules/ldtk';

const hp = ldtkField(entity.fields, 'hp', 'Int'); // number | null
const loot = ldtkArrayField(entity.fields, 'loot', 'Enum'); // (string | null)[] | null
```

| Kind        | Value                                                      |
| ----------- | ---------------------------------------------------------- |
| `Int`       | `number`                                                   |
| `Float`     | `number`                                                   |
| `String`    | `string` (single-line and multi-line text)                 |
| `Bool`      | `boolean`                                                  |
| `Color`     | `#rrggbb`                                                  |
| `Point`     | `{ cx, cy }`, a grid cell                                  |
| `EntityRef` | `{ entityIid, layerIid, levelIid, worldIid }`              |
| `Enum`      | the selected value name (local and external enums)         |
| `FilePath`  | the path, relative to the project file                     |
| `Tile`      | `{ tilesetUid, x, y, w, h }`, a rectangle of a tileset     |

Both return `null` when the editor left the field empty; `ldtkArrayField`
returns `[]` for an array with no element and `null` for an element the
editor left unset. They throw, naming the field and the
two kinds, when the field is missing or is not of the kind asked for (an
`Array<Int>` field is `'Int'` to `ldtkArrayField` only), and when a stored
value does not have the shape of its kind.

## Lookups

```ts
import {
  findLdtkEntity,
  findLdtkLayer,
  findLdtkLevel,
  ldtkField,
  ldtkIntGridAt,
} from '@pierre/ecs/modules/ldtk';

const level = findLdtkLevel(project, 'Level_0')!; // by identifier or iid
const walls = findLdtkLayer(level, 'Walls')!; // by identifier
const blocked = ldtkIntGridAt(walls, 3, 4) !== 0; // 0 outside the layer

const target = ldtkField(entity.fields, 'target', 'EntityRef');
const found = target && findLdtkEntity(project, target); // { entity, layer, level }
```

- `findLdtkLevel` and `findLdtkEntity` return `undefined` when nothing matches;
  `findLdtkEntity` takes an iid or an `EntityRef` value and searches the levels
  whose layers are loaded.
- `findLdtkLayer` returns `undefined` for an unknown identifier and throws when
  the level's layers are not loaded.
- `ldtkIntGridAt` throws on a layer that is not an IntGrid layer.

## Atlas

`buildLdtkAtlas` registers one atlas per tileset in a `TextureAtlasRegistry`,
named by the tileset's identifier, with one frame per tile id (`'0'`, `'1'`, …)
cut from the file's width and height, spacing and padding included, so each
frame equals the `srcX` / `srcY` of the tiles placed from it. Load the images
yourself and pass them by the tileset's `relPath`:

```ts
import { buildLdtkAtlas, ldtkTileSprite } from '@pierre/ecs/modules/ldtk';

const atlases = buildLdtkAtlas({
  project,
  images: { 'tiles/dungeon.png': dungeonImage }, // keyed by tileset.relPath
});
```

- **Other rectangles.** Every tileset rectangle the project names also has a
  frame: entity tiles, enum icons and IntGrid value tiles from the definitions,
  and the `Tile` fields of the loaded levels. `ldtkTileSprite(project, rect)`
  returns the `{ atlas, frame }` to draw one with a `sprite` renderable:

  ```ts
  const chest = findLdtkEntity(project, 'chest-iid')!.entity;
  const sprite = chest.tile && ldtkTileSprite(project, chest.tile); // { atlas, frame }
  ```

- **Missing images.** `images` must hold the image of every tileset a layer
  draws from; otherwise it throws, naming the tileset and the path. A tileset no
  layer uses, one with no image path, and LDtk's built-in icons are skipped and
  get no atlas.
- **More levels.** Pass `registry` to add to an existing one. After loading
  another level with `parseLdtkLevel`, build again into the same registry: each
  atlas is replaced by one that also holds the new level's `Tile` field
  rectangles.

## Spawn

`spawnLdtkLevel` spawns one level into an `EcsWorld` and returns
`{ ids, tiles }`: the ECS entity of each LDtk entity by iid, and the number of
tile entities.

- **Tiles.** Every tile of every visible layer becomes a `top-left` sprite of
  the layer's tileset atlas, sized to the tileset's grid, at the level's origin
  plus the layer offset plus the tile's pixel position, flipped as the tile is.
  `RenderOrderDef` is the layer's index in `level.layers` (bottom-most first),
  so upper layers draw on top. A tile whose alpha times the layer's opacity is
  below 1 also gets `OpacityDef`, which must be registered in the world; the call
  throws, naming it, before spawning anything otherwise.
- **Entities.** Every entity instance, in a visible layer or a hidden one, gets
  `PositionDef` at the origin plus the layer offset plus its pivot point. Then
  the handler of its identifier runs. All entities of the call exist before the
  first handler runs, so `ctx.resolve(ref)` finds one that comes later in the
  file. It takes an iid or an `EntityRef` field value, and returns `undefined`
  for an entity that is not part of the call.
- **Nothing is tagged for you.** No component records an LDtk identifier or iid;
  a handler adds the tags and components it needs. `onTile` does the same for
  tiles.
- **Origin.** It defaults to the level's world position (`worldX`, `worldY`);
  pass `origin` to place the level elsewhere.
- **Not drawn.** The level background, entity tiles (draw one with
  `ldtkTileSprite` in a handler) and parallax.
- **Errors.** A level whose `layers` is `null` (separate file not loaded)
  throws, as does a layer that places tiles with a tileset the project does not
  define.

```ts
import { ldtkField, spawnLdtkLevel } from '@pierre/ecs/modules/ldtk';

const { ids, tiles } = spawnLdtkLevel({
  world,
  project,
  level,
  entities: {
    Player: (id, entity, ctx) => {
      world.getTag(PlayerTag).add(id);
    },
    Portal: (id, entity, ctx) => {
      const target = ldtkField(entity.fields, 'target', 'EntityRef');
      const destination = target ? ctx.resolve(target) : undefined; // an ECS id, or undefined
      if (destination !== undefined)
        links.set(id, destination);
    },
  },
  onTile: (id, tile, layer) => {
    if (layer.identifier === 'Walls')
      world.getTag(SolidTag).add(id);
  },
});
```

### End to end

```ts
import { buildLdtkAtlas, findLdtkLevel, parseLdtk, spawnLdtkLevel } from '@pierre/ecs/modules/ldtk';
import { OpacityDef, RenderableDef, RenderOrderDef } from '@pierre/ecs/modules/render-canvas2d';
import { PositionDef } from '@pierre/ecs/modules/transform';

const project = parseLdtk(ldtkText);
const atlases = buildLdtkAtlas({ project, images: { 'tiles/dungeon.png': dungeonImage } });

world.registerComponent(PositionDef);
world.registerComponent(RenderableDef);
world.registerComponent(RenderOrderDef);
world.registerComponent(OpacityDef);

spawnLdtkLevel({ world, project, level: findLdtkLevel(project, 'Level_0')! });
// `atlases` goes to Canvas2DRenderContext.atlases; the Canvas2DRenderer draws the level.
```

### Size

One entity is spawned per tile, as `spawnTilemap` does, so a very large level
costs that many entities and sprite draws. For levels of that size, bake the
layers to an offscreen canvas instead, as the `tilemap` example does.

## Dependencies

- `modules/texture-atlas`: `TextureAtlasRegistry`, `sliceGrid`
- `modules/render-canvas2d`: `RenderableDef`, `RenderOrderDef`, `OpacityDef`
- `modules/transform`: `PositionDef`
