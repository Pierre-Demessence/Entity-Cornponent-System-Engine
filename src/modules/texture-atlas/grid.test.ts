import { describe, expect, it } from 'vitest';

import roguelikeMap from '../../../examples/assets/kenney_roguelike-rpg-pack/Map/sample_map.tmx?raw';
import tinyDungeonSheet from '../../../examples/assets/kenney_tiny-dungeon/Tiled/sampleSheet.tsx?raw';
import { sliceGrid } from './grid';

/** Reads one numeric attribute of the first `<tag>` of a real Tiled file. */
function attr(xml: string, tag: string, name: string): number {
  const tagText = new RegExp(`<${tag}\\b[^>]*>`).exec(xml)![0];
  return Number(new RegExp(`\\b${name}="(\\d+)"`).exec(tagText)![1]);
}

describe('sliceGrid', () => {
  it('cuts frames row by row, keyed by index', () => {
    const frames = sliceGrid({ frameHeight: 8, frameWidth: 16, imageHeight: 16, imageWidth: 48 });
    expect(Object.keys(frames)).toEqual(['0', '1', '2', '3', '4', '5']);
    expect(frames['0']).toEqual({ h: 8, w: 16, x: 0, y: 0 });
    expect(frames['2']).toEqual({ h: 8, w: 16, x: 32, y: 0 });
    expect(frames['3']).toEqual({ h: 8, w: 16, x: 0, y: 8 });
  });

  it('applies margin and spacing', () => {
    const frames = sliceGrid({ frameHeight: 10, frameWidth: 10, imageHeight: 27, imageWidth: 27, margin: 2, spacing: 3 });
    expect(Object.keys(frames)).toHaveLength(4);
    expect(frames['3']).toEqual({ h: 10, w: 10, x: 15, y: 15 });
  });

  it('starts counting at startIndex', () => {
    const frames = sliceGrid({ frameHeight: 4, frameWidth: 4, imageHeight: 4, imageWidth: 8, startIndex: 1 });
    expect(Object.keys(frames)).toEqual(['1', '2']);
    expect(frames['2']).toEqual({ h: 4, w: 4, x: 4, y: 0 });
  });

  it('stops at frameCount for a sheet whose last row is partly empty', () => {
    const frames = sliceGrid({ frameCount: 5, frameHeight: 4, frameWidth: 4, imageHeight: 8, imageWidth: 12 });
    expect(Object.keys(frames)).toHaveLength(5);
    expect(frames['5']).toBeUndefined();
  });

  it('uses an explicit column count over the one the width allows', () => {
    const frames = sliceGrid({ columns: 2, frameHeight: 4, frameWidth: 4, imageHeight: 8, imageWidth: 12 });
    expect(Object.keys(frames)).toHaveLength(4);
    expect(frames['2']).toEqual({ h: 4, w: 4, x: 0, y: 4 });
  });

  it('rejects a frame count the grid cannot hold', () => {
    expect(() => sliceGrid({ frameCount: 5, frameHeight: 4, frameWidth: 4, imageHeight: 4, imageWidth: 16 })).toThrow(/frameCount 5/);
  });

  it('rejects an image smaller than one frame', () => {
    expect(() => sliceGrid({ frameHeight: 16, frameWidth: 16, imageHeight: 8, imageWidth: 64 })).toThrow(/holds no 16x16 frame/);
    expect(() => sliceGrid({ frameHeight: 16, frameWidth: 16, imageHeight: 64, imageWidth: 8 })).toThrow(/holds no 16x16 frame/);
  });

  it('rejects non-positive frame sizes and negative spacing', () => {
    expect(() => sliceGrid({ frameHeight: 4, frameWidth: 0, imageHeight: 4, imageWidth: 4 })).toThrow(/frameWidth/);
    expect(() => sliceGrid({ frameHeight: 4, frameWidth: 4, imageHeight: 4, imageWidth: 4, spacing: -1 })).toThrow(/spacing/);
  });

  it('returns a map with no inherited keys', () => {
    const frames = sliceGrid({ frameHeight: 4, frameWidth: 4, imageHeight: 4, imageWidth: 4 });
    expect(Object.getPrototypeOf(frames)).toBeNull();
  });

  describe('real Kenney sheets', () => {
    it('slices tiny-dungeon\'s 16px, 1px-spaced sheet into the grid its own tileset file declares', () => {
      const frames = sliceGrid({
        frameHeight: attr(tinyDungeonSheet, 'tileset', 'tileheight'),
        frameWidth: attr(tinyDungeonSheet, 'tileset', 'tilewidth'),
        imageHeight: attr(tinyDungeonSheet, 'image', 'height'),
        imageWidth: attr(tinyDungeonSheet, 'image', 'width'),
        spacing: attr(tinyDungeonSheet, 'tileset', 'spacing'),
      });
      expect(Object.keys(frames)).toHaveLength(attr(tinyDungeonSheet, 'tileset', 'tilecount'));
      expect(frames['11']).toEqual({ h: 16, w: 16, x: 187, y: 0 });
      expect(frames['131']).toEqual({ h: 16, w: 16, x: 187, y: 170 });
    });

    it('keeps every frame inside the roguelike sheet', () => {
      const imageHeight = attr(roguelikeMap, 'image', 'height');
      const imageWidth = attr(roguelikeMap, 'image', 'width');
      const frames = sliceGrid({ frameHeight: 16, frameWidth: 16, imageHeight, imageWidth, spacing: attr(roguelikeMap, 'tileset', 'spacing') });
      expect(Object.keys(frames).length).toBeGreaterThan(1000);
      for (const f of Object.values(frames)) {
        expect(f.x + f.w).toBeLessThanOrEqual(imageWidth);
        expect(f.y + f.h).toBeLessThanOrEqual(imageHeight);
      }
    });
  });
});
