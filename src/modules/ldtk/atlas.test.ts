import { describe, expect, it } from 'vitest';

import { TextureAtlasRegistry } from '#modules/texture-atlas/index';

import { buildLdtkAtlas, ldtkTileSprite } from './atlas';
import { parseLdtk } from './ldtk';
import {
  makeEntity,
  makeLayer,
  makeLayerDef,
  makeLevel,
  makeProject,
  makeRect,
  makeTile,
  makeTileset,
} from './ldtk-test-utils';
import platformerExcerpt from './platformer-excerpt.ldtk?raw';

function image(): CanvasImageSource {
  return document.createElement('canvas');
}

const IMAGES = { 'tiles/dungeon.png': image() };

describe('buildLdtkAtlas frames', () => {
  it('registers one atlas per tileset, named by its identifier, sharing the image', () => {
    const sheet = image();
    const project = makeProject([], {
      layerDefs: [makeLayerDef({ tilesetUid: 1 }), makeLayerDef({ tilesetUid: 2, uid: 2 })],
      tilesets: [
        makeTileset(),
        makeTileset({ identifier: 'Props', relPath: 'tiles/props.png', uid: 2 }),
      ],
    });
    const registry = buildLdtkAtlas({ images: { 'tiles/dungeon.png': sheet, 'tiles/props.png': image() }, project });
    expect(registry).toBeInstanceOf(TextureAtlasRegistry);
    expect(registry.has('Dungeon')).toBe(true);
    expect(registry.has('Props')).toBe(true);
    expect(registry.getFrame('Dungeon', '0')?.image).toBe(sheet);
    expect(registry.getFrame('Props', '0')?.image).not.toBe(sheet);
  });

  it('cuts one frame per tile id from the file\'s width and height', () => {
    const project = makeProject([], { tilesets: [makeTileset({ columns: 3, gridSize: 16, pxHeight: 32, pxWidth: 48, rows: 2 })] });
    const registry = buildLdtkAtlas({ images: IMAGES, project });
    expect(registry.getFrame('Dungeon', '0')).toMatchObject({ sh: 16, sw: 16, sx: 0, sy: 0 });
    expect(registry.getFrame('Dungeon', '2')).toMatchObject({ sx: 32, sy: 0 });
    expect(registry.getFrame('Dungeon', '3')).toMatchObject({ sx: 0, sy: 16 });
    expect(registry.getFrame('Dungeon', '5')).toMatchObject({ sx: 32, sy: 16 });
    expect(registry.getFrame('Dungeon', '6')).toBeUndefined();
  });

  it('gives every tile of a sheet with spacing and padding a frame equal to its src', () => {
    // 8 px padding, 2 px spacing, 16 px tiles: tile (col, row) starts at 8 + 18 * index.
    const tileset = makeTileset({ columns: 3, padding: 8, pxHeight: 70, pxWidth: 70, rows: 3, spacing: 2 });
    const tiles = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(tileId => makeTile({
      srcX: 8 + (tileId % 3) * 18,
      srcY: 8 + Math.floor(tileId / 3) * 18,
      tileId,
    }));
    const level = makeLevel([makeLayer({ tiles })]);
    const registry = buildLdtkAtlas({ images: IMAGES, project: makeProject([level], { tilesets: [tileset] }) });
    for (const tile of tiles)
      expect(registry.getFrame('Dungeon', String(tile.tileId))).toMatchObject({ sh: 16, sw: 16, sx: tile.srcX, sy: tile.srcY });
  });
});

describe('buildLdtkAtlas rectangles', () => {
  const entityRect = makeRect({ h: 24, w: 16, x: 16, y: 32 });
  const enumRect = makeRect({ h: 16, w: 16, x: 48, y: 0 });
  const intGridRect = makeRect({ x: 0, y: 48 });
  const fieldRect = makeRect({ h: 32, w: 32, x: 32, y: 32 });
  const levelFieldRect = makeRect({ h: 8, w: 8, x: 8, y: 8 });
  const arrayRect = makeRect({ h: 16, w: 16, x: 16, y: 16 });
  const entityTile = makeRect({ h: 16, w: 16, x: 0, y: 16 });

  function project() {
    const entity = makeEntity({
      tile: entityTile,
      fields: {
        icon: { type: 'Tile', value: fieldRect },
        icons: { type: 'Array<Tile>', value: [arrayRect, null] },
        none: { type: 'Tile', value: null },
        noneArray: { type: 'Array<Tile>', value: null },
        text: { type: 'String', value: 'hi' },
      },
    });
    const level = makeLevel([makeLayer({ entities: [entity], type: 'Entities' })], {
      fields: { banner: { type: 'Tile', value: levelFieldRect } },
    });
    return makeProject([level], {
      layerDefs: [makeLayerDef({ identifier: 'Walls', intGridValues: [{ color: '#fff', identifier: null, tile: intGridRect, value: 1 }], tilesetUid: 1, type: 'IntGrid' })],
      entityDefs: [{
        color: '#fff',
        height: 16,
        identifier: 'Chest',
        pivotX: 0.5,
        pivotY: 1,
        renderMode: 'Tile',
        tags: [],
        tile: entityRect,
        tileRenderMode: 'FitInside',
        uid: 1,
        width: 16,
      }],
      enums: [{ externalRelPath: null, identifier: 'Item', uid: 1, values: [
        { id: 'Key', color: '#ffffff', tile: enumRect },
        { id: 'Gold', color: '#ffffff', tile: null },
      ] }],
    });
  }

  it.each([
    ['an entity definition tile', entityRect],
    ['an enum value icon', enumRect],
    ['an IntGrid value tile', intGridRect],
    ['a Tile field of an entity', fieldRect],
    ['an element of an Array<Tile> field', arrayRect],
    ['a Tile field of a level', levelFieldRect],
    ['the tile of a loaded entity', entityTile],
  ])('registers a frame for %s, which ldtkTileSprite returns', (_label, rect) => {
    const p = project();
    const registry = buildLdtkAtlas({ images: IMAGES, project: p });
    const { atlas, frame } = ldtkTileSprite(p, rect);
    expect(atlas).toBe('Dungeon');
    expect(registry.getFrame(atlas, frame)).toMatchObject({ sh: rect.h, sw: rect.w, sx: rect.x, sy: rect.y });
  });

  it('names a frame by its rectangle, so two rectangles never share one', () => {
    const p = project();
    expect(ldtkTileSprite(p, makeRect({ h: 4, w: 3, x: 1, y: 2 })).frame).not.toBe(ldtkTileSprite(p, makeRect({ h: 5, w: 3, x: 1, y: 2 })).frame);
  });

  it('skips the rectangles of a level whose layers are not loaded', () => {
    const p = project();
    p.levels[0]!.layers = null;
    const registry = buildLdtkAtlas({ images: IMAGES, project: p });
    const { atlas, frame } = ldtkTileSprite(p, fieldRect);
    expect(registry.has(atlas, frame)).toBe(false);
    const entity = ldtkTileSprite(p, entityRect);
    expect(registry.has(entity.atlas, entity.frame)).toBe(true);
  });

  it('adds the rectangles of a level loaded later when built again into the same registry', () => {
    const p = project();
    const layers = p.levels[0]!.layers;
    p.levels[0]!.layers = null;
    const registry = buildLdtkAtlas({ images: IMAGES, project: p });
    p.levels[0]!.layers = layers;
    expect(buildLdtkAtlas({ images: IMAGES, project: p, registry })).toBe(registry);
    const { atlas, frame } = ldtkTileSprite(p, fieldRect);
    expect(registry.has(atlas, frame)).toBe(true);
    expect(registry.has('Dungeon', '0')).toBe(true);
  });

  it('throws from ldtkTileSprite for a tileset the project does not define', () => {
    expect(() => ldtkTileSprite(project(), makeRect({ tilesetUid: 99 }))).toThrow(/tileset with uid 99/);
  });

  it('ignores a rectangle of a tileset without an image', () => {
    const p = project();
    p.tilesets.push(makeTileset({ embedAtlas: 'LdtkIcons', identifier: 'Internal_Icons', relPath: null, uid: 9 }));
    p.enums[0]!.values[1]!.tile = makeRect({ tilesetUid: 9 });
    const registry = buildLdtkAtlas({ images: IMAGES, project: p });
    expect(registry.has('Internal_Icons')).toBe(false);
  });
});

describe('buildLdtkAtlas missing images', () => {
  it('throws naming the tileset and the path when a layer definition uses a tileset with no image', () => {
    const project = makeProject();
    expect(() => buildLdtkAtlas({ images: {}, project })).toThrow(/'Dungeon'.*'tiles\/dungeon\.png'/);
  });

  it('throws for the tileset of a loaded layer that places tiles, an override of its definition', () => {
    const project = makeProject([makeLevel([makeLayer({ tiles: [makeTile()], tilesetUid: 2 })])], {
      layerDefs: [makeLayerDef({ tilesetUid: 1 })],
      tilesets: [makeTileset(), makeTileset({ identifier: 'Override', relPath: 'tiles/override.png', uid: 2 })],
    });
    expect(() => buildLdtkAtlas({ images: IMAGES, project })).toThrow(/'Override'.*'tiles\/override\.png'/);
  });

  it('skips a tileset no layer uses', () => {
    const project = makeProject([], {
      tilesets: [makeTileset(), makeTileset({ identifier: 'Unused', relPath: 'tiles/unused.png', uid: 2 })],
    });
    const registry = buildLdtkAtlas({ images: IMAGES, project });
    expect(registry.has('Dungeon')).toBe(true);
    expect(registry.has('Unused')).toBe(false);
  });

  it('skips a tileset with no image path, such as LDtk\'s built-in icons', () => {
    const project = makeProject([], {
      layerDefs: [],
      tilesets: [makeTileset({ embedAtlas: 'LdtkIcons', identifier: 'Internal_Icons', relPath: null })],
    });
    expect(buildLdtkAtlas({ images: {}, project }).has('Internal_Icons')).toBe(false);
  });

  it('skips a tileset with no image path even when a layer definition uses it', () => {
    const project = makeProject([], { tilesets: [makeTileset({ relPath: null })] });
    expect(buildLdtkAtlas({ images: {}, project }).has('Dungeon')).toBe(false);
  });

  it('names the tileset when its image cannot be sliced', () => {
    const project = makeProject([], { tilesets: [makeTileset({ columns: 1, gridSize: 16, pxHeight: 8, pxWidth: 8, rows: 1 })] });
    expect(() => buildLdtkAtlas({ images: IMAGES, project })).toThrow(/tileset 'Dungeon' cannot be sliced/);
  });

  it('does not take an inherited property of images for an image', () => {
    const project = makeProject([], { tilesets: [makeTileset({ relPath: 'constructor' })] });
    expect(() => buildLdtkAtlas({ images: {}, project })).toThrow(/'constructor'/);
  });
});

describe('buildLdtkAtlas on LDtk\'s platformer sample', () => {
  const sheetPath = 'atlas/SunnyLand_by_Ansimuz-extended.png';

  it('gives each tile of the loaded levels a frame equal to its src, and each IntGrid value tile a frame', () => {
    const project = parseLdtk(platformerExcerpt);
    const registry = buildLdtkAtlas({ images: { [sheetPath]: image() }, project });

    let tiles = 0;
    for (const level of project.levels) {
      for (const layer of level.layers ?? []) {
        for (const tile of layer.tiles) {
          expect(registry.getFrame('SunnyLand_by_Ansimuz', String(tile.tileId))).toMatchObject({ sx: tile.srcX, sy: tile.srcY });
          tiles++;
        }
      }
    }
    expect(tiles).toBeGreaterThan(0);

    const values = project.layerDefs.flatMap(def => def.intGridValues).filter(value => value.tile !== null);
    expect(values.length).toBeGreaterThan(0);
    for (const { tile } of values) {
      const { atlas, frame } = ldtkTileSprite(project, tile!);
      expect(registry.getFrame(atlas, frame)).toMatchObject({ sx: tile!.x, sy: tile!.y });
    }
  });

  it('gives no atlas to LDtk\'s built-in icons, which the entity tiles use', () => {
    const project = parseLdtk(platformerExcerpt);
    const registry = buildLdtkAtlas({ images: { [sheetPath]: image() }, project });
    expect(registry.has('Internal_Icons')).toBe(false);
    expect(project.entityDefs.some(def => def.tile !== null)).toBe(true);
  });

  it('throws naming the tileset and path without the image', () => {
    expect(() => buildLdtkAtlas({ images: {}, project: parseLdtk(platformerExcerpt) })).toThrow(/SunnyLand_by_Ansimuz.*SunnyLand_by_Ansimuz-extended\.png/);
  });
});
