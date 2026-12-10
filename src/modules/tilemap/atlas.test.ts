import type { TmxLayer, TmxMap, TmxTileset } from '#modules/tmx/index';

import { describe, expect, it } from 'vitest';

import { gidToFrame, parseTmx } from '#modules/tmx/index';

import rpgMap from '../../../examples/assets/kenney_roguelike-rpg-pack/Map/sample_map.tmx?raw';
import dungeonMap from '../../../examples/assets/kenney_tiny-dungeon/Tiled/sampleMap.tmx?raw';
import dungeonSheet from '../../../examples/assets/kenney_tiny-dungeon/Tiled/sampleSheet.tsx?raw';
import { buildTilemapAtlas } from './atlas';

function makeTileset(overrides?: Partial<TmxTileset>): TmxTileset {
  return {
    name: 'test',
    columns: 4,
    firstgid: 1,
    imageHeight: 64,
    imageSource: 'sheet.png',
    imageWidth: 64,
    margin: 0,
    spacing: 0,
    tileHeight: 16,
    tileWidth: 16,
    ...overrides,
  };
}

function makeLayer(gids: number[]): TmxLayer {
  return {
    name: 'layer',
    flags: new Uint8Array(gids.length),
    gids: Uint32Array.from(gids),
    height: 1,
    offsetX: 0,
    offsetY: 0,
    opacity: 1,
    visible: true,
    width: gids.length,
  };
}

function makeMap(layers: TmxLayer[], tilesets: TmxTileset[]): TmxMap {
  return {
    height: 1,
    layers,
    objectGroups: [],
    tileHeight: 16,
    tilesets,
    tileWidth: 16,
    width: layers[0]?.width ?? 0,
  };
}

describe('buildTilemapAtlas', () => {
  it('returns a TextureAtlasRegistry with the given name', () => {
    const ts = makeTileset();
    const map = makeMap([makeLayer([1])], [ts]);
    // Use a 1×1 canvas as the image — just need a valid CanvasImageSource
    const image = document.createElement('canvas');
    image.width = 1;
    image.height = 1;

    const atlas = buildTilemapAtlas({ name: 'dungeon', image, map });
    const resolved = atlas.getFrame('dungeon', '1');
    expect(resolved).toBeDefined();
    expect(resolved!.image).toBe(image);
  });

  it('registers each unique GID once', () => {
    const ts = makeTileset();
    // GID 1 appears twice, GID 2 appears once
    const map = makeMap([makeLayer([1, 1, 2, 1])], [ts]);
    const image = document.createElement('canvas');

    const atlas = buildTilemapAtlas({ name: 'a', image, map });
    // Both GIDs should resolve
    expect(atlas.getFrame('a', '1')).toBeDefined();
    expect(atlas.getFrame('a', '2')).toBeDefined();
  });

  it('skips gid 0 (empty cells)', () => {
    const ts = makeTileset();
    const map = makeMap([makeLayer([0, 1, 0])], [ts]);
    const image = document.createElement('canvas');

    const atlas = buildTilemapAtlas({ name: 'a', image, map });
    expect(atlas.getFrame('a', '0')).toBeUndefined();
    expect(atlas.getFrame('a', '1')).toBeDefined();
  });

  it('collects GIDs across all layers', () => {
    const ts = makeTileset();
    const map = makeMap([makeLayer([1]), makeLayer([2])], [ts]);
    const image = document.createElement('canvas');

    const atlas = buildTilemapAtlas({ name: 'a', image, map });
    expect(atlas.getFrame('a', '1')).toBeDefined();
    expect(atlas.getFrame('a', '2')).toBeDefined();
  });

  it('resolves frame rectangles via gidToFrame', () => {
    const ts = makeTileset({ columns: 4, margin: 0, spacing: 0, tileHeight: 16, tileWidth: 16 });
    const map = makeMap([makeLayer([1, 5])], [ts]);
    const image = document.createElement('canvas');

    const atlas = buildTilemapAtlas({ name: 'a', image, map });
    // GID 1 → local 0 → col 0, row 0 → { x: 0, y: 0, w: 16, h: 16 }
    expect(atlas.getFrame('a', '1')).toMatchObject({ sh: 16, sw: 16, sx: 0, sy: 0 });
    // GID 5 → local 4 → col 0, row 1 → { x: 0, y: 16, w: 16, h: 16 }
    expect(atlas.getFrame('a', '5')).toMatchObject({ sh: 16, sw: 16, sx: 0, sy: 16 });
  });

  it('registers every tile of the sheet, not only the ones a layer uses', () => {
    const map = makeMap([makeLayer([1])], [makeTileset()]);
    const atlas = buildTilemapAtlas({ name: 'a', image: document.createElement('canvas'), map });
    // 64x64 sheet of 16px tiles: gids 1..16
    expect(atlas.getFrame('a', '16')).toMatchObject({ sx: 48, sy: 48 });
    expect(atlas.getFrame('a', '17')).toBeUndefined();
  });

  it('keys frames from the tileset firstgid', () => {
    const map = makeMap([makeLayer([11])], [makeTileset({ firstgid: 10 })]);
    const atlas = buildTilemapAtlas({ name: 'a', image: document.createElement('canvas'), map });
    expect(atlas.getFrame('a', '9')).toBeUndefined();
    expect(atlas.getFrame('a', '10')).toMatchObject({ sx: 0, sy: 0 });
    expect(atlas.getFrame('a', '11')).toMatchObject({ sx: 16, sy: 0 });
  });

  it('gives a gid from a second tileset no frame', () => {
    const second = makeTileset({ name: 'second', firstgid: 17 });
    const map = makeMap([makeLayer([1, 17])], [makeTileset(), second]);
    const atlas = buildTilemapAtlas({ name: 'a', image: document.createElement('canvas'), map });
    expect(atlas.getFrame('a', '1')).toBeDefined();
    expect(atlas.getFrame('a', '17')).toBeUndefined();
  });

  it('matches gidToFrame for every gid of the roguelike-rpg-pack sample map', async () => {
    const map = await parseTmx(rpgMap);
    const tileset = map.tilesets[0]!;
    const atlas = buildTilemapAtlas({ name: 'rpg', image: document.createElement('canvas'), map });
    const gids = new Set(map.layers.flatMap(layer => [...layer.gids]).filter(gid => gid !== 0));
    expect(gids.size).toBeGreaterThan(10);
    for (const gid of gids) {
      const f = gidToFrame(gid, tileset);
      expect(atlas.getFrame('rpg', String(gid))).toMatchObject({ sh: f.h, sw: f.w, sx: f.x, sy: f.y });
    }
  });

  it('matches gidToFrame for every gid of the tiny-dungeon sample map', async () => {
    const map = await parseTmx(dungeonMap, { tilesets: { 'sampleSheet.tsx': dungeonSheet } });
    const tileset = map.tilesets[0]!;
    const atlas = buildTilemapAtlas({ name: 'dungeon', image: document.createElement('canvas'), map });
    const gids = new Set(map.layers.flatMap(layer => [...layer.gids]).filter(gid => gid !== 0));
    expect(gids.size).toBeGreaterThan(5);
    for (const gid of gids) {
      const f = gidToFrame(gid, tileset);
      expect(atlas.getFrame('dungeon', String(gid))).toMatchObject({ sh: f.h, sw: f.w, sx: f.x, sy: f.y });
    }
  });

  it('throws a clear error naming the atlas when the map has no tileset', () => {
    const map = makeMap([makeLayer([1])], []);
    const image = document.createElement('canvas');

    expect(() => buildTilemapAtlas({ name: 'dungeon', image, map })).toThrow(/"dungeon".*no tileset/);
  });
});
