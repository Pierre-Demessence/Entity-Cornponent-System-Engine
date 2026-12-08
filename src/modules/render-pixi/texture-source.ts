import type { SpriteFrameSource } from '#modules/render-canvas2d/index';

import { ImageSource, Rectangle, Texture } from 'pixi.js';

/**
 * Resolves an `atlas` + `frame` name to a PixiJS texture, for `sprite`
 * renderables. Return `undefined` for an unknown frame; the sprite then draws
 * nothing.
 */
export interface PixiTextureSource {
  getTexture: (atlas: string, frame: string) => Texture | undefined;
}

/** Options of {@link pixiTextureSource}. */
export interface PixiTextureSourceOptions {
  /**
   * How the textures are sampled when drawn larger or smaller than the image.
   * `'nearest'` keeps pixel art sharp, as `imageSmoothingEnabled = false` does
   * on a canvas; without it PixiJS's default (`'linear'`) applies.
   */
  scaleMode?: 'linear' | 'nearest';
}

interface CachedFrame {
  h: number;
  image: object;
  texture: Texture;
  w: number;
  x: number;
  y: number;
}

/**
 * Adapts a `SpriteFrameSource` (a `TextureAtlasRegistry` is one) to a
 * {@link PixiTextureSource}, so the same atlas drives `Canvas2DRenderer` and
 * `PixiRenderer`.
 *
 * All the frames of one atlas image share one PixiJS texture source, which is
 * what lets PixiJS batch their sprites into one draw call, and a frame asked
 * for twice returns the same `Texture`. A frame that the registry later
 * answers with another image or rectangle gets a fresh texture. The textures
 * are never destroyed; they live as long as the atlas images do.
 */
export function pixiTextureSource(frames: SpriteFrameSource, options: PixiTextureSourceOptions = {}): PixiTextureSource {
  const { scaleMode } = options;
  const sources = new WeakMap<object, ImageSource>();
  const cache = new Map<string, CachedFrame>();

  function sourceOf(image: object): ImageSource {
    let source = sources.get(image);
    if (source === undefined) {
      // CanvasImageSource also admits an SVG image, which PixiJS's `ImageResource` does not name; it uploads it all the same.
      source = new ImageSource({
        resource: image as ImageSource['resource'],
        // An explicit `undefined` would override PixiJS's default.
        ...(scaleMode === undefined ? {} : { scaleMode }),
      });
      sources.set(image, source);
    }
    return source;
  }

  return {
    getTexture(atlas, frame) {
      const resolved = frames.getFrame(atlas, frame);
      if (resolved === undefined)
        return undefined;
      const { image, sh: h, sw: w, sx: x, sy: y } = resolved;
      const key = `${atlas}\0${frame}`;
      const cached = cache.get(key);
      if (cached !== undefined && cached.image === image && cached.x === x && cached.y === y && cached.w === w && cached.h === h)
        return cached.texture;
      const texture = new Texture({ frame: new Rectangle(x, y, w, h), source: sourceOf(image) });
      cache.set(key, { h, image, texture, w, x, y });
      return texture;
    },
  };
}
