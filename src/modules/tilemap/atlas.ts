import type { TmxMap } from '#modules/tmx/index';

import { sliceGrid, TextureAtlasRegistry } from '#modules/texture-atlas/index';

/** Options for {@link buildTilemapAtlas}. */
export interface BuildTilemapAtlasOptions {
  /** Atlas registry key set on every spawned sprite's `RenderableDef.atlas`. */
  name: string;
  /** The loaded tileset image (already fetched, decoded, ready to draw). */
  image: CanvasImageSource;
  /** Parsed TMX map whose first tileset is sliced into frames. */
  map: TmxMap;
}

/**
 * Slices the map's tileset image into one frame per tile with {@link sliceGrid},
 * keyed by global tile id (`'1'`, `'2'`, …), and registers them under `name` in
 * a new {@link TextureAtlasRegistry}. A gid outside the first tileset's sheet
 * has no frame.
 *
 * The returned registry is ready to hand to
 * `Canvas2DRenderContext.atlases`. Callers that load multiple maps or
 * layer additional atlases on top can call `registry.add(...)` on the
 * result before passing it to the renderer.
 *
 * The atlas is built **synchronously** — the image must already be loaded.
 * Throws when the map has no tileset.
 */
export function buildTilemapAtlas(opts: BuildTilemapAtlasOptions): TextureAtlasRegistry {
  const tileset = opts.map.tilesets[0];
  if (tileset === undefined)
    throw new Error(`buildTilemapAtlas: cannot build atlas "${opts.name}": the map has no tileset.`);
  const frames = sliceGrid({
    columns: tileset.columns,
    frameHeight: tileset.tileHeight,
    frameWidth: tileset.tileWidth,
    imageHeight: tileset.imageHeight,
    imageWidth: tileset.imageWidth,
    margin: tileset.margin,
    spacing: tileset.spacing,
    startIndex: tileset.firstgid,
  });
  return new TextureAtlasRegistry().add(opts.name, opts.image, frames);
}
