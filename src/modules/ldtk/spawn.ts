import type { EcsWorld, EntityId } from '#index';
import type { LdtkEntity, LdtkEntityRef, LdtkLayer, LdtkLevel, LdtkProject, LdtkTile, LdtkTileset } from './ldtk';

import { OpacityDef, RenderableDef, RenderOrderDef } from '#modules/render-canvas2d/index';
import { PositionDef } from '#modules/transform/index';

/** What an {@link LdtkEntityHandler} is told about the entity's surroundings. */
export interface LdtkEntityContext {
  /** The layer holding the entity. */
  layer: LdtkLayer;
  /** Index of that layer in `level.layers` (bottom-most is 0). */
  layerIndex: number;
  /** The level being spawned. */
  level: LdtkLevel;
  /**
   * The ECS entity spawned in this call for an entity iid or an
   * {@link LdtkEntityRef} (as an `EntityRef` field holds it), or `undefined`
   * when that entity is not part of this call.
   */
  resolve: (ref: LdtkEntityRef | string) => EntityId | undefined;
}

/** Called for each entity instance of one identifier, once every entity of the call exists. */
export type LdtkEntityHandler = (id: EntityId, entity: LdtkEntity, ctx: LdtkEntityContext) => void;

/** Options for {@link spawnLdtkLevel}. */
export interface SpawnLdtkLevelOptions {
  /**
   * Handlers by entity identifier (`Player`, `Chest`, …). Each runs after the
   * entity has its `PositionDef` and after every entity of the call has been
   * created, so it can {@link LdtkEntityContext.resolve} a reference to one
   * created later. An entity without a handler keeps only its `PositionDef`.
   */
  entities?: Record<string, LdtkEntityHandler>;
  /** The level to spawn; its layers must be loaded. */
  level: LdtkLevel;
  /** Where the level's top-left corner goes, in world pixels. Defaults to the level's world position. */
  origin?: { x: number; y: number };
  /** The project the level belongs to; its tilesets give each layer's atlas and tile size. */
  project: LdtkProject;
  /**
   * World to spawn into. Needs `PositionDef`, `RenderableDef` and
   * `RenderOrderDef` registered, and `OpacityDef` when a tile is translucent.
   */
  world: EcsWorld;
  /**
   * Called for each spawned tile entity after its components are written, to
   * add more (collision tags, animation, …).
   *
   * @param id The new entity.
   * @param tile The LDtk tile it draws.
   * @param layer The tile's layer.
   * @param layerIndex Index of that layer in `level.layers` (bottom-most is 0).
   */
  onTile?: (id: EntityId, tile: LdtkTile, layer: LdtkLayer, layerIndex: number) => void;
}

/** What {@link spawnLdtkLevel} created. */
export interface SpawnLdtkLevelResult {
  /** The ECS entity of each spawned LDtk entity, by its iid. */
  ids: Map<string, EntityId>;
  /** The number of tile entities spawned. */
  tiles: number;
}

interface TileLayerPlan {
  layer: LdtkLayer;
  layerIndex: number;
  tileset: LdtkTileset;
}

/** Resolves the tileset of every visible layer that places tiles, before anything is spawned. */
function planTileLayers(project: LdtkProject, level: LdtkLevel, layers: LdtkLayer[]): TileLayerPlan[] {
  const plans: TileLayerPlan[] = [];
  layers.forEach((layer, layerIndex) => {
    if (!layer.visible || layer.tiles.length === 0)
      return;
    const where = `layer '${layer.identifier}' of level '${level.identifier}'`;
    if (layer.tilesetUid === null)
      throw new Error(`spawnLdtkLevel: ${where} places tiles but has no tileset.`);
    const tileset = project.tilesets.find(candidate => candidate.uid === layer.tilesetUid);
    if (tileset === undefined)
      throw new Error(`spawnLdtkLevel: ${where} uses tileset uid ${layer.tilesetUid}, which the project does not define.`);
    plans.push({ layer, layerIndex, tileset });
  });
  return plans;
}

/**
 * Spawns one level into the world: a sprite entity for each tile of every
 * visible layer, and an entity for each entity instance of every layer, visible
 * or not.
 *
 * A tile entity gets `PositionDef` at origin + layer offset + the tile's pixel
 * position (its top-left corner), `RenderableDef` (a `top-left` sprite of the
 * tileset's atlas, sized to its tile grid, flipped as the tile is) and
 * `RenderOrderDef` equal to the layer's index in `level.layers`, so upper
 * layers draw on top. It also gets `OpacityDef` when the tile's alpha times the
 * layer's opacity is below 1.
 *
 * An LDtk entity gets `PositionDef` at origin + layer offset + its pivot point,
 * then its handler runs. No component records an LDtk identifier or iid: a
 * handler adds the tags and data it needs, and `ids` maps iids to entities.
 *
 * The level background, entity tiles and parallax are not drawn. One entity is
 * spawned per tile, with the cost that implies on a large level.
 *
 * @returns The entity of each LDtk entity by iid, and the number of tiles.
 * @throws Before spawning anything, when the level's layers are not loaded
 * (`layers` is `null`), a layer places tiles with no known tileset, or a tile is
 * translucent and `OpacityDef` is not registered in the world.
 */
export function spawnLdtkLevel(options: SpawnLdtkLevelOptions): SpawnLdtkLevelResult {
  const { entities: handlers = {}, level, onTile, project, world } = options;
  const layers = level.layers;
  if (layers === null)
    throw new Error(`spawnLdtkLevel: level '${level.identifier}' has no layers loaded (pass its file in options.levels of parseLdtk, or call parseLdtkLevel).`);
  const originX = options.origin?.x ?? level.worldX;
  const originY = options.origin?.y ?? level.worldY;

  const plans = planTileLayers(project, level, layers);
  const translucent = plans.find(({ layer }) => layer.tiles.some(tile => tile.alpha * layer.opacity < 1));
  const opacities = world.getStoreByName(OpacityDef.name) === undefined ? undefined : world.getStore(OpacityDef);
  if (translucent !== undefined && opacities === undefined)
    throw new Error(`spawnLdtkLevel: layer '${translucent.layer.identifier}' has translucent tiles, which need OpacityDef (component "${OpacityDef.name}") registered in the world.`);

  const positions = world.getStore(PositionDef);
  const renderables = world.getStore(RenderableDef);
  const orders = world.getStore(RenderOrderDef);

  let tiles = 0;
  for (const { layer, layerIndex, tileset } of plans) {
    const x = originX + layer.offsetX;
    const y = originY + layer.offsetY;
    for (const tile of layer.tiles) {
      const id = world.createEntity();
      positions.set(id, { x: x + tile.x, y: y + tile.y });
      renderables.set(id, {
        anchor: 'top-left',
        atlas: tileset.identifier,
        dh: tileset.gridSize,
        dw: tileset.gridSize,
        frame: String(tile.tileId),
        kind: 'sprite',
        ...(tile.flipX ? { flipH: true } : {}),
        ...(tile.flipY ? { flipV: true } : {}),
      });
      orders.set(id, { value: layerIndex });
      const alpha = tile.alpha * layer.opacity;
      if (alpha < 1)
        opacities!.set(id, { value: alpha });
      onTile?.(id, tile, layer, layerIndex);
      tiles++;
    }
  }

  const ids = new Map<string, EntityId>();
  const spawned: { entity: LdtkEntity; id: EntityId; layer: LdtkLayer; layerIndex: number }[] = [];
  layers.forEach((layer, layerIndex) => {
    for (const entity of layer.entities) {
      const id = world.createEntity();
      positions.set(id, { x: originX + layer.offsetX + entity.x, y: originY + layer.offsetY + entity.y });
      ids.set(entity.iid, id);
      spawned.push({ id, entity, layer, layerIndex });
    }
  });

  const resolve = (ref: LdtkEntityRef | string): EntityId | undefined =>
    ids.get(typeof ref === 'string' ? ref : ref.entityIid);
  for (const { id, entity, layer, layerIndex } of spawned) {
    const handler = Object.hasOwn(handlers, entity.identifier) ? handlers[entity.identifier] : undefined;
    handler?.(id, entity, { layer, layerIndex, level, resolve });
  }

  return { ids, tiles };
}
