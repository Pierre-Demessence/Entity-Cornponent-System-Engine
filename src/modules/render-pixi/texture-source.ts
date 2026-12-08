import type { Texture } from 'pixi.js';

/**
 * Resolves an `atlas` + `frame` name to a PixiJS texture, for `sprite`
 * renderables. Return `undefined` for an unknown frame; the sprite then draws
 * nothing.
 */
export interface PixiTextureSource {
  getTexture: (atlas: string, frame: string) => Texture | undefined;
}
