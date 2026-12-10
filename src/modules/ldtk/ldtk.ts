/**
 * Parser for the [LDtk project format](https://ldtk.io/json/) (`.ldtk`, major
 * version 1): worlds, levels, layers of the four layer types, tiles, entities
 * and their editor-set fields, plus the definitions a game looks them up in.
 *
 * Pure and synchronous: no DOM, no I/O. A level saved in a separate file
 * ("Save levels separately") is passed in as text or an object, never fetched.
 * Editor-only data (auto-layer rule definitions, saved selections, cached
 * pixels) is not parsed.
 */

/** The value of one field instance: its LDtk type name and its raw value. */
export interface LdtkFieldInstance {
  /** LDtk's type name: `Int`, `Float`, `String`, `Multilines`, `Bool`, `Color`, `Point`, `EntityRef`, `Tile`, `FilePath`, `LocalEnum.<name>`, `ExternEnum.<name>` or `Array<...>` of one of them. */
  type: string;
  /** The value as stored in the file; read it with {@link ldtkField} or {@link ldtkArrayField}. */
  value: unknown;
}

/** Field instances of a level or an entity, by field identifier. */
export type LdtkFields = Record<string, LdtkFieldInstance>;

/** The four layer types an LDtk layer can have. */
export type LdtkLayerType = 'AutoLayer' | 'Entities' | 'IntGrid' | 'Tiles';

/** How an LDtk world arranges its levels. */
export type LdtkWorldLayout = 'Free' | 'GridVania' | 'LinearHorizontal' | 'LinearVertical';

/** A rectangle of a tileset image, in pixels. */
export interface LdtkTileRect {
  /** Height in pixels. */
  h: number;
  /** Uid of the tileset the rectangle belongs to. */
  tilesetUid: number;
  /** Width in pixels. */
  w: number;
  /** Left edge in pixels. */
  x: number;
  /** Top edge in pixels. */
  y: number;
}

/** A reference to an entity instance, as an `EntityRef` field holds it. */
export interface LdtkEntityRef {
  /** Iid of the referenced entity. */
  entityIid: string;
  /** Iid of the layer holding the entity. */
  layerIid: string;
  /** Iid of the level holding the layer. */
  levelIid: string;
  /** Iid of the world holding the level. */
  worldIid: string;
}

/** One tile of a Tiles layer or of an auto-layer's generated tiles. */
export interface LdtkTile {
  /** Opacity from 0 to 1. */
  alpha: number;
  /** Mirrored horizontally. */
  flipX: boolean;
  /** Mirrored vertically. */
  flipY: boolean;
  /** Left edge of the tile in the tileset image, in pixels. */
  srcX: number;
  /** Top edge of the tile in the tileset image, in pixels. */
  srcY: number;
  /** Tile id in the layer's tileset (`row × columns + column`). */
  tileId: number;
  /** Left edge in the layer, in pixels; the layer offset is not included. */
  x: number;
  /** Top edge in the layer, in pixels; the layer offset is not included. */
  y: number;
}

/** One entity placed in an Entities layer. */
export interface LdtkEntity {
  /** The entity's display colour, `#rrggbb`. */
  color: string;
  /** Grid column of the pivot point. */
  cx: number;
  /** Grid row of the pivot point. */
  cy: number;
  /** Uid of the entity definition. */
  defUid: number;
  /** Editor-set field values, by field identifier. */
  fields: LdtkFields;
  /** Height in pixels. */
  height: number;
  /** Entity definition identifier, such as `Player`. */
  identifier: string;
  /** Unique id of this instance. */
  iid: string;
  /** Horizontal pivot, 0 (left) to 1 (right). */
  pivotX: number;
  /** Vertical pivot, 0 (top) to 1 (bottom). */
  pivotY: number;
  /** Tags of the entity definition. */
  tags: string[];
  /** The tile the editor draws for the entity, when it has one. */
  tile: LdtkTileRect | null;
  /** Width in pixels. */
  width: number;
  /** Pivot point in the layer, in pixels; the layer offset is not included. */
  x: number;
  /** Pivot point in the layer, in pixels; the layer offset is not included. */
  y: number;
}

/** One layer of a level. */
export interface LdtkLayer {
  /** Height in grid cells. */
  cHeight: number;
  /** Width in grid cells. */
  cWidth: number;
  /** Uid of the layer definition. */
  defUid: number;
  /** The layer's entities (only an Entities layer has any). */
  entities: LdtkEntity[];
  /** Grid cell size in pixels. */
  gridSize: number;
  /** Layer definition identifier, such as `Collisions`. */
  identifier: string;
  /** Unique id of this instance. */
  iid: string;
  /**
   * Row-major IntGrid values (`row × cWidth + column`), `0` for an empty cell;
   * `null` unless the layer is an IntGrid layer.
   */
  intGrid: Int32Array | null;
  /** Total horizontal offset in pixels (definition plus instance). */
  offsetX: number;
  /** Total vertical offset in pixels (definition plus instance). */
  offsetY: number;
  /** Opacity from 0 to 1. */
  opacity: number;
  /**
   * The layer's tiles in draw order (first is beneath): the placed tiles of a
   * Tiles layer, the auto-layer tiles of any other layer.
   */
  tiles: LdtkTile[];
  /** Uid of the tileset the tiles come from (the instance's override applied), if any. */
  tilesetUid: number | null;
  /** The layer type. */
  type: LdtkLayerType;
  /** Whether the layer is shown in the editor. */
  visible: boolean;
}

/** The background image of a level, as the editor positions it. */
export interface LdtkLevelBackground {
  /** Height of the cropped part of the image, in pixels. */
  cropH: number;
  /** Width of the cropped part of the image, in pixels. */
  cropW: number;
  /** Left edge of the cropped part of the image, in pixels. */
  cropX: number;
  /** Top edge of the cropped part of the image, in pixels. */
  cropY: number;
  /** Image path, relative to the project file. */
  relPath: string;
  /** Horizontal scale of the cropped part. */
  scaleX: number;
  /** Vertical scale of the cropped part. */
  scaleY: number;
  /** Left edge in the level, in pixels. */
  x: number;
  /** Top edge in the level, in pixels. */
  y: number;
}

/** A level touching or overlapping another one on the world map. */
export interface LdtkNeighbour {
  /** Direction: `n`, `s`, `w`, `e`, `nw`, `ne`, `sw`, `se`, `<` (lower depth), `>` (greater depth) or `o` (overlap). */
  dir: string;
  /** Iid of the neighbouring level. */
  levelIid: string;
}

/** One level of a world. */
export interface LdtkLevel {
  /** Background colour, `#rrggbb` (the project default when the level has none). */
  bgColor: string;
  /** Background image, when the level has one. */
  bgImage: LdtkLevelBackground | null;
  /** Path of the level's own file when levels are saved separately, else `null`. */
  externalRelPath: string | null;
  /** Level field values, by field identifier. */
  fields: LdtkFields;
  /** Level identifier, such as `Level_0`. */
  identifier: string;
  /** Unique id of the level. */
  iid: string;
  /**
   * Layers, bottom-most first (LDtk stores top-most first). `null` while the
   * level's separate file has not been loaded.
   */
  layers: LdtkLayer[] | null;
  /** Levels touching this one; empty in the linear layouts. */
  neighbours: LdtkNeighbour[];
  /** Height in pixels. */
  pxHeight: number;
  /** Width in pixels. */
  pxWidth: number;
  /** Numeric id of the level. */
  uid: number;
  /** Depth in the world: greater is drawn above. */
  worldDepth: number;
  /** Left edge in the world, in pixels. */
  worldX: number;
  /** Top edge in the world, in pixels. */
  worldY: number;
}

/** One world: a set of levels and how they are laid out. */
export interface LdtkWorld {
  /** Height of the world grid in pixels. */
  gridHeight: number;
  /** Width of the world grid in pixels. */
  gridWidth: number;
  /** World identifier. */
  identifier: string;
  /** Unique id of the world. */
  iid: string;
  /** How the levels are arranged. */
  layout: LdtkWorldLayout;
  /** The world's levels, in file order. */
  levels: LdtkLevel[];
}

/** A tileset definition. */
export interface LdtkTileset {
  /** Number of tile columns. */
  columns: number;
  /** Per-tile custom data the editor stores, by tile id. */
  customData: { data: string; tileId: number }[];
  /** `LdtkIcons` for LDtk's built-in icon sheet, which has no image file, else `null`. */
  embedAtlas: string | null;
  /** Tile ids carrying each enum value, when the tileset is tagged with an enum. */
  enumTags: { enumValueId: string; tileIds: number[] }[];
  /** Tile size in pixels. */
  gridSize: number;
  /** Tileset identifier. */
  identifier: string;
  /** Distance from the image border to the first tile, in pixels. */
  padding: number;
  /** Image height in pixels. */
  pxHeight: number;
  /** Image width in pixels. */
  pxWidth: number;
  /** Image path relative to the project file, or `null` when there is none. */
  relPath: string | null;
  /** Number of tile rows. */
  rows: number;
  /** Gap between two tiles, in pixels. */
  spacing: number;
  /** Numeric id of the tileset. */
  uid: number;
}

/** One value of an IntGrid layer definition. */
export interface LdtkIntGridValueDef {
  /** Display colour, `#rrggbb`. */
  color: string;
  /** Value name, if the author gave one. */
  identifier: string | null;
  /** Tile the editor shows for the value, when it has one. */
  tile: LdtkTileRect | null;
  /** The cell value (1 and up; 0 is an empty cell). */
  value: number;
}

/** A layer definition. */
export interface LdtkLayerDef {
  /** Grid cell size in pixels. */
  gridSize: number;
  /** Layer identifier. */
  identifier: string;
  /** The values an IntGrid layer can hold. */
  intGridValues: LdtkIntGridValueDef[];
  /** Horizontal offset in pixels. */
  offsetX: number;
  /** Vertical offset in pixels. */
  offsetY: number;
  /** Display opacity from 0 to 1. */
  opacity: number;
  /** Whether parallax also scales the layer. */
  parallaxScaling: boolean;
  /** Horizontal parallax factor. */
  parallaxX: number;
  /** Vertical parallax factor. */
  parallaxY: number;
  /** Uid of the tileset the layer draws from, if any. */
  tilesetUid: number | null;
  /** The layer type. */
  type: LdtkLayerType;
  /** Numeric id of the layer definition. */
  uid: number;
}

/** An entity definition. */
export interface LdtkEntityDef {
  /** Display colour, `#rrggbb`. */
  color: string;
  /** Default height in pixels. */
  height: number;
  /** Entity identifier, such as `Player`. */
  identifier: string;
  /** Horizontal pivot, 0 to 1. */
  pivotX: number;
  /** Vertical pivot, 0 to 1. */
  pivotY: number;
  /** How the editor draws the entity (`Rectangle`, `Ellipse`, `Tile` or `Cross`). */
  renderMode: string;
  /** Tags. */
  tags: string[];
  /** Tile the editor draws for the entity, when it has one. */
  tile: LdtkTileRect | null;
  /** How the tile fills the entity's box (`Cover`, `FitInside`, `Repeat`, ...). */
  tileRenderMode: string;
  /** Numeric id of the entity definition. */
  uid: number;
  /** Default width in pixels. */
  width: number;
}

/** One value of an enum definition. */
export interface LdtkEnumValue {
  /** The value name. */
  id: string;
  /** Display colour, `#rrggbb`. */
  color: string;
  /** Icon the editor shows for the value, when it has one. */
  tile: LdtkTileRect | null;
}

/** An enum definition; the project's own enums and those of external files are merged. */
export interface LdtkEnumDef {
  /** Path of the external enum file the enum comes from, else `null`. */
  externalRelPath: string | null;
  /** Enum identifier. */
  identifier: string;
  /** Numeric id of the enum. */
  uid: number;
  /** The enum's values, in definition order. */
  values: LdtkEnumValue[];
}

/** One instance listed in the table of contents. */
export interface LdtkTocInstance {
  /** Height in pixels. */
  height: number;
  /** Where the entity lives. */
  ref: LdtkEntityRef;
  /** Values of the definition's fields marked for the table of contents, by identifier. */
  values: Record<string, unknown>;
  /** Width in pixels. */
  width: number;
  /** Left edge in the world, in pixels. */
  worldX: number;
  /** Top edge in the world, in pixels. */
  worldY: number;
}

/** Table-of-contents entry: every instance of an entity that is exported to it. */
export interface LdtkTocEntry {
  /** Entity identifier. */
  identifier: string;
  /** The instances. */
  instances: LdtkTocInstance[];
}

/** A parsed LDtk project. */
export interface LdtkProject {
  /** Project background colour, `#rrggbb`. */
  bgColor: string;
  /** Entity definitions. */
  entityDefs: LdtkEntityDef[];
  /** Enum definitions, internal and external. */
  enums: LdtkEnumDef[];
  /** File format version, such as `1.5.3`. */
  jsonVersion: string;
  /** Layer definitions. */
  layerDefs: LdtkLayerDef[];
  /** Every world's levels, the same objects the worlds hold. */
  levels: LdtkLevel[];
  /** Tileset definitions. */
  tilesets: LdtkTileset[];
  /** Table of contents. */
  toc: LdtkTocEntry[];
  /** The worlds; a project without the Multi-Worlds option has exactly one. */
  worlds: LdtkWorld[];
}

/** Options of {@link parseLdtk}. */
export interface ParseLdtkOptions {
  /**
   * Level files of a project that saves its levels separately, as text or a
   * parsed object, keyed by the level's `externalRelPath`.
   */
  levels?: Record<string, object | string>;
}

type Json = Record<string, unknown>;

/** LDtk's gap between two levels in the linear layouts, in pixels. */
const LINEAR_LEVEL_SPACING = 48;

/** The grid LDtk gives a world by default, in pixels. */
const DEFAULT_WORLD_GRID = 256;

const LAYER_TYPES: readonly string[] = ['AutoLayer', 'Entities', 'IntGrid', 'Tiles'];
const WORLD_LAYOUTS: readonly string[] = ['Free', 'GridVania', 'LinearHorizontal', 'LinearVertical'];

// ── Reading helpers ───────────────────────────────────────────────────

function fail(path: string, problem: string): never {
  throw new Error(`ldtk: ${path} ${problem}`);
}

function at(path: string, key: string): string {
  return path === '' ? key : `${path}.${key}`;
}

function describe(value: unknown): string {
  if (value === null)
    return 'null';
  return Array.isArray(value) ? 'an array' : typeof value;
}

function asObj(value: unknown, path: string): Json {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return fail(path, `must be an object (got ${describe(value)})`);
  return value as Json;
}

function read(o: Json, key: string, path: string): unknown {
  const value = o[key];
  if (value === undefined)
    fail(at(path, key), 'is missing');
  return value;
}

function asNum(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    return fail(path, `must be a number (got ${describe(value)})`);
  return value;
}

function asStr(value: unknown, path: string): string {
  if (typeof value !== 'string')
    return fail(path, `must be a string (got ${describe(value)})`);
  return value;
}

function asList(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value))
    return fail(path, `must be an array (got ${describe(value)})`);
  return value;
}

function num(o: Json, key: string, path: string): number {
  return asNum(read(o, key, path), at(path, key));
}

function str(o: Json, key: string, path: string): string {
  return asStr(read(o, key, path), at(path, key));
}

function bool(o: Json, key: string, path: string): boolean {
  const value = read(o, key, path);
  if (typeof value !== 'boolean')
    fail(at(path, key), `must be a boolean (got ${describe(value)})`);
  return value as boolean;
}

function list(o: Json, key: string, path: string): unknown[] {
  return asList(read(o, key, path), at(path, key));
}

/** A string that may be absent or `null`. */
function optStr(o: Json, key: string, path: string): string | null {
  const value = o[key];
  return value === undefined || value === null ? null : asStr(value, at(path, key));
}

/** A boolean that may be absent; `fallback` stands in for it. */
function optBool(o: Json, key: string, path: string, fallback: boolean): boolean {
  return o[key] === undefined ? fallback : bool(o, key, path);
}

/** A number that may be absent or `null`. */
function optNum(o: Json, key: string, path: string): number | null {
  const value = o[key];
  return value === undefined || value === null ? null : asNum(value, at(path, key));
}

function mapList<T>(o: Json, key: string, path: string, readItem: (item: Json, itemPath: string) => T): T[] {
  const base = at(path, key);
  return list(o, key, path).map((item, i) => readItem(asObj(item, `${base}[${i}]`), `${base}[${i}]`));
}

function numberPair(o: Json, key: string, path: string): [number, number] {
  const base = at(path, key);
  const pair = list(o, key, path);
  if (pair.length !== 2)
    fail(base, `must hold 2 numbers (got ${pair.length})`);
  return [asNum(pair[0], `${base}[0]`), asNum(pair[1], `${base}[1]`)];
}

function readTileRect(value: unknown, path: string): LdtkTileRect {
  const o = asObj(value, path);
  return { h: num(o, 'h', path), tilesetUid: num(o, 'tilesetUid', path), w: num(o, 'w', path), x: num(o, 'x', path), y: num(o, 'y', path) };
}

function optTileRect(o: Json, key: string, path: string): LdtkTileRect | null {
  const value = o[key];
  return value === undefined || value === null ? null : readTileRect(value, at(path, key));
}

function parseJson(source: object | string, label: string): unknown {
  if (typeof source !== 'string')
    return source;
  try {
    return JSON.parse(source);
  }
  catch (error) {
    throw new Error(`ldtk: invalid JSON${label}: ${(error as Error).message}`, { cause: error });
  }
}

// ── Fields ────────────────────────────────────────────────────────────

function readFields(o: Json, key: string, path: string): LdtkFields {
  const fields: LdtkFields = {};
  mapList(o, key, path, (item, itemPath) => {
    const identifier = str(item, '__identifier', itemPath);
    const type = str(item, '__type', itemPath);
    // `__value` may legitimately be null (an empty field), but the key must exist.
    fields[identifier] = { type, value: read(item, '__value', itemPath) };
    return null;
  });
  return fields;
}

// ── Layers ────────────────────────────────────────────────────────────

function readTile(o: Json, path: string): LdtkTile {
  const [x, y] = numberPair(o, 'px', path);
  const [srcX, srcY] = numberPair(o, 'src', path);
  const flags = num(o, 'f', path);
  return {
    alpha: num(o, 'a', path),
    flipX: (flags & 1) !== 0,
    flipY: (flags & 2) !== 0,
    srcX,
    srcY,
    tileId: num(o, 't', path),
    x,
    y,
  };
}

function readEntity(o: Json, path: string): LdtkEntity {
  const [x, y] = numberPair(o, 'px', path);
  const [cx, cy] = numberPair(o, '__grid', path);
  const [pivotX, pivotY] = numberPair(o, '__pivot', path);
  return {
    color: str(o, '__smartColor', path),
    cx,
    cy,
    defUid: num(o, 'defUid', path),
    fields: readFields(o, 'fieldInstances', path),
    height: num(o, 'height', path),
    identifier: str(o, '__identifier', path),
    iid: str(o, 'iid', path),
    pivotX,
    pivotY,
    tags: list(o, '__tags', path).map((tag, i) => asStr(tag, `${at(path, '__tags')}[${i}]`)),
    tile: optTileRect(o, '__tile', path),
    width: num(o, 'width', path),
    x,
    y,
  };
}

function readIntGrid(o: Json, path: string, cells: number): Int32Array {
  const csvPath = at(path, 'intGridCsv');
  const csv = list(o, 'intGridCsv', path);
  if (csv.length !== cells)
    fail(csvPath, `must hold __cWid × __cHei = ${cells} values (got ${csv.length})`);
  const grid = new Int32Array(cells);
  for (let i = 0; i < cells; i++)
    grid[i] = asNum(csv[i], `${csvPath}[${i}]`);
  return grid;
}

function readLayer(o: Json, path: string): LdtkLayer {
  const typeName = str(o, '__type', path);
  if (!LAYER_TYPES.includes(typeName))
    fail(at(path, '__type'), `'${typeName}' is not a layer type (expected one of ${LAYER_TYPES.join(', ')})`);
  const type = typeName as LdtkLayerType;
  const cWidth = num(o, '__cWid', path);
  const cHeight = num(o, '__cHei', path);

  const tileKey = type === 'Tiles' ? 'gridTiles' : 'autoLayerTiles';
  const tilesPath = at(path, tileKey);
  const tiles = list(o, tileKey, path).map((tile, i) => readTile(asObj(tile, `${tilesPath}[${i}]`), `${tilesPath}[${i}]`));
  const entities = type === 'Entities' ? mapList(o, 'entityInstances', path, readEntity) : [];

  return {
    cHeight,
    cWidth,
    defUid: num(o, 'layerDefUid', path),
    entities,
    gridSize: num(o, '__gridSize', path),
    identifier: str(o, '__identifier', path),
    iid: str(o, 'iid', path),
    intGrid: type === 'IntGrid' ? readIntGrid(o, path, cWidth * cHeight) : null,
    offsetX: num(o, '__pxTotalOffsetX', path),
    offsetY: num(o, '__pxTotalOffsetY', path),
    opacity: num(o, '__opacity', path),
    tiles,
    tilesetUid: optNum(o, 'overrideTilesetUid', path) ?? optNum(o, '__tilesetDefUid', path),
    type,
    visible: bool(o, 'visible', path),
  };
}

/** LDtk stores layers top-most first; the model keeps them bottom-most first. */
function readLayers(o: Json, path: string): LdtkLayer[] {
  const base = at(path, 'layerInstances');
  const layers = list(o, 'layerInstances', path).map((layer, i) => readLayer(asObj(layer, `${base}[${i}]`), `${base}[${i}]`));
  return layers.reverse();
}

// ── Levels and worlds ─────────────────────────────────────────────────

function readBackground(o: Json, path: string): LdtkLevelBackground | null {
  const relPath = optStr(o, 'bgRelPath', path);
  const pos = o.__bgPos;
  if (relPath === null || pos === undefined || pos === null)
    return null;
  const posPath = at(path, '__bgPos');
  const p = asObj(pos, posPath);
  const [x, y] = numberPair(p, 'topLeftPx', posPath);
  const [scaleX, scaleY] = numberPair(p, 'scale', posPath);
  const cropPath = at(posPath, 'cropRect');
  const crop = list(p, 'cropRect', posPath);
  if (crop.length !== 4)
    fail(cropPath, `must hold 4 numbers (got ${crop.length})`);
  const [cropX, cropY, cropW, cropH] = crop.map((n, i) => asNum(n, `${cropPath}[${i}]`)) as [number, number, number, number];
  return { cropH, cropW, cropX, cropY, relPath, scaleX, scaleY, x, y };
}

/**
 * Reads one level. `layers` is left `null` when the level has no
 * `layerInstances`; the caller decides where they come from.
 */
function readLevel(o: Json, path: string): LdtkLevel {
  const layerInstances = o.layerInstances;
  return {
    bgColor: str(o, '__bgColor', path),
    bgImage: readBackground(o, path),
    externalRelPath: optStr(o, 'externalRelPath', path),
    fields: readFields(o, 'fieldInstances', path),
    identifier: str(o, 'identifier', path),
    iid: str(o, 'iid', path),
    layers: layerInstances === undefined || layerInstances === null ? null : readLayers(o, path),
    neighbours: mapList(o, '__neighbours', path, (n, p) => ({ dir: str(n, 'dir', p), levelIid: str(n, 'levelIid', p) })),
    pxHeight: num(o, 'pxHei', path),
    pxWidth: num(o, 'pxWid', path),
    uid: num(o, 'uid', path),
    worldDepth: num(o, 'worldDepth', path),
    worldX: num(o, 'worldX', path),
    worldY: num(o, 'worldY', path),
  };
}

function readLayout(value: unknown, path: string): LdtkWorldLayout {
  if (value === undefined || value === null || value === '')
    return 'Free';
  const name = asStr(value, path);
  if (!WORLD_LAYOUTS.includes(name))
    fail(path, `'${name}' is not a world layout (expected one of ${WORLD_LAYOUTS.join(', ')})`);
  return name as LdtkWorldLayout;
}

/** Places the levels of a linear world as LDtk's editor does; the file stores -1 for both coordinates. */
function placeLinearLevels(world: LdtkWorld): void {
  let offset = 0;
  for (const level of world.levels) {
    if (world.layout === 'LinearHorizontal') {
      level.worldX = offset;
      level.worldY = 0;
      offset += level.pxWidth + LINEAR_LEVEL_SPACING;
    }
    else {
      level.worldX = 0;
      level.worldY = offset;
      offset += level.pxHeight + LINEAR_LEVEL_SPACING;
    }
  }
}

function readWorlds(root: Json, readLevels: (o: Json, path: string) => LdtkLevel): LdtkWorld[] {
  const worlds = list(root, 'worlds', '');
  const make = (o: Json, path: string, levelsKey: string): LdtkLevel[] => mapList(o, levelsKey, path, readLevels);
  let result: LdtkWorld[];
  if (worlds.length === 0) {
    // Without the Multi-Worlds option the root holds the single world's levels and layout.
    const gridWidth = optNum(root, 'worldGridWidth', '');
    const gridHeight = optNum(root, 'worldGridHeight', '');
    result = [{
      gridHeight: gridHeight ?? DEFAULT_WORLD_GRID,
      gridWidth: gridWidth ?? DEFAULT_WORLD_GRID,
      identifier: 'World',
      iid: optStr(root, 'dummyWorldIid', '') ?? '',
      layout: readLayout(root.worldLayout, 'worldLayout'),
      levels: make(root, '', 'levels'),
    }];
  }
  else {
    result = worlds.map((raw, i) => {
      const path = `worlds[${i}]`;
      const w = asObj(raw, path);
      return {
        gridHeight: num(w, 'worldGridHeight', path),
        gridWidth: num(w, 'worldGridWidth', path),
        identifier: str(w, 'identifier', path),
        iid: str(w, 'iid', path),
        layout: readLayout(w.worldLayout, at(path, 'worldLayout')),
        levels: make(w, path, 'levels'),
      };
    });
  }
  for (const world of result) {
    if (world.layout === 'LinearHorizontal' || world.layout === 'LinearVertical')
      placeLinearLevels(world);
  }
  return result;
}

// ── Definitions ───────────────────────────────────────────────────────

function readTileset(o: Json, path: string): LdtkTileset {
  return {
    columns: num(o, '__cWid', path),
    customData: mapList(o, 'customData', path, (d, p) => ({ data: str(d, 'data', p), tileId: num(d, 'tileId', p) })),
    embedAtlas: optStr(o, 'embedAtlas', path),
    gridSize: num(o, 'tileGridSize', path),
    identifier: str(o, 'identifier', path),
    padding: num(o, 'padding', path),
    pxHeight: num(o, 'pxHei', path),
    pxWidth: num(o, 'pxWid', path),
    relPath: optStr(o, 'relPath', path),
    rows: num(o, '__cHei', path),
    spacing: num(o, 'spacing', path),
    uid: num(o, 'uid', path),
    enumTags: mapList(o, 'enumTags', path, (t, p) => ({
      enumValueId: str(t, 'enumValueId', p),
      tileIds: list(t, 'tileIds', p).map((id, i) => asNum(id, `${at(p, 'tileIds')}[${i}]`)),
    })),
  };
}

function readLayerType(o: Json, path: string): LdtkLayerType {
  const name = str(o, 'type', path);
  if (!LAYER_TYPES.includes(name))
    fail(at(path, 'type'), `'${name}' is not a layer type (expected one of ${LAYER_TYPES.join(', ')})`);
  return name as LdtkLayerType;
}

function readLayerDef(o: Json, path: string): LdtkLayerDef {
  return {
    gridSize: num(o, 'gridSize', path),
    identifier: str(o, 'identifier', path),
    offsetX: num(o, 'pxOffsetX', path),
    offsetY: num(o, 'pxOffsetY', path),
    opacity: num(o, 'displayOpacity', path),
    parallaxScaling: optBool(o, 'parallaxScaling', path, true),
    parallaxX: optNum(o, 'parallaxFactorX', path) ?? 0,
    parallaxY: optNum(o, 'parallaxFactorY', path) ?? 0,
    tilesetUid: optNum(o, 'tilesetDefUid', path) ?? optNum(o, 'autoTilesetDefUid', path),
    type: readLayerType(o, path),
    uid: num(o, 'uid', path),
    intGridValues: mapList(o, 'intGridValues', path, (v, p) => ({
      color: str(v, 'color', p),
      identifier: optStr(v, 'identifier', p),
      tile: optTileRect(v, 'tile', p),
      value: num(v, 'value', p),
    })),
  };
}

function readEntityDef(o: Json, path: string): LdtkEntityDef {
  return {
    color: str(o, 'color', path),
    height: num(o, 'height', path),
    identifier: str(o, 'identifier', path),
    pivotX: num(o, 'pivotX', path),
    pivotY: num(o, 'pivotY', path),
    renderMode: str(o, 'renderMode', path),
    tags: list(o, 'tags', path).map((tag, i) => asStr(tag, `${at(path, 'tags')}[${i}]`)),
    tile: optTileRect(o, 'tileRect', path),
    tileRenderMode: str(o, 'tileRenderMode', path),
    uid: num(o, 'uid', path),
    width: num(o, 'width', path),
  };
}

function readEnumDef(o: Json, path: string): LdtkEnumDef {
  return {
    externalRelPath: optStr(o, 'externalRelPath', path),
    identifier: str(o, 'identifier', path),
    uid: num(o, 'uid', path),
    values: mapList(o, 'values', path, (v, p) => ({
      id: str(v, 'id', p),
      color: `#${num(v, 'color', p).toString(16).padStart(6, '0')}`,
      tile: optTileRect(v, 'tileRect', p),
    })),
  };
}

function readEntityRef(o: Json, path: string): LdtkEntityRef {
  return {
    entityIid: str(o, 'entityIid', path),
    layerIid: str(o, 'layerIid', path),
    levelIid: str(o, 'levelIid', path),
    worldIid: str(o, 'worldIid', path),
  };
}

/** The table of contents is absent from files saved before LDtk 1.5, and so is `instancesData` from older entries. */
function readToc(root: Json): LdtkTocEntry[] {
  if (root.toc === undefined)
    return [];
  return mapList(root, 'toc', '', (entry, path) => ({
    identifier: str(entry, 'identifier', path),
    instances: (entry.instancesData === undefined
      ? []
      : mapList(entry, 'instancesData', path, (d, p) => ({
          height: num(d, 'heiPx', p),
          ref: readEntityRef(asObj(read(d, 'iids', p), at(p, 'iids')), at(p, 'iids')),
          values: d.fields === null || d.fields === undefined ? {} : asObj(d.fields, at(p, 'fields')),
          width: num(d, 'widPx', p),
          worldX: num(d, 'worldX', p),
          worldY: num(d, 'worldY', p),
        }))),
  }));
}

function checkVersion(root: Json): string {
  const version = str(root, 'jsonVersion', '');
  if (Number.parseInt(version, 10) !== 1)
    throw new Error(`ldtk: jsonVersion '${version}' is not supported (this module reads major version 1)`);
  return version;
}

// ── Public API ────────────────────────────────────────────────────────

/**
 * Parses an LDtk project (`.ldtk`) into plain data.
 *
 * `json` is the file's text or its already parsed object. A project saved with
 * "Save levels separately" has `layers: null` on every level until its file is
 * supplied, either here through `options.levels` (keyed by the level's
 * `externalRelPath`) or later through {@link parseLdtkLevel}.
 *
 * @throws When the JSON is invalid, `jsonVersion` is not major version 1, a
 * required field is missing or mistyped (the message names its path, such as
 * `levels[2].layerInstances[0].__cWid`), or a layer has an unknown type.
 */
export function parseLdtk(json: object | string, options: ParseLdtkOptions = {}): LdtkProject {
  const root = asObj(parseJson(json, ''), 'project');
  const jsonVersion = checkVersion(root);
  const files = options.levels ?? {};

  const readProjectLevel = (o: Json, path: string): LdtkLevel => {
    const level = readLevel(o, path);
    const rel = level.externalRelPath;
    if (level.layers === null && rel !== null && files[rel] !== undefined) {
      const filePath = `levels['${rel}']`;
      const file = asObj(parseJson(files[rel], ` in ${filePath}`), filePath);
      if (str(file, 'iid', filePath) !== level.iid)
        fail(at(filePath, 'iid'), `is not the iid of level '${level.identifier}' (${level.iid})`);
      level.layers = readLayers(file, filePath);
    }
    return level;
  };

  const worlds = readWorlds(root, readProjectLevel);
  const defs = asObj(read(root, 'defs', ''), 'defs');
  const externalEnums = 'externalEnums' in defs ? mapList(defs, 'externalEnums', 'defs', readEnumDef) : [];

  return {
    bgColor: str(root, 'bgColor', ''),
    entityDefs: mapList(defs, 'entities', 'defs', readEntityDef),
    enums: [...mapList(defs, 'enums', 'defs', readEnumDef), ...externalEnums],
    jsonVersion,
    layerDefs: mapList(defs, 'layers', 'defs', readLayerDef),
    levels: worlds.flatMap(world => world.levels),
    tilesets: mapList(defs, 'tilesets', 'defs', readTileset),
    toc: readToc(root),
    worlds,
  };
}

/**
 * Fills in the layers of a level saved in its own file, in place, and returns
 * that level. The level is the one of `project` whose `iid` matches the file's.
 *
 * @param project A project parsed by {@link parseLdtk}.
 * @param json The level file's text or its already parsed object.
 * @throws When the file is not valid, has no `layerInstances`, or matches no
 * level of the project.
 */
export function parseLdtkLevel(project: LdtkProject, json: object | string): LdtkLevel {
  const file = asObj(parseJson(json, ' in level file'), 'level');
  const iid = str(file, 'iid', 'level');
  const level = project.levels.find(candidate => candidate.iid === iid);
  if (level === undefined)
    throw new Error(`ldtk: level file iid '${iid}' matches no level of the project`);
  level.layers = readLayers(file, 'level');
  return level;
}

/** Finds a level of the project by identifier or by iid; `undefined` when there is none. */
export function findLdtkLevel(project: LdtkProject, identifierOrIid: string): LdtkLevel | undefined {
  return project.levels.find(level => level.identifier === identifierOrIid || level.iid === identifierOrIid);
}

/**
 * Finds a layer of a level by identifier; `undefined` when there is none.
 *
 * @throws When the level's layers are not loaded (see {@link LdtkLevel.layers}).
 */
export function findLdtkLayer(level: LdtkLevel, identifier: string): LdtkLayer | undefined {
  if (level.layers === null)
    throw new Error(`ldtk: level '${level.identifier}' has no layers loaded (pass its file in options.levels or call parseLdtkLevel)`);
  return level.layers.find(layer => layer.identifier === identifier);
}

/**
 * Finds an entity of the loaded levels by iid or by the {@link LdtkEntityRef}
 * an `EntityRef` field holds, with the layer and level that contain it.
 * Levels whose layers are not loaded are not searched.
 */
export function findLdtkEntity(
  project: LdtkProject,
  iidOrRef: LdtkEntityRef | string,
): { entity: LdtkEntity; layer: LdtkLayer; level: LdtkLevel } | undefined {
  const iid = typeof iidOrRef === 'string' ? iidOrRef : iidOrRef.entityIid;
  const levels = typeof iidOrRef === 'string' ? project.levels : project.levels.filter(level => level.iid === iidOrRef.levelIid);
  for (const level of levels) {
    for (const layer of level.layers ?? []) {
      const entity = layer.entities.find(candidate => candidate.iid === iid);
      if (entity !== undefined)
        return { entity, layer, level };
    }
  }
  return undefined;
}

/**
 * The IntGrid value at a grid cell, `0` (empty) for a cell outside the layer.
 * Coordinates are rounded down, so a pixel position divided by the grid size
 * can be passed as it is.
 *
 * @throws When the layer is not an IntGrid layer.
 */
export function ldtkIntGridAt(layer: LdtkLayer, cx: number, cy: number): number {
  if (layer.intGrid === null)
    throw new Error(`ldtk: layer '${layer.identifier}' is not an IntGrid layer`);
  const column = Math.floor(cx);
  const row = Math.floor(cy);
  if (!(column >= 0 && row >= 0 && column < layer.cWidth && row < layer.cHeight))
    return 0;
  return layer.intGrid[row * layer.cWidth + column]!;
}
