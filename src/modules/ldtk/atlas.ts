import type { AtlasFrame } from '#modules/texture-atlas/index';
import type { LdtkFields, LdtkProject, LdtkTileRect, LdtkTileset } from './ldtk';

import { sliceGrid, TextureAtlasRegistry } from '#modules/texture-atlas/index';

import { ldtkArrayField, ldtkField } from './fields';

/** Options for {@link buildLdtkAtlas}. */
export interface BuildLdtkAtlasOptions {
  /**
   * The loaded tileset images (decoded, ready to draw), keyed by the tileset's
   * `relPath`, the path relative to the project file.
   */
  images: Record<string, CanvasImageSource>;
  /** The parsed project whose tilesets are sliced. */
  project: LdtkProject;
  /**
   * Registry to add the atlases to; a new one when omitted. An atlas already
   * in it under the same name is replaced.
   */
  registry?: TextureAtlasRegistry;
}

/** Where a tile rectangle's frame lives: the atlas and the frame name `RenderableDef` takes. */
export interface LdtkTileSprite {
  /** Atlas name, the identifier of the rectangle's tileset. */
  atlas: string;
  /** Frame name in that atlas. */
  frame: string;
}

function rectFrameName(rect: LdtkTileRect): string {
  return `${rect.x},${rect.y},${rect.w},${rect.h}`;
}

function addFieldRects(fields: LdtkFields, into: LdtkTileRect[]): void {
  for (const [name, field] of Object.entries(fields)) {
    if (field.type === 'Tile') {
      const rect = ldtkField(fields, name, 'Tile');
      if (rect !== null)
        into.push(rect);
    }
    else if (field.type === 'Array<Tile>') {
      for (const rect of ldtkArrayField(fields, name, 'Tile') ?? []) {
        if (rect !== null)
          into.push(rect);
      }
    }
  }
}

/** Every tileset rectangle the definitions and the loaded levels name. */
function collectRects(project: LdtkProject): LdtkTileRect[] {
  const rects: LdtkTileRect[] = [];
  const add = (rect: LdtkTileRect | null): void => {
    if (rect !== null)
      rects.push(rect);
  };
  for (const def of project.entityDefs)
    add(def.tile);
  for (const def of project.enums) {
    for (const value of def.values)
      add(value.tile);
  }
  for (const def of project.layerDefs) {
    for (const value of def.intGridValues)
      add(value.tile);
  }
  for (const level of project.levels) {
    addFieldRects(level.fields, rects);
    for (const layer of level.layers ?? []) {
      for (const entity of layer.entities) {
        add(entity.tile);
        addFieldRects(entity.fields, rects);
      }
    }
  }
  return rects;
}

/** Uids of the tilesets a layer draws from: by definition, and by the loaded layers that carry tiles. */
function usedTilesetUids(project: LdtkProject): Set<number> {
  const used = new Set<number>();
  for (const def of project.layerDefs) {
    if (def.tilesetUid !== null)
      used.add(def.tilesetUid);
  }
  for (const level of project.levels) {
    for (const layer of level.layers ?? []) {
      if (layer.tilesetUid !== null && layer.tiles.length > 0)
        used.add(layer.tilesetUid);
    }
  }
  return used;
}

function sliceTileset(tileset: LdtkTileset): Record<string, AtlasFrame> {
  try {
    // Columns come from the file so frame keys equal LDtk's tile ids; the rows are what the image holds.
    return sliceGrid({
      columns: tileset.columns,
      frameHeight: tileset.gridSize,
      frameWidth: tileset.gridSize,
      imageHeight: tileset.pxHeight,
      imageWidth: tileset.pxWidth,
      margin: tileset.padding,
      spacing: tileset.spacing,
    });
  }
  catch (error) {
    throw new Error(`buildLdtkAtlas: tileset '${tileset.identifier}' cannot be sliced: ${(error as Error).message}`, { cause: error });
  }
}

/**
 * Slices each tileset image of the project into frames and registers one
 * atlas per tileset, named by the tileset's identifier, in a
 * {@link TextureAtlasRegistry}. Each tile id is a frame keyed by that id
 * (`'0'`, `'1'`, …), cut from the file's own width and height with the
 * tileset's spacing and padding, so it equals the `srcX` / `srcY` of every tile
 * placed from it.
 *
 * Every tileset rectangle the project names also gets a frame, which
 * {@link ldtkTileSprite} finds: entity tiles, enum icons, IntGrid value tiles
 * (all from the definitions) and the `Tile` fields of the loaded levels'
 * entities and levels. Call it again after loading more levels (with the same
 * `registry`) to add theirs: each atlas is replaced by one holding at least the
 * frames it had.
 *
 * `images` must hold the image of every tileset a layer draws from: a layer
 * definition's tileset, or the tileset of a loaded layer that places tiles.
 * Any other tileset without an entry (unused, LDtk's built-in icons, a tileset
 * with no image path) is skipped and gets no atlas.
 *
 * The atlas is built **synchronously**: the images must already be loaded.
 *
 * @returns The registry, ready to hand to `Canvas2DRenderContext.atlases`.
 * @throws When `images` has no entry for the path of a tileset a layer uses; the
 * message names the tileset and the path.
 */
export function buildLdtkAtlas(options: BuildLdtkAtlasOptions): TextureAtlasRegistry {
  const { images, project } = options;
  const registry = options.registry ?? new TextureAtlasRegistry();
  const used = usedTilesetUids(project);

  const built = new Map<number, { frames: Record<string, AtlasFrame>; image: CanvasImageSource; name: string }>();
  for (const tileset of project.tilesets) {
    if (tileset.relPath === null)
      continue;
    const image = Object.hasOwn(images, tileset.relPath) ? images[tileset.relPath] : undefined;
    if (image === undefined) {
      if (used.has(tileset.uid))
        throw new Error(`buildLdtkAtlas: tileset '${tileset.identifier}' needs the image '${tileset.relPath}', but images has no entry for that path.`);
      continue;
    }
    built.set(tileset.uid, { name: tileset.identifier, frames: sliceTileset(tileset), image });
  }

  for (const rect of collectRects(project)) {
    const atlas = built.get(rect.tilesetUid);
    if (atlas !== undefined)
      atlas.frames[rectFrameName(rect)] = { h: rect.h, w: rect.w, x: rect.x, y: rect.y };
  }

  for (const { name, frames, image } of built.values())
    registry.add(name, image, frames);
  return registry;
}

/**
 * The atlas and frame name to draw a tileset rectangle with: an entity's
 * `tile`, an enum icon, an IntGrid value tile or a `Tile` field value, as
 * `{ atlas, frame }` for a `sprite` renderable. {@link buildLdtkAtlas}
 * registers that frame when the rectangle comes from the definitions or from a
 * loaded level; for any other rectangle the frame is named but not registered.
 *
 * @throws When the project has no tileset with the rectangle's `tilesetUid`.
 */
export function ldtkTileSprite(project: LdtkProject, rect: LdtkTileRect): LdtkTileSprite {
  const tileset = project.tilesets.find(candidate => candidate.uid === rect.tilesetUid);
  if (tileset === undefined)
    throw new Error(`ldtkTileSprite: the project has no tileset with uid ${rect.tilesetUid}.`);
  return { atlas: tileset.identifier, frame: rectFrameName(rect) };
}
