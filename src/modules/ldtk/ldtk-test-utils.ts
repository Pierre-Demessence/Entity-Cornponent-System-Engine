import type { LdtkEntity, LdtkLayer, LdtkLayerDef, LdtkLevel, LdtkProject, LdtkTile, LdtkTileRect, LdtkTileset } from './ldtk';

/** Shorthand for a partial override of a model object. */
type Over<T> = Partial<T>;

export function makeTileset(over: Over<LdtkTileset> = {}): LdtkTileset {
  return {
    columns: 4,
    customData: [],
    embedAtlas: null,
    enumTags: [],
    gridSize: 16,
    identifier: 'Dungeon',
    padding: 0,
    pxHeight: 64,
    pxWidth: 64,
    relPath: 'tiles/dungeon.png',
    rows: 4,
    spacing: 0,
    uid: 1,
    ...over,
  };
}

export function makeTile(over: Over<LdtkTile> = {}): LdtkTile {
  return { alpha: 1, flipX: false, flipY: false, srcX: 0, srcY: 0, tileId: 0, x: 0, y: 0, ...over };
}

export function makeEntity(over: Over<LdtkEntity> = {}): LdtkEntity {
  return {
    color: '#ffffff',
    cx: 0,
    cy: 0,
    defUid: 1,
    fields: {},
    height: 16,
    identifier: 'Chest',
    iid: 'entity-1',
    pivotX: 0.5,
    pivotY: 1,
    tags: [],
    tile: null,
    width: 16,
    x: 0,
    y: 0,
    ...over,
  };
}

export function makeLayer(over: Over<LdtkLayer> = {}): LdtkLayer {
  return {
    cHeight: 4,
    cWidth: 4,
    defUid: 1,
    entities: [],
    gridSize: 16,
    identifier: 'Floor',
    iid: 'layer-1',
    intGrid: null,
    offsetX: 0,
    offsetY: 0,
    opacity: 1,
    tiles: [],
    tilesetUid: 1,
    type: 'Tiles',
    visible: true,
    ...over,
  };
}

export function makeLevel(layers: LdtkLayer[] | null, over: Over<LdtkLevel> = {}): LdtkLevel {
  return {
    bgColor: '#000000',
    bgImage: null,
    externalRelPath: null,
    fields: {},
    identifier: 'Level_0',
    iid: 'level-0',
    layers,
    neighbours: [],
    pxHeight: 64,
    pxWidth: 64,
    uid: 0,
    worldDepth: 0,
    worldX: 0,
    worldY: 0,
    ...over,
  };
}

export function makeLayerDef(over: Over<LdtkLayerDef> = {}): LdtkLayerDef {
  return {
    gridSize: 16,
    identifier: 'Floor',
    intGridValues: [],
    offsetX: 0,
    offsetY: 0,
    opacity: 1,
    parallaxScaling: true,
    parallaxX: 0,
    parallaxY: 0,
    tilesetUid: 1,
    type: 'Tiles',
    uid: 1,
    ...over,
  };
}

export function makeRect(over: Over<LdtkTileRect> = {}): LdtkTileRect {
  return { h: 16, tilesetUid: 1, w: 16, x: 0, y: 0, ...over };
}

/** A project with one world holding `levels`; defaults to one tileset and one Tiles layer definition that uses it. */
export function makeProject(levels: LdtkLevel[] = [], over: Over<LdtkProject> = {}): LdtkProject {
  return {
    bgColor: '#000000',
    entityDefs: [],
    enums: [],
    jsonVersion: '1.5.3',
    layerDefs: [makeLayerDef()],
    levels,
    tilesets: [makeTileset()],
    toc: [],
    worlds: [{ gridHeight: 256, gridWidth: 256, identifier: 'World', iid: 'world-1', layout: 'Free', levels }],
    ...over,
  };
}
