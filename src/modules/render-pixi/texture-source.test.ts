import type { SpriteFrameSource } from '#modules/render-canvas2d/index';

import { Texture } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';

import { TextureAtlasRegistry } from '#modules/texture-atlas/index';

import { pixiTextureSource } from './texture-source';

function makeImage(width = 128, height = 64): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function makeRegistry(image: HTMLCanvasElement = makeImage()): TextureAtlasRegistry {
  return new TextureAtlasRegistry().add('sheet', image, {
    a: { h: 16, w: 32, x: 0, y: 0 },
    b: { h: 16, w: 32, x: 32, y: 16 },
  });
}

describe('@pierre/ecs/modules/render-pixi pixiTextureSource', () => {
  it('resolves a frame to a texture of its rectangle', () => {
    const textures = pixiTextureSource(makeRegistry());
    const texture = textures.getTexture('sheet', 'b');
    expect(texture).toBeInstanceOf(Texture);
    expect(texture?.frame.x).toBe(32);
    expect(texture?.frame.y).toBe(16);
    expect(texture?.width).toBe(32);
    expect(texture?.height).toBe(16);
  });

  it('returns the same texture when the same frame is asked twice (AC13)', () => {
    const textures = pixiTextureSource(makeRegistry());
    expect(textures.getTexture('sheet', 'a')).toBe(textures.getTexture('sheet', 'a'));
  });

  it('shares one texture source between the frames of one image (AC13)', () => {
    const textures = pixiTextureSource(makeRegistry());
    const a = textures.getTexture('sheet', 'a');
    const b = textures.getTexture('sheet', 'b');
    expect(a).not.toBe(b);
    expect(a?.source).toBe(b?.source);
  });

  it('keeps separate sources for separate images, and shares one image across atlas names', () => {
    const shared = makeImage();
    const registry = makeRegistry(shared)
      .add('alias', shared, { a: { h: 16, w: 32, x: 0, y: 0 } })
      .add('other', makeImage(), { a: { h: 16, w: 32, x: 0, y: 0 } });
    const textures = pixiTextureSource(registry);
    expect(textures.getTexture('alias', 'a')?.source).toBe(textures.getTexture('sheet', 'a')?.source);
    expect(textures.getTexture('other', 'a')?.source).not.toBe(textures.getTexture('sheet', 'a')?.source);
  });

  it('answers undefined for an unknown atlas or frame, without throwing', () => {
    const textures = pixiTextureSource(makeRegistry());
    expect(textures.getTexture('sheet', 'nope')).toBeUndefined();
    expect(textures.getTexture('nope', 'a')).toBeUndefined();
  });

  it('makes a new texture when the registry answers a frame with another image or rectangle', () => {
    const registry = makeRegistry();
    const textures = pixiTextureSource(registry);
    const before = textures.getTexture('sheet', 'a');
    registry.add('sheet', makeImage(), { a: { h: 16, w: 32, x: 0, y: 0 } });
    const swapped = textures.getTexture('sheet', 'a');
    expect(swapped).not.toBe(before);
    expect(swapped?.source).not.toBe(before?.source);
    registry.add('sheet', makeImage(), { a: { h: 8, w: 8, x: 4, y: 4 } });
    expect(textures.getTexture('sheet', 'a')?.width).toBe(8);
  });

  it('samples with the PixiJS default unless a scale mode is given', () => {
    const defaulted = pixiTextureSource(makeRegistry()).getTexture('sheet', 'a');
    const nearest = pixiTextureSource(makeRegistry(), { scaleMode: 'nearest' }).getTexture('sheet', 'a');
    const linear = pixiTextureSource(makeRegistry(), { scaleMode: 'linear' }).getTexture('sheet', 'a');
    expect(defaulted?.source.scaleMode).toBe('linear');
    expect(nearest?.source.scaleMode).toBe('nearest');
    expect(linear?.source.scaleMode).toBe('linear');
  });

  it('applies the scale mode to every frame of an image', () => {
    const textures = pixiTextureSource(makeRegistry(), { scaleMode: 'nearest' });
    expect(textures.getTexture('sheet', 'a')?.source.scaleMode).toBe('nearest');
    expect(textures.getTexture('sheet', 'b')?.source.scaleMode).toBe('nearest');
  });

  it('accepts any SpriteFrameSource, not only a registry', () => {
    const image = makeImage();
    const getFrame = vi.fn<SpriteFrameSource['getFrame']>(() => ({ image, sh: 4, sw: 6, sx: 1, sy: 2 }));
    const textures = pixiTextureSource({ getFrame });
    expect(textures.getTexture('x', 'y')?.width).toBe(6);
    expect(getFrame).toHaveBeenCalledWith('x', 'y');
  });
});
