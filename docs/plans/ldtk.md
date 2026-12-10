# `modules/ldtk`

Delivers the Ready backlog entry `modules/ldtk`: an [LDtk](https://ldtk.io/)
project importer beside [`modules/tmx`](../../src/modules/tmx/README.md). The
entry has no ID, so items and commits say "item n", as earlier module plans did.

Status: all items done; waiting for the user's checks and "finish" (the plan is then deleted).

## Goal

A game loads a level drawn in the LDtk editor in a few calls: its tiles appear
as sprites, its walls and other painted grid values can be queried, and each
placed entity (player start, chest, door) becomes an ECS entity whose
editor-set fields the game reads with their types.

## Acceptance criteria

- **AC1 Parse.** `parseLdtk` reads a project whose `jsonVersion` major is 1
  into the model of Design: worlds, levels, layers of all four types, tiles
  with flips and alpha, IntGrid values, entities, level and entity fields,
  tilesets, enums, the table of contents. Without the Multi-Worlds flag the
  project has one world built from the root fields. Check: unit tests on
  hand-written fixtures (every layer type, a layer offset, a flipped and a
  translucent tile, an IntGrid layer carrying auto-tiles, both world modes) and
  on a trimmed excerpt of LDtk's own `Typical_2D_platformer_example.ldtk`
  (MIT; item 1 confirms the licence and names it in the test).
- **AC2 Layout.** `LdtkLevel.layers` is bottom-most first (LDtk stores
  top-most first). WHEN the layout is `LinearHorizontal` / `LinearVertical`
  (LDtk writes `worldX = worldY = -1`), the parser places the levels as the
  editor shows them: in file order, in a row / column, 48 px apart. Check: unit
  tests.
- **AC3 External levels.** WHEN a level file is passed in `options.levels`, its
  layers are read; WHEN it is not, the level has `layers: null` and its
  `externalRelPath`; `parseLdtkLevel(project, levelJson)` then fills that
  level's layers in place. Check: unit tests.
- **AC4 Fields.** `ldtkField(fields, name, kind)` returns the typed value of
  each kind (Int, Float, String incl. Multilines, Bool, Color, Point,
  EntityRef, Enum, FilePath, Tile) or `null` when the editor left it empty;
  `ldtkArrayField` does the same for `Array<…>` (an empty array is `[]`). WHEN
  the field is missing or of another kind, both throw naming the field and
  both kinds. Check: unit tests.
- **AC5 Atlas.** `buildLdtkAtlas` registers one atlas per tileset, named by its
  identifier, with one frame per tile id, sliced from the file's
  `pxWid` / `pxHei`. WHEN tiles come from a sheet with `spacing` and
  `padding`, every tile's frame equals its `src`. Every tileset rectangle the
  loaded levels and the definitions name (entity tiles, enum icons, Tile
  fields, IntGrid value tiles) gets a frame that `ldtkTileSprite` returns.
  WHEN `images` has no entry for the `relPath` of a tileset a layer definition
  or a loaded layer's tiles use, it throws naming the tileset and path; any other tileset without an
  image (unused, or LDtk's built-in icons) is skipped. Check: unit tests.
- **AC6 Spawn.** `spawnLdtkLevel` creates one sprite entity per tile of each
  visible layer at origin + layer offset + tile `px`, with flips and a render
  order equal to the layer's bottom-first index, and `OpacityDef` when alpha ×
  layer opacity < 1. Each entity instance (any layer visibility) gets an ECS
  entity with `PositionDef` at origin + layer offset + `px` (its pivot point),
  then its handler by identifier runs; `resolve` returns the ECS id of an
  entity spawned in the same call, else `undefined`. Check: unit tests.
- **AC7 Errors.** Invalid JSON, a `jsonVersion` whose major is not 1, a missing
  required field (message names its path, e.g.
  `levels[2].layerInstances[0].__cWid`) and an unknown layer type throw.
  Check: unit tests.
- **AC8 Example.** `examples/ldtk` loads one LDtk level of the Tiny Dungeon
  tiles: arrows/WASD move the hero from the Player entity's spot; IntGrid
  walls block; walking into a chest shows its loot (Enum field); standing on a
  sign shows its text (String field); a portal moves the hero to its target
  (EntityRef field). Check: `game.test.ts` drives each of these; a headless
  Playwright run with no console error, screenshots at 1280 × 720 and phone
  width looked at by the main session.
- **AC9 Gate.** Green after every item: `lint`, `typecheck`,
  `typecheck:examples`, `test`, with `docs:api`, `docs:usage` and (item 3)
  `docs:examples` regenerated; `scripts/architecture.test.ts` passes, so each
  module the code imports is named in the README.

## Design

- **One importer module.** `src/modules/ldtk/` holds parser, atlas builder and
  spawner, as `bevy_ecs_ldtk` does; `tilemap` stays Tiled-shaped (gids on a
  grid, where LDtk places tiles by pixel and stacks several per cell). README
  dependencies: `texture-atlas`, `render-canvas2d`, `transform`. Manual group
  "World, saves and services", beside `tmx`.
- **Signatures** (all synchronous; `json` is the text or the parsed object, as
  `parseJsonAtlas` takes):
  - `parseLdtk(json, options?: { levels?: Record<string, string | object> }): LdtkProject`
    — `levels` keyed by `externalRelPath`.
  - `parseLdtkLevel(project, json): LdtkLevel` — fills the matching level
    (by `iid`) in place and returns it; throws if no level matches.
  - `ldtkField(fields, name, kind)`, `ldtkArrayField(fields, name, kind)`.
  - `findLdtkLevel(project, identifierOrIid)`, `findLdtkLayer(level, identifier)`,
    `findLdtkEntity(project, iidOrRef): { entity, layer, level } | undefined`
    (loaded levels only), `ldtkIntGridAt(layer, cx, cy): number` (0 outside).
  - `buildLdtkAtlas({ project, images: Record<string, CanvasImageSource>, registry? }): TextureAtlasRegistry`
    — `images` keyed by tileset `relPath`; with `registry`, adds to it
    (re-adding an atlas replaces it with the superset).
  - `ldtkTileSprite(project, rect): { atlas: string; frame: string }`.
  - `spawnLdtkLevel({ world, project, level, entities?, onTile?, origin? }): { ids: Map<string, EntityId>; tiles: number }`
    — `entities: Record<string, (id, entity, ctx) => void>` by identifier,
    `ctx = { level, layer, layerIndex, resolve(ref): EntityId | undefined }`;
    `onTile(id, tile, layer, layerIndex)`; `origin` defaults to
    `(level.worldX, level.worldY)`.
- **Model**, camelCase and plain, as `tmx`: `LdtkProject { jsonVersion,
  bgColor, worlds, levels, tilesets, layerDefs, entityDefs, enums, toc }`
  (`levels` is the flat list of every world's level objects, the same objects
  `LdtkWorld.levels` holds); `LdtkWorld { identifier, iid, layout, gridWidth,
  gridHeight, levels }`; `LdtkLevel { identifier, iid, uid, worldX, worldY,
  worldDepth, pxWidth, pxHeight, bgColor, bgImage, fields, neighbours, layers:
  LdtkLayer[] | null, externalRelPath }`; `LdtkLayer { identifier, iid,
  defUid, type, gridSize, cWidth, cHeight, offsetX, offsetY (__pxTotal…),
  opacity, visible, tilesetUid (override applied), intGrid: Int32Array | null,
  tiles, entities }`; `LdtkTile { x, y, srcX, srcY, tileId, flipX, flipY,
  alpha }`; `LdtkEntity { identifier, iid, defUid, x, y, cx, cy, width,
  height, pivotX, pivotY, tags, tile, color, fields }`. Tilesets keep
  `customData` and `enumTags`; layer defs keep IntGrid values and parallax
  factors; enums merge internal and external. `tiles` is `gridTiles` for a
  Tiles layer, `autoLayerTiles` otherwise. `LdtkFields = Record<string, {
  type: string; value: unknown }>`; `Enum` matches `LocalEnum.*` and
  `ExternEnum.*`; `Point` is `{ cx, cy }`, `EntityRef` `{ entityIid, layerIid,
  levelIid, worldIid }`, `Tile` `{ tilesetUid, x, y, w, h }`, `Color` `#rrggbb`.
- **Format facts** (1.5.3 schema, LDtk's sample and source): `t = row ×
  __cWid + column`, `src = padding + cell × (grid + spacing)`; entity `px` is
  the pivot point; tile and entity `px` exclude the layer offset; `f` bit 0
  flips X, bit 1 Y; intGrid `0` is empty; editor-only data (rule definitions,
  `realEditorValues`, saved selections, cached pixels) is not parsed.
- **Spawn rules.** Tiles: `anchor: 'top-left'`, `dw` / `dh` the tileset grid
  size, atlas = tileset identifier; hidden layers skipped. `OpacityDef`
  needed but unregistered → throws naming it. Entities are all created first,
  then handlers run, so a forward reference resolves. No component records an
  LDtk identifier or iid: handlers tag what they need, and `ids` maps iids.
  No level background, entity tile or parallax is drawn. One entity per tile
  costs what `spawnTilemap` costs; the README says so and points large levels
  at the `tilemap` V2 entry.
- **Example `examples/ldtk`** ("Level (LDtk)", group `subsystem`): one 24 × 16
  level at 16 px of `kenney_tiny-dungeon/Tilemap/tilemap.png` (1 px spacing),
  at `examples/ldtk/src/dungeon.ldtk` with the image's real relative path, so
  it opens in LDtk. Layers: Entities; Decor (Tiles, one flipped tile); Walls
  (IntGrid, 1 = wall); Floor (Tiles). Entities: Player, Chest ×2 (`loot:
  LocalEnum.Item`), Sign (`text`), Portal ×2 (`target: EntityRef`); level
  field `title`. A throwaway scratchpad script writes the file; only the file
  is committed. The hero moves cell by cell (as `roguelike`), walls are
  `ldtkIntGridAt` lookups, the camera fits the level. One HUD line above the
  canvas: level title, then the latest message. Logic in `game.ts`, page in
  `main.ts` exporting `start(container): () => void` as `tilemap` does; the
  page layout is the other examples', so no design board.

## Checklist

- [x] **Item 1 — Parser.** `ldtk.ts` (model, `parseLdtk`, `parseLdtkLevel`,
  lookups incl. `ldtkIntGridAt`), `fields.ts`, tests and fixtures beside them,
  `index.ts`, README (parse, fields, lookups), `MODULE_CATEGORIES` in
  `scripts/manual.ts`. Record the baseline first. Verify AC1–AC4, AC7, AC9.
- [x] **Item 2 — Atlas and spawn.** `atlas.ts`, `spawn.ts`, tests, README
  (atlas, spawn, end-to-end, dependencies, size note). Verify AC5, AC6, AC9.
- [x] **Item 3 — Example.** Level file, `game.ts` + `game.test.ts`, `main.ts`,
  `index.html`, Vite setup as `tilemap`; manifest (modules exactly those
  imported), `loaders.ts`, hub dependency, `npm install` for the lockfile.
  Verify AC8, AC9.
- [x] **Item 4 — Finish.** Delete the backlog entry and its name in the
  Modules order line; decisions: one importer module, layers bottom-first;
  regenerate docs. The plan is deleted when the user says "finish".

For the user, whole checklist:

- Visible after: the "Level (LDtk)" example in the hub, from item 3; items 1–2
  change nothing visible.
- Needs you: walk the example once (at the end); if you have LDtk, open
  `examples/ldtk/src/dungeon.ldtk` and check it loads with its tiles (at the
  end).
