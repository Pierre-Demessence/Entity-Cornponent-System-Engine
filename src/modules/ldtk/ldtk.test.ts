import { describe, expect, it } from 'vitest';

import { ldtkArrayField, ldtkField } from './fields';
import {
  findLdtkEntity,
  findLdtkLayer,
  findLdtkLevel,
  ldtkIntGridAt,
  parseLdtk,
  parseLdtkLevel,
} from './ldtk';
// An excerpt (two of the four levels, auto-layer tiles and rule definitions cut)
// of `Typical_2D_platformer_example.ldtk` from LDtk's own repository,
// https://github.com/deepnight/ldtk (MIT licence, Copyright (c) 2020 Sébastien
// Benard - Deepnight Games). The sample's tileset images are not included.
import platformerExcerpt from './platformer-excerpt.ldtk?raw';

type Raw = Record<string, unknown>;

// ── Hand-written fixture builders ─────────────────────────────────────

function rawTile(px: number[], src: number[], over: Raw = {}): Raw {
  return { a: 1, d: [0], f: 0, px, src, t: 0, ...over };
}

function rawEntity(over: Raw = {}): Raw {
  return {
    __grid: [2, 3],
    __identifier: 'Chest',
    __pivot: [0.5, 1],
    __smartColor: '#0099DB',
    __tags: ['loot'],
    __tile: { h: 16, tilesetUid: 7, w: 16, x: 32, y: 48 },
    defUid: 5,
    fieldInstances: [],
    height: 16,
    iid: 'ent-1',
    px: [40, 56],
    width: 16,
    ...over,
  };
}

function rawLayer(type: string, over: Raw = {}): Raw {
  return {
    __cHei: 2,
    __cWid: 3,
    __gridSize: 16,
    __identifier: type,
    __opacity: 1,
    __pxTotalOffsetX: 0,
    __pxTotalOffsetY: 0,
    __tilesetDefUid: null,
    __tilesetRelPath: null,
    __type: type,
    autoLayerTiles: [],
    entityInstances: [],
    gridTiles: [],
    iid: `layer-${type}`,
    intGridCsv: [],
    layerDefUid: 1,
    overrideTilesetUid: null,
    visible: true,
    ...over,
  };
}

function rawLevel(identifier: string, over: Raw = {}): Raw {
  return {
    __bgColor: '#50506A',
    __bgPos: null,
    __neighbours: [],
    bgRelPath: null,
    externalRelPath: null,
    fieldInstances: [],
    identifier,
    iid: `iid-${identifier}`,
    layerInstances: [],
    pxHei: 200,
    pxWid: 320,
    uid: 0,
    worldDepth: 0,
    worldX: 0,
    worldY: 0,
    ...over,
  };
}

function rawDefs(over: Raw = {}): Raw {
  return { entities: [], enums: [], externalEnums: [], layers: [], levelFields: [], tilesets: [], ...over };
}

function rawProject(over: Raw = {}): Raw {
  return {
    bgColor: '#806262',
    defs: rawDefs(),
    dummyWorldIid: 'dummy-world',
    jsonVersion: '1.5.3',
    levels: [],
    toc: [],
    worldGridHeight: 256,
    worldGridWidth: 256,
    worldLayout: 'Free',
    worlds: [],
    ...over,
  };
}

// ── Platformer excerpt ────────────────────────────────────────────────

describe('parseLdtk on LDtk\'s platformer sample', () => {
  const project = parseLdtk(platformerExcerpt);
  const level = findLdtkLevel(project, 'Your_typical_2D_platformer')!;

  it('reads the project and its single world', () => {
    expect(project.jsonVersion).toBe('1.5.3');
    expect(project.bgColor).toBe('#806262');
    expect(project.worlds).toHaveLength(1);
    expect(project.worlds[0]).toMatchObject({ gridHeight: 256, gridWidth: 256, identifier: 'World', layout: 'Free' });
    expect(project.levels.map(l => l.identifier)).toEqual(['Your_typical_2D_platformer', 'Bottom']);
    expect(project.worlds[0]!.levels[0]).toBe(project.levels[0]);
  });

  it('reads a level and its neighbours', () => {
    expect(level).toMatchObject({ bgColor: '#50506A', bgImage: null, externalRelPath: null, pxHeight: 336, pxWidth: 848, worldX: 0, worldY: 0 });
    expect(level.neighbours).toEqual([{ dir: 's', levelIid: findLdtkLevel(project, 'Bottom')!.iid }]);
  });

  it('keeps layers bottom-most first', () => {
    expect(level.layers!.map(l => l.identifier)).toEqual(['Bg_textures', 'Collisions', 'Wall_shadows', 'Entities']);
    expect(level.layers!.map(l => l.type)).toEqual(['AutoLayer', 'IntGrid', 'AutoLayer', 'Entities']);
  });

  it('reads the IntGrid layer, which also carries auto-tiles', () => {
    const walls = findLdtkLayer(level, 'Collisions')!;
    expect(walls).toMatchObject({ cHeight: 21, cWidth: 53, gridSize: 16, opacity: 1, tilesetUid: 2 });
    expect(walls.intGrid).toBeInstanceOf(Int32Array);
    expect(walls.intGrid).toHaveLength(53 * 21);
    // The first row has walls from column 9 on, and the cell above the map is empty.
    expect(ldtkIntGridAt(walls, 8, 0)).toBe(0);
    expect(ldtkIntGridAt(walls, 9, 0)).toBe(1);
    expect(ldtkIntGridAt(walls, 9, -1)).toBe(0);
    expect(walls.tiles).toHaveLength(4);
    expect(walls.tiles[0]).toEqual({ alpha: 1, flipX: false, flipY: false, srcX: 32, srcY: 32, tileId: 48, x: 176, y: 0 });
  });

  it('reads the entities and their fields', () => {
    const entities = findLdtkLayer(level, 'Entities')!.entities;
    expect(entities.map(e => e.identifier)).toEqual(['Player', 'Chest', 'Mob', 'Mob', 'Door', 'Door', 'Mob']);
    const [player, chest, mob, , door] = entities;
    expect(player).toMatchObject({ color: '#63C74D', cx: 11, cy: 12, height: 24, pivotX: 0.5, pivotY: 1, width: 24, x: 184, y: 208 });
    expect(player!.tile).toEqual({ h: 16, tilesetUid: 104, w: 16, x: 0, y: 240 });
    expect(ldtkArrayField(player!.fields, 'items', 'Enum')).toEqual(['Knife', 'Boots']);
    expect(ldtkArrayField(chest!.fields, 'content', 'Enum')).toEqual(['Healing_Plant', 'Water', 'Meat']);
    expect(ldtkArrayField(mob!.fields, 'patrol', 'Point')).toEqual([{ cx: 32, cy: 9 }]);
    expect(ldtkArrayField(mob!.fields, 'loot', 'Enum')).toEqual(['Meat']);
    expect(ldtkField(door!.fields, 'locked', 'Bool')).toBe(false);
  });

  it('reads the definitions', () => {
    expect(project.tilesets.map(t => t.identifier)).toEqual(['SunnyLand_by_Ansimuz', 'Internal_Icons']);
    expect(project.tilesets[0]).toMatchObject({
      columns: 23,
      embedAtlas: null,
      gridSize: 16,
      padding: 0,
      pxHeight: 336,
      pxWidth: 368,
      relPath: 'atlas/SunnyLand_by_Ansimuz-extended.png',
      rows: 21,
      spacing: 0,
      uid: 2,
    });
    expect(project.tilesets[1]).toMatchObject({ embedAtlas: 'LdtkIcons', relPath: null });
    const collisions = project.layerDefs.find(d => d.identifier === 'Collisions')!;
    expect(collisions).toMatchObject({ gridSize: 16, parallaxScaling: true, parallaxX: 0, parallaxY: 0, tilesetUid: 2, type: 'IntGrid' });
    expect(collisions.intGridValues.map(v => [v.value, v.identifier])).toEqual([[1, 'dirt'], [3, 'stone'], [2, 'ladder']]);
    expect(collisions.intGridValues[0]!.tile).toEqual({ h: 16, tilesetUid: 2, w: 16, x: 160, y: 192 });
    expect(project.entityDefs.find(d => d.identifier === 'Chest')).toMatchObject({ pivotX: 0.5, pivotY: 1, uid: 52, width: 24 });
    expect(project.enums[0]!.identifier).toBe('Item');
    expect(project.enums[0]!.values.map(v => v.id)).toContain('Healing_Plant');
  });
});

// ── Layers ────────────────────────────────────────────────────────────

describe('parseLdtk layers', () => {
  function parseLayers(layerInstances: Raw[]): NonNullable<ReturnType<typeof parseLdtk>['levels'][number]['layers']> {
    return parseLdtk(rawProject({ levels: [rawLevel('A', { layerInstances })] })).levels[0]!.layers!;
  }

  it('reads one layer of each type, bottom-most first', () => {
    const layers = parseLayers([
      rawLayer('Entities', { entityInstances: [rawEntity()] }),
      rawLayer('IntGrid', { intGridCsv: [0, 1, 2, 0, 0, 3] }),
      rawLayer('Tiles', { __tilesetDefUid: 7, gridTiles: [rawTile([16, 0], [0, 0])] }),
      rawLayer('AutoLayer', { autoLayerTiles: [rawTile([0, 16], [16, 0], { t: 1 })] }),
    ]);
    expect(layers.map(l => l.type)).toEqual(['AutoLayer', 'Tiles', 'IntGrid', 'Entities']);

    const [auto, tiles, intGrid, entities] = layers;
    expect(auto!.tiles).toHaveLength(1);
    expect(auto!.intGrid).toBeNull();
    expect(tiles!.tiles).toHaveLength(1);
    expect(tiles!.tilesetUid).toBe(7);
    expect([...intGrid!.intGrid!]).toEqual([0, 1, 2, 0, 0, 3]);
    expect(intGrid!.tiles).toEqual([]);
    expect(entities!.entities).toHaveLength(1);
    expect(entities!.tiles).toEqual([]);
  });

  it('reads a Tiles layer from gridTiles and any other layer from autoLayerTiles', () => {
    const layers = parseLayers([
      rawLayer('Tiles', { autoLayerTiles: [rawTile([0, 0], [0, 0], { t: 9 })], gridTiles: [rawTile([0, 0], [0, 0], { t: 4 })] }),
      rawLayer('AutoLayer', { autoLayerTiles: [rawTile([0, 0], [0, 0], { t: 9 })], gridTiles: [rawTile([0, 0], [0, 0], { t: 4 })] }),
    ]);
    expect(layers[0]!.tiles.map(t => t.tileId)).toEqual([9]);
    expect(layers[1]!.tiles.map(t => t.tileId)).toEqual([4]);
  });

  it('reads the total layer offset, opacity, visibility and tileset override', () => {
    const [layer] = parseLayers([
      rawLayer('Tiles', {
        __opacity: 0.4,
        __pxTotalOffsetX: -8,
        __pxTotalOffsetY: 12,
        __tilesetDefUid: 2,
        overrideTilesetUid: 9,
        pxOffsetX: -3,
        pxOffsetY: 4,
        visible: false,
      }),
    ]);
    expect(layer).toMatchObject({ offsetX: -8, offsetY: 12, opacity: 0.4, tilesetUid: 9, visible: false });
  });

  it('decodes flips and alpha', () => {
    const [layer] = parseLayers([
      rawLayer('Tiles', {
        gridTiles: [
          rawTile([0, 0], [0, 0], { f: 0 }),
          rawTile([16, 0], [16, 0], { f: 1 }),
          rawTile([32, 0], [32, 0], { f: 2 }),
          rawTile([0, 16], [0, 16], { a: 0.5, f: 3, t: 6 }),
        ],
      }),
    ]);
    expect(layer!.tiles.map(t => [t.flipX, t.flipY])).toEqual([[false, false], [true, false], [false, true], [true, true]]);
    expect(layer!.tiles[3]).toEqual({ alpha: 0.5, flipX: true, flipY: true, srcX: 0, srcY: 16, tileId: 6, x: 0, y: 16 });
  });

  it('keeps an IntGrid layer\'s values and its auto-tiles together', () => {
    const [layer] = parseLayers([
      rawLayer('IntGrid', { autoLayerTiles: [rawTile([0, 0], [0, 0], { t: 2 })], intGridCsv: [1, 1, 0, 0, 0, 1] }),
    ]);
    expect(layer!.tiles.map(t => t.tileId)).toEqual([2]);
    expect(ldtkIntGridAt(layer!, 1, 0)).toBe(1);
    expect(ldtkIntGridAt(layer!, 2, 1)).toBe(1);
    expect(ldtkIntGridAt(layer!, 0, 1)).toBe(0);
  });

  it('reads an entity completely', () => {
    const fieldInstances = [{ __identifier: 'loot', __type: 'LocalEnum.Item', __value: 'Gem', defUid: 8 }];
    const [layer] = parseLayers([
      rawLayer('Entities', { entityInstances: [rawEntity({ fieldInstances }), rawEntity({ __tile: null, iid: 'ent-2' })] }),
    ]);
    expect(layer!.entities[0]).toEqual({
      color: '#0099DB',
      cx: 2,
      cy: 3,
      defUid: 5,
      fields: { loot: { type: 'LocalEnum.Item', value: 'Gem' } },
      height: 16,
      identifier: 'Chest',
      iid: 'ent-1',
      pivotX: 0.5,
      pivotY: 1,
      tags: ['loot'],
      tile: { h: 16, tilesetUid: 7, w: 16, x: 32, y: 48 },
      width: 16,
      x: 40,
      y: 56,
    });
    expect(layer!.entities[1]!.tile).toBeNull();
  });
});

// ── Levels, worlds and layouts ────────────────────────────────────────

describe('parseLdtk worlds', () => {
  it('builds the single world from the root fields', () => {
    const project = parseLdtk(rawProject({
      levels: [rawLevel('A', { worldX: 64, worldY: 32 })],
      worldGridHeight: 128,
      worldGridWidth: 96,
      worldLayout: 'GridVania',
    }));
    expect(project.worlds).toHaveLength(1);
    expect(project.worlds[0]).toMatchObject({ gridHeight: 128, gridWidth: 96, identifier: 'World', iid: 'dummy-world', layout: 'GridVania' });
    expect(project.worlds[0]!.levels).toEqual(project.levels);
    expect(project.levels[0]).toMatchObject({ worldX: 64, worldY: 32 });
  });

  it('reads every world of a Multi-Worlds project and flattens their levels', () => {
    const project = parseLdtk(rawProject({
      levels: [],
      worldGridHeight: null,
      worldGridWidth: null,
      worldLayout: null,
      worlds: [
        { identifier: 'Overworld', iid: 'w1', levels: [rawLevel('A', { worldX: 10 }), rawLevel('B')], worldGridHeight: 64, worldGridWidth: 64, worldLayout: 'GridVania' },
        { identifier: 'Caves', iid: 'w2', levels: [rawLevel('C')], worldGridHeight: 256, worldGridWidth: 256, worldLayout: 'Free' },
      ],
    }));
    expect(project.worlds.map(w => [w.identifier, w.iid, w.layout, w.gridWidth])).toEqual([['Overworld', 'w1', 'GridVania', 64], ['Caves', 'w2', 'Free', 256]]);
    expect(project.levels.map(l => l.identifier)).toEqual(['A', 'B', 'C']);
    expect(project.levels[0]).toBe(project.worlds[0]!.levels[0]);
    expect(project.levels[2]).toBe(project.worlds[1]!.levels[0]);
    expect(project.levels[0]!.worldX).toBe(10);
  });

  it('takes a null or empty layout as Free', () => {
    expect(parseLdtk(rawProject({ worldLayout: null })).worlds[0]!.layout).toBe('Free');
    expect(parseLdtk(rawProject({ worldLayout: '' })).worlds[0]!.layout).toBe('Free');
  });

  it('places the levels of a LinearHorizontal world in a row, 48 px apart, in file order', () => {
    const project = parseLdtk(rawProject({
      worldLayout: 'LinearHorizontal',
      levels: [
        rawLevel('A', { pxHei: 100, pxWid: 320, worldX: -1, worldY: -1 }),
        rawLevel('B', { pxHei: 200, pxWid: 160, worldX: -1, worldY: -1 }),
        rawLevel('C', { pxHei: 50, pxWid: 64, worldX: -1, worldY: -1 }),
      ],
    }));
    expect(project.levels.map(l => [l.worldX, l.worldY])).toEqual([[0, 0], [368, 0], [576, 0]]);
  });

  it('places the levels of a LinearVertical world in a column, 48 px apart, in file order', () => {
    const project = parseLdtk(rawProject({
      worldLayout: 'LinearVertical',
      levels: [
        rawLevel('A', { pxHei: 100, pxWid: 320, worldX: -1, worldY: -1 }),
        rawLevel('B', { pxHei: 200, pxWid: 160, worldX: -1, worldY: -1 }),
        rawLevel('C', { pxHei: 50, pxWid: 64, worldX: -1, worldY: -1 }),
      ],
    }));
    expect(project.levels.map(l => [l.worldX, l.worldY])).toEqual([[0, 0], [0, 148], [0, 396]]);
  });

  it('lays out each world of a Multi-Worlds project on its own', () => {
    const level = (id: string): Raw => rawLevel(id, { pxHei: 10, pxWid: 20, worldX: -1, worldY: -1 });
    const project = parseLdtk(rawProject({
      worlds: [
        { identifier: 'Row', iid: 'w1', levels: [level('A'), level('B')], worldGridHeight: 1, worldGridWidth: 1, worldLayout: 'LinearHorizontal' },
        { identifier: 'Column', iid: 'w2', levels: [level('C'), level('D')], worldGridHeight: 1, worldGridWidth: 1, worldLayout: 'LinearVertical' },
      ],
    }));
    expect(project.levels.map(l => [l.identifier, l.worldX, l.worldY])).toEqual([['A', 0, 0], ['B', 68, 0], ['C', 0, 0], ['D', 0, 58]]);
  });

  it('has no background image unless both the path and the position are set', () => {
    const pos = { cropRect: [0, 0, 1, 1], scale: [1, 1], topLeftPx: [0, 0] };
    const project = parseLdtk(rawProject({ levels: [rawLevel('A', { __bgPos: pos }), rawLevel('B', { bgRelPath: 'a.png' })] }));
    expect(project.levels.map(l => l.bgImage)).toEqual([null, null]);
  });

  it('reads level fields, depth and background image', () => {
    const project = parseLdtk(rawProject({
      levels: [rawLevel('A', {
        __bgPos: { cropRect: [0, 8, 160, 100], scale: [2, 2], topLeftPx: [4, 6] },
        bgRelPath: 'art/sky.png',
        fieldInstances: [{ __identifier: 'title', __type: 'String', __value: 'Start', defUid: 1 }],
        worldDepth: -2,
      })],
    }));
    const [level] = project.levels;
    expect(level!.worldDepth).toBe(-2);
    expect(ldtkField(level!.fields, 'title', 'String')).toBe('Start');
    expect(level!.bgImage).toEqual({ cropH: 100, cropW: 160, cropX: 0, cropY: 8, relPath: 'art/sky.png', scaleX: 2, scaleY: 2, x: 4, y: 6 });
  });
});

// ── Definitions and table of contents ─────────────────────────────────

describe('parseLdtk definitions', () => {
  it('merges internal and external enums and writes colours as #rrggbb', () => {
    const tileRect = { h: 16, tilesetUid: 3, w: 16, x: 0, y: 16 };
    const project = parseLdtk(rawProject({
      defs: rawDefs({
        enums: [{ externalRelPath: null, identifier: 'Item', uid: 1, values: [{ id: 'Gem', color: 0xFF8000, tileRect }, { id: 'Key', color: 255 }] }],
        externalEnums: [{ externalRelPath: 'enums.txt', identifier: 'Mood', uid: 2, values: [{ id: 'Calm', color: 0, tileRect: null }] }],
      }),
    }));
    expect(project.enums.map(e => [e.identifier, e.externalRelPath])).toEqual([['Item', null], ['Mood', 'enums.txt']]);
    expect(project.enums[0]!.values).toEqual([
      { id: 'Gem', color: '#ff8000', tile: tileRect },
      { id: 'Key', color: '#0000ff', tile: null },
    ]);
    expect(project.enums[1]!.values[0]).toEqual({ id: 'Calm', color: '#000000', tile: null });
  });

  it('reads tileset custom data and enum tags', () => {
    const tileset = {
      __cHei: 2,
      __cWid: 4,
      customData: [{ data: 'solid', tileId: 3 }],
      embedAtlas: null,
      enumTags: [{ enumValueId: 'Water', tileIds: [1, 2] }],
      identifier: 'Tiles',
      padding: 1,
      pxHei: 35,
      pxWid: 70,
      relPath: 'tiles.png',
      spacing: 2,
      tileGridSize: 16,
      uid: 4,
    };
    const project = parseLdtk(rawProject({ defs: rawDefs({ tilesets: [tileset] }) }));
    expect(project.tilesets[0]).toMatchObject({
      customData: [{ data: 'solid', tileId: 3 }],
      enumTags: [{ enumValueId: 'Water', tileIds: [1, 2] }],
      padding: 1,
      spacing: 2,
    });
  });

  it('reads the table of contents', () => {
    const iids = { entityIid: 'e', layerIid: 'l', levelIid: 'v', worldIid: 'w' };
    const project = parseLdtk(rawProject({
      toc: [{ identifier: 'Door', instances: [iids], instancesData: [{ fields: { locked: true }, heiPx: 32, iids, widPx: 16, worldX: 100, worldY: 200 }] }],
    }));
    expect(project.toc).toEqual([{
      identifier: 'Door',
      instances: [{ height: 32, ref: iids, values: { locked: true }, width: 16, worldX: 100, worldY: 200 }],
    }]);
  });
});

// ── External levels ───────────────────────────────────────────────────

describe('external levels', () => {
  const file = rawLevel('A', {
    externalRelPath: 'proj/A.ldtkl',
    layerInstances: [rawLayer('Entities', { entityInstances: [rawEntity()] }), rawLayer('IntGrid', { intGridCsv: [1, 0, 0, 0, 0, 0] })],
  });
  const projectJson = (): Raw => rawProject({ externalLevels: true, levels: [{ ...file, layerInstances: null }] });

  it('reads the layers of a level file passed in options.levels, as text or as an object', () => {
    for (const source of [JSON.stringify(file), file]) {
      const level = parseLdtk(projectJson(), { levels: { 'proj/A.ldtkl': source } }).levels[0]!;
      expect(level.externalRelPath).toBe('proj/A.ldtkl');
      expect(level.layers!.map(l => l.identifier)).toEqual(['IntGrid', 'Entities']);
    }
  });

  it('leaves layers null without the level file, and parseLdtkLevel fills them in place', () => {
    const project = parseLdtk(projectJson());
    const [level] = project.levels;
    expect(level!.layers).toBeNull();
    expect(level!.externalRelPath).toBe('proj/A.ldtkl');
    expect(findLdtkEntity(project, 'ent-1')).toBeUndefined();

    const filled = parseLdtkLevel(project, JSON.stringify(file));
    expect(filled).toBe(level);
    expect(level!.layers).toHaveLength(2);
    expect(findLdtkEntity(project, 'ent-1')?.entity.identifier).toBe('Chest');
  });

  it('reads the level files of a Multi-Worlds project', () => {
    const worlds = [{ identifier: 'W', iid: 'w', levels: [{ ...file, layerInstances: null }], worldGridHeight: 1, worldGridWidth: 1, worldLayout: 'Free' }];
    const project = parseLdtk(rawProject({ externalLevels: true, worlds }), { levels: { 'proj/A.ldtkl': file } });
    expect(project.worlds[0]!.levels[0]!.layers).toHaveLength(2);
  });

  it('ignores a level file the project does not name', () => {
    const level = parseLdtk(projectJson(), { levels: { 'other.ldtkl': file } }).levels[0]!;
    expect(level.layers).toBeNull();
  });

  it('throws when the file matches no level of the project', () => {
    const project = parseLdtk(projectJson());
    expect(() => parseLdtkLevel(project, rawLevel('Z'))).toThrow(/iid-Z.*no level/);
  });

  it('throws when the file in options.levels belongs to another level', () => {
    expect(() => parseLdtk(projectJson(), { levels: { 'proj/A.ldtkl': rawLevel('Z') } })).toThrow('levels[\'proj/A.ldtkl\'].iid');
  });

  it('throws when the file has no layers', () => {
    const project = parseLdtk(projectJson());
    expect(() => parseLdtkLevel(project, { ...file, layerInstances: null })).toThrow(/level\.layerInstances/);
  });

  it('throws on invalid JSON in a level file', () => {
    expect(() => parseLdtk(projectJson(), { levels: { 'proj/A.ldtkl': '{oops' } })).toThrow(/ldtk: invalid JSON/);
    expect(() => parseLdtkLevel(parseLdtk(projectJson()), '{oops')).toThrow(/ldtk: invalid JSON/);
  });

  it('names the path of a bad value inside a level file', () => {
    const layer = rawLayer('IntGrid');
    delete layer.__cWid;
    const bad = { ...file, layerInstances: [layer] };
    expect(() => parseLdtk(projectJson(), { levels: { 'proj/A.ldtkl': bad } })).toThrow('levels[\'proj/A.ldtkl\'].layerInstances[0].__cWid is missing');
  });
});

// ── Errors ────────────────────────────────────────────────────────────

describe('parseLdtk errors', () => {
  it('throws on invalid JSON', () => {
    expect(() => parseLdtk('{not json')).toThrow(/^ldtk: invalid JSON/);
  });

  it('throws when the root is not an object', () => {
    expect(() => parseLdtk('[]')).toThrow('ldtk: project must be an object (got an array)');
  });

  it('accepts a parsed object as well as text', () => {
    expect(parseLdtk(rawProject()).jsonVersion).toBe('1.5.3');
    expect(parseLdtk(JSON.stringify(rawProject())).jsonVersion).toBe('1.5.3');
  });

  it('accepts any 1.x version and rejects another major version', () => {
    expect(parseLdtk(rawProject({ jsonVersion: '1.0.0' })).jsonVersion).toBe('1.0.0');
    expect(() => parseLdtk(rawProject({ jsonVersion: '2.0.0' }))).toThrow('ldtk: jsonVersion \'2.0.0\' is not supported');
    expect(() => parseLdtk(rawProject({ jsonVersion: '0.9.3' }))).toThrow(/not supported/);
  });

  it('reads a file that lacks the fields later 1.x versions added', () => {
    const raw = rawProject({ defs: rawDefs({ layers: [{ __type: 'IntGrid', displayOpacity: 1, gridSize: 8, identifier: 'Walls', intGridValues: [], pxOffsetX: 0, pxOffsetY: 0, type: 'IntGrid', uid: 1 }] }), jsonVersion: '1.2.0' });
    delete raw.dummyWorldIid;
    delete raw.toc;
    const project = parseLdtk(raw);
    expect(project.toc).toEqual([]);
    expect(project.worlds[0]!.iid).toBe('');
    expect(project.layerDefs[0]).toMatchObject({ parallaxScaling: true, parallaxX: 0, parallaxY: 0 });
  });

  it('reads the tileset of an auto-layer definition, its offset and its opacity', () => {
    const def = { autoTilesetDefUid: 9, displayOpacity: 0.5, gridSize: 8, identifier: 'Auto', intGridValues: [], pxOffsetX: 3, pxOffsetY: 5, tilesetDefUid: null, type: 'AutoLayer', uid: 4 };
    const [layerDef] = parseLdtk(rawProject({ defs: rawDefs({ layers: [def] }) })).layerDefs;
    expect(layerDef).toMatchObject({ offsetX: 3, offsetY: 5, opacity: 0.5, tilesetUid: 9, type: 'AutoLayer' });
  });

  it('reads a table-of-contents entry without exported fields', () => {
    const iids = { entityIid: 'e', layerIid: 'l', levelIid: 'v', worldIid: 'w' };
    const toc = [{ identifier: 'Door', instances: [iids], instancesData: [{ fields: null, heiPx: 1, iids, widPx: 2, worldX: 3, worldY: 4 }] }];
    expect(parseLdtk(rawProject({ toc })).toc[0]!.instances[0]!.values).toEqual({});
  });

  it('names the path of a missing required field', () => {
    const layer = rawLayer('IntGrid');
    delete layer.__cWid;
    const levels = [rawLevel('A'), rawLevel('B'), rawLevel('C', { layerInstances: [layer] })];
    expect(() => parseLdtk(rawProject({ levels }))).toThrow('ldtk: levels[2].layerInstances[0].__cWid is missing');
  });

  it('names the path of a missing field inside a Multi-Worlds project', () => {
    const level = rawLevel('A');
    delete level.pxWid;
    const worlds = [{ identifier: 'W', iid: 'w', levels: [level], worldGridHeight: 1, worldGridWidth: 1, worldLayout: 'Free' }];
    expect(() => parseLdtk(rawProject({ worlds }))).toThrow('ldtk: worlds[0].levels[0].pxWid is missing');
  });

  it('names the path of a missing root field', () => {
    const project = rawProject();
    delete project.jsonVersion;
    expect(() => parseLdtk(project)).toThrow('ldtk: jsonVersion is missing');
    const noLevels = rawProject();
    delete noLevels.levels;
    expect(() => parseLdtk(noLevels)).toThrow('ldtk: levels is missing');
  });

  it('names the path of a value of the wrong type', () => {
    const levels = [rawLevel('A', { layerInstances: [rawLayer('Tiles', { gridTiles: [rawTile([0, 0], [0, 0], { t: 'x' })] })] })];
    expect(() => parseLdtk(rawProject({ levels }))).toThrow('ldtk: levels[0].layerInstances[0].gridTiles[0].t must be a number (got string)');
  });

  it('names the path of a malformed pair', () => {
    const levels = [rawLevel('A', { layerInstances: [rawLayer('Tiles', { gridTiles: [rawTile([0], [0, 0])] })] })];
    expect(() => parseLdtk(rawProject({ levels }))).toThrow('ldtk: levels[0].layerInstances[0].gridTiles[0].px must hold 2 numbers (got 1)');
  });

  it('throws on an unknown layer type', () => {
    const levels = [rawLevel('A', { layerInstances: [rawLayer('Voxels')] })];
    expect(() => parseLdtk(rawProject({ levels }))).toThrow('ldtk: levels[0].layerInstances[0].__type \'Voxels\' is not a layer type');
  });

  it('throws on an unknown layer type in a layer definition and an unknown world layout', () => {
    const layerDef = {
      displayOpacity: 1,
      gridSize: 8,
      identifier: 'X',
      intGridValues: [],
      parallaxFactorX: 0,
      parallaxFactorY: 0,
      parallaxScaling: true,
      pxOffsetX: 0,
      pxOffsetY: 0,
      type: 'Voxels',
      uid: 1,
    };
    expect(() => parseLdtk(rawProject({ defs: rawDefs({ layers: [layerDef] }) }))).toThrow(/defs\.layers\[0\]\.type 'Voxels'/);
    expect(() => parseLdtk(rawProject({ worldLayout: 'Spiral' }))).toThrow(/worldLayout 'Spiral' is not a world layout/);
  });

  it('throws when an IntGrid layer\'s values do not fill its grid', () => {
    const levels = [rawLevel('A', { layerInstances: [rawLayer('IntGrid', { intGridCsv: [1, 2] })] })];
    expect(() => parseLdtk(rawProject({ levels }))).toThrow('ldtk: levels[0].layerInstances[0].intGridCsv must hold __cWid × __cHei = 6 values (got 2)');
  });

  it('throws when a field instance has no value key', () => {
    const levels = [rawLevel('A', { fieldInstances: [{ __identifier: 'hp', __type: 'Int' }] })];
    expect(() => parseLdtk(rawProject({ levels }))).toThrow('ldtk: levels[0].fieldInstances[0].__value is missing');
  });
});

// ── Lookups ───────────────────────────────────────────────────────────

describe('lookups', () => {
  const project = parseLdtk(rawProject({
    levels: [
      rawLevel('One', {
        layerInstances: [
          rawLayer('Entities', { entityInstances: [rawEntity({ iid: 'target' }), rawEntity({ iid: 'other' })], iid: 'layer-e' }),
          rawLayer('IntGrid', { iid: 'layer-g', intGridCsv: [0, 0, 0, 0, 0, 7] }),
        ],
      }),
      rawLevel('Two', { layerInstances: [rawLayer('Entities', { entityInstances: [rawEntity({ iid: 'second' })] })] }),
      rawLevel('Three', { externalRelPath: 'Three.ldtkl', layerInstances: null }),
    ],
  }));

  it('finds a level by identifier or by iid', () => {
    expect(findLdtkLevel(project, 'Two')).toBe(project.levels[1]);
    expect(findLdtkLevel(project, 'iid-Two')).toBe(project.levels[1]);
    expect(findLdtkLevel(project, 'Nope')).toBeUndefined();
  });

  it('finds a layer by identifier and throws when the level has no layers loaded', () => {
    const [one, , three] = project.levels;
    expect(findLdtkLayer(one!, 'IntGrid')?.type).toBe('IntGrid');
    expect(findLdtkLayer(one!, 'Nope')).toBeUndefined();
    expect(() => findLdtkLayer(three!, 'Entities')).toThrow(/level 'Three' has no layers loaded/);
  });

  it('finds an entity by iid or by reference, with its layer and level', () => {
    const byIid = findLdtkEntity(project, 'second')!;
    expect(byIid.entity.iid).toBe('second');
    expect(byIid.level.identifier).toBe('Two');
    expect(byIid.layer.type).toBe('Entities');

    const byRef = findLdtkEntity(project, { entityIid: 'target', layerIid: 'layer-e', levelIid: 'iid-One', worldIid: 'dummy-world' })!;
    expect(byRef.entity.iid).toBe('target');
    expect(byRef.level.identifier).toBe('One');
    expect(byRef.layer.iid).toBe('layer-e');
  });

  it('returns undefined for an entity that is unknown or not in the referenced level', () => {
    expect(findLdtkEntity(project, 'missing')).toBeUndefined();
    expect(findLdtkEntity(project, { entityIid: 'second', layerIid: 'x', levelIid: 'iid-One', worldIid: 'dummy-world' })).toBeUndefined();
  });

  it('reads IntGrid cells and answers 0 outside the layer', () => {
    const grid = findLdtkLayer(project.levels[0]!, 'IntGrid')!;
    expect(ldtkIntGridAt(grid, 2, 1)).toBe(7);
    expect(ldtkIntGridAt(grid, 0, 0)).toBe(0);
    for (const [cx, cy] of [[-1, 0], [0, -1], [3, 0], [0, 2], [99, 99], [Number.NaN, 0]] as const)
      expect(ldtkIntGridAt(grid, cx, cy)).toBe(0);
  });

  it('rounds fractional cells down', () => {
    const grid = findLdtkLayer(project.levels[0]!, 'IntGrid')!;
    expect(ldtkIntGridAt(grid, 2.9, 1.5)).toBe(7);
    expect(ldtkIntGridAt(grid, -0.5, 0)).toBe(0);
  });

  it('refuses an IntGrid lookup on another layer type', () => {
    const entities = findLdtkLayer(project.levels[0]!, 'Entities')!;
    expect(() => ldtkIntGridAt(entities, 0, 0)).toThrow(/layer 'Entities' is not an IntGrid layer/);
  });
});
