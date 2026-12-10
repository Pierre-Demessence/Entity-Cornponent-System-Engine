import { describe, expect, it } from 'vitest';

import { SpriteClipRegistry } from '#modules/animation/index';

import simpleSpaceXml from '../../../examples/assets/kenney_simple-space/Spritesheet/simpleSpace_sheet.xml?raw';
import { parseAsepriteAtlas, parseJsonAtlas } from './json-atlas';
import { parseTexturePackerAtlas } from './texture-atlas';

function rect(x: number, y: number, w: number, h: number): { h: number; w: number; x: number; y: number } {
  return { h, w, x, y };
}

function frame(x: number, y: number, w: number, h: number, extra: object = {}): object {
  return { frame: rect(x, y, w, h), rotated: false, sourceSize: { h, w }, spriteSourceSize: { h, w, x: 0, y: 0 }, trimmed: false, ...extra };
}

const TP_HASH = {
  meta: { app: 'https://www.codeandweb.com/texturepacker', image: 'sheet.png', scale: '1', size: { h: 512, w: 512 } },
  frames: {
    'enemy_A.png': frame(400, 256, 96, 96),
    'ship_A.png': frame(0, 0, 96, 96),
  },
};

const TP_ARRAY = {
  meta: TP_HASH.meta,
  frames: [
    { filename: 'enemy_A.png', ...frame(400, 256, 96, 96) },
    { filename: 'ship_A.png', ...frame(0, 0, 96, 96) },
  ],
};

describe('parseJsonAtlas', () => {
  it('reads the hash form', () => {
    const atlas = parseJsonAtlas(JSON.stringify(TP_HASH));
    expect(atlas.imagePath).toBe('sheet.png');
    expect(atlas.frames['enemy_A.png']).toEqual(rect(400, 256, 96, 96));
    expect(Object.keys(atlas.frames)).toHaveLength(2);
  });

  it('reads the array form', () => {
    const atlas = parseJsonAtlas(JSON.stringify(TP_ARRAY));
    expect(atlas.imagePath).toBe('sheet.png');
    expect(atlas.frames['ship_A.png']).toEqual(rect(0, 0, 96, 96));
  });

  it('takes an already-parsed object', () => {
    expect(parseJsonAtlas(TP_HASH).frames['enemy_A.png']).toEqual(rect(400, 256, 96, 96));
  });

  it('returns an empty image path when meta is missing', () => {
    expect(parseJsonAtlas({ frames: {} }).imagePath).toBe('');
  });

  it('throws on rotated and trimmed frames rather than mis-rendering', () => {
    const rotated = { frames: { a: frame(0, 0, 4, 4, { rotated: true }) } };
    const trimmed = { frames: { a: frame(0, 0, 4, 4, { trimmed: true }) } };
    expect(() => parseJsonAtlas(rotated)).toThrow(/'a' is rotated/);
    expect(() => parseJsonAtlas(trimmed)).toThrow(/'a' is trimmed/);
  });

  it('throws on invalid JSON text', () => {
    expect(() => parseJsonAtlas('{ nope')).toThrow(/invalid JSON/);
  });

  it('throws when frames or a frame rectangle is missing', () => {
    expect(() => parseJsonAtlas({})).toThrow(/frames must be an object/);
    expect(() => parseJsonAtlas({ frames: { a: { frame: { h: 1, w: 1, x: 0 } } } })).toThrow(/frames\['a'\]\.frame\.y/);
    expect(() => parseJsonAtlas({ frames: [{ frame: rect(0, 0, 1, 1) }] })).toThrow(/filename/);
  });

  it('throws on a frame name that appears twice', () => {
    const doubled = { frames: [{ filename: 'a', ...frame(0, 0, 1, 1) }, { filename: 'a', ...frame(1, 0, 1, 1) }] };
    expect(() => parseJsonAtlas(doubled)).toThrow(/'a' appears twice/);
  });

  it('does not corrupt the prototype for a frame named __proto__', () => {
    const atlas = parseJsonAtlas(`{"frames":{"__proto__":${JSON.stringify(frame(1, 2, 4, 8))}}}`);
    expect(Object.getOwnPropertyDescriptor(atlas.frames, '__proto__')?.value).toEqual(rect(1, 2, 4, 8));
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  describe('real Kenney atlas converted to TexturePacker JSON', () => {
    const fromXml = parseTexturePackerAtlas(simpleSpaceXml);
    const names = Object.keys(fromXml.frames);
    const entries = names.map(name => [name, fromXml.frames[name]!] as const);

    it('reads every frame of the hash form the same as the XML parser', () => {
      const hash = { frames: Object.fromEntries(entries.map(([name, f]) => [name, frame(f.x, f.y, f.w, f.h)])), meta: { image: fromXml.imagePath } };
      const parsed = parseJsonAtlas(JSON.stringify(hash));
      expect(names.length).toBeGreaterThan(40);
      expect(parsed.imagePath).toBe(fromXml.imagePath);
      expect(Object.keys(parsed.frames)).toEqual(names);
      for (const [name, f] of entries)
        expect(parsed.frames[name]).toEqual(f);
    });

    it('reads every frame of the array form the same as the XML parser', () => {
      const array = { frames: entries.map(([filename, f]) => ({ filename, ...frame(f.x, f.y, f.w, f.h) })), meta: { image: fromXml.imagePath } };
      const parsed = parseJsonAtlas(JSON.stringify(array));
      for (const [name, f] of entries)
        expect(parsed.frames[name]).toEqual(f);
    });
  });
});

/** Four 16px frames in a row, as `aseprite --sheet … --data … --format json-hash --list-tags` writes them. */
function asepriteSheet(frameTags: object[], durations = [100, 100, 100, 100], format: 'array' | 'hash' = 'hash'): object {
  const entries = durations.map((duration, i) => [`hero ${i}.aseprite`, frame(i * 16, 0, 16, 16, { duration })] as const);
  return {
    frames: format === 'hash' ? Object.fromEntries(entries) : entries.map(([filename, f]) => ({ filename, ...f })),
    meta: { app: 'http://www.aseprite.org/', format: 'RGBA8888', frameTags, image: 'hero.png', size: { h: 16, w: 64 } },
  };
}

describe('parseAsepriteAtlas', () => {
  it('reads the frames like parseJsonAtlas', () => {
    const atlas = parseAsepriteAtlas(asepriteSheet([]));
    expect(atlas.imagePath).toBe('hero.png');
    expect(atlas.frames['hero 2.aseprite']).toEqual(rect(32, 0, 16, 16));
    expect(atlas.clips).toEqual({});
  });

  it('turns a forward tag into a looping clip at the frame rate of its durations', () => {
    const { clips } = parseAsepriteAtlas(asepriteSheet([{ name: 'walk', direction: 'forward', from: 1, to: 3 }], [100, 100, 100, 100]));
    expect(clips.walk).toEqual({ fps: 10, frames: ['hero 1.aseprite', 'hero 2.aseprite', 'hero 3.aseprite'], loop: true });
  });

  it('defaults a tag with no direction to forward', () => {
    const { clips } = parseAsepriteAtlas(asepriteSheet([{ name: 'a', from: 0, to: 1 }]));
    expect(clips.a?.frames).toEqual(['hero 0.aseprite', 'hero 1.aseprite']);
  });

  it('plays reverse, pingpong and pingpong_reverse in order', () => {
    const tag = (direction: string): object => ({ name: direction, direction, from: 0, to: 3 });
    const { clips } = parseAsepriteAtlas(asepriteSheet(['reverse', 'pingpong', 'pingpong_reverse'].map(tag)));
    const order = (name: string): string[] => clips[name]!.frames.map(n => n.replace(/\D/g, ''));
    expect(order('reverse')).toEqual(['3', '2', '1', '0']);
    expect(order('pingpong')).toEqual(['0', '1', '2', '3', '2', '1']);
    expect(order('pingpong_reverse')).toEqual(['3', '2', '1', '0', '1', '2']);
  });

  it('plays a one-frame pingpong tag as that frame', () => {
    const { clips } = parseAsepriteAtlas(asepriteSheet([{ name: 'still', direction: 'pingpong', from: 2, to: 2 }]));
    expect(clips.still?.frames).toEqual(['hero 2.aseprite']);
  });

  it('holds a longer frame for several steps of the finest shared duration', () => {
    const { clips } = parseAsepriteAtlas(asepriteSheet([{ name: 'blink', from: 0, to: 2 }], [200, 50, 100, 100]));
    expect(clips.blink?.fps).toBe(20);
    expect(clips.blink?.frames).toEqual([
      'hero 0.aseprite',
      'hero 0.aseprite',
      'hero 0.aseprite',
      'hero 0.aseprite',
      'hero 1.aseprite',
      'hero 2.aseprite',
      'hero 2.aseprite',
    ]);
  });

  it('assumes Aseprite\'s 100 ms when an export has no duration', () => {
    const sheet = { frames: { a: frame(0, 0, 4, 4), b: frame(4, 0, 4, 4) }, meta: { frameTags: [{ name: 't', from: 0, to: 1 }] } };
    expect(parseAsepriteAtlas(sheet).clips.t?.fps).toBe(10);
  });

  it('latches a tag that sets a finite repeat, reading it as a number or a string', () => {
    const { clips } = parseAsepriteAtlas(asepriteSheet([
      { name: 'twice', from: 0, repeat: '2', to: 1 },
      { name: 'once', from: 0, repeat: 1, to: 1 },
      { name: 'forever', from: 0, repeat: '0', to: 1 },
    ]));
    expect(clips.twice).toMatchObject({ frames: ['hero 0.aseprite', 'hero 1.aseprite', 'hero 0.aseprite', 'hero 1.aseprite'], loop: false });
    expect(clips.once).toMatchObject({ frames: ['hero 0.aseprite', 'hero 1.aseprite'], loop: false });
    expect(clips.forever?.loop).toBe(true);
  });

  it('reads the array form', () => {
    const { clips, frames } = parseAsepriteAtlas(asepriteSheet([{ name: 'a', from: 0, to: 3 }], [100, 100, 100, 100], 'array'));
    expect(Object.keys(frames)).toHaveLength(4);
    expect(clips.a?.frames).toHaveLength(4);
  });

  it('feeds SpriteClipRegistry directly', () => {
    const { clips } = parseAsepriteAtlas(asepriteSheet([{ name: 'walk', from: 0, to: 3 }, { name: 'idle', from: 2, to: 2 }]));
    const registry = new SpriteClipRegistry();
    for (const [name, clip] of Object.entries(clips))
      registry.register(name, clip);
    expect(registry.require('walk').fps).toBe(10);
    expect(registry.has('idle')).toBe(true);
  });

  it('throws on a tag range outside the frames, a duplicate tag or a bad direction', () => {
    expect(() => parseAsepriteAtlas(asepriteSheet([{ name: 'x', from: 2, to: 9 }]))).toThrow(/'x'\) range 2\.\.9/);
    expect(() => parseAsepriteAtlas(asepriteSheet([{ name: 'x', from: 3, to: 1 }]))).toThrow(/range 3\.\.1/);
    expect(() => parseAsepriteAtlas(asepriteSheet([{ name: 'x', from: 0, to: 1 }, { name: 'x', from: 1, to: 2 }]))).toThrow(/tag 'x' appears twice/);
    expect(() => parseAsepriteAtlas(asepriteSheet([{ name: 'x', direction: 'sideways', from: 0, to: 1 }]))).toThrow(/unknown direction 'sideways'/);
  });

  it('holds each frame for its own duration when they do not divide evenly, pingpong included', () => {
    const { clips } = parseAsepriteAtlas(asepriteSheet([{ name: 'p', direction: 'pingpong', from: 0, to: 2 }], [100, 70, 100, 100]));
    expect(clips.p?.fps).toBeCloseTo(1000 / 10);
    const held = (name: string): number => clips.p!.frames.filter(n => n === name).length;
    // Step is 10 ms: a 100 ms frame is held 10 steps, the 70 ms turning frame 7 steps on each of its two visits.
    expect(held('hero 0.aseprite')).toBe(10);
    expect(held('hero 1.aseprite')).toBe(14);
    expect(held('hero 2.aseprite')).toBe(10);
  });

  it('plays a pingpong tag with a finite repeat as out-and-back passes that latch', () => {
    const { clips } = parseAsepriteAtlas(asepriteSheet([{ name: 'p', direction: 'pingpong', from: 0, repeat: 2, to: 2 }]));
    expect(clips.p?.loop).toBe(false);
    expect(clips.p?.frames.map(n => n.replace(/\D/g, ''))).toEqual(['0', '1', '2', '1', '0', '1', '2', '1']);
  });

  it('throws on a bad repeat or a duration that is not a whole number of ms', () => {
    expect(() => parseAsepriteAtlas(asepriteSheet([{ name: 'x', from: 0, repeat: 'lots', to: 1 }]))).toThrow(/repeat/);
    expect(() => parseAsepriteAtlas(asepriteSheet([{ name: 'x', from: 0, to: 1 }], [100.5, 100, 100, 100]))).toThrow(/duration/);
    expect(() => parseAsepriteAtlas(asepriteSheet([{ name: 'x', from: 0, to: 1 }], [0, 100, 100, 100]))).toThrow(/duration/);
  });

  it('still rejects trimmed frames', () => {
    const sheet = { frames: { a: frame(0, 0, 4, 4, { trimmed: true }) }, meta: { frameTags: [] } };
    expect(() => parseAsepriteAtlas(sheet)).toThrow(/trimmed/);
  });
});
