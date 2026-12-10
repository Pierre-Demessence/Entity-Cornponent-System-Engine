# `@pierre/ecs/modules/ldtk`

Read [LDtk](https://ldtk.io/) projects (`.ldtk`, JSON major version 1) into
plain data: worlds, levels, layers, tiles, IntGrid values, entities with their
editor-set fields, and the tileset, layer, entity and enum definitions. Pure,
synchronous and DOM-free, so it runs unchanged in the browser and under
`jsdom`. Beside [`modules/tmx`](../tmx/README.md), which does the same for
Tiled maps.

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
