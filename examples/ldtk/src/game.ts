import type { EntityId, TagDef } from '@pierre/ecs';
import type { Camera } from '@pierre/ecs/modules/camera';
import type { KeyboardCode } from '@pierre/ecs/modules/input';
import type { LdtkEntity, LdtkLayer, LdtkLevel, LdtkProject } from '@pierre/ecs/modules/ldtk';

import { asEntityId, EcsWorld, simpleComponent } from '@pierre/ecs';
import { makeCamera } from '@pierre/ecs/modules/camera';
import { Key } from '@pierre/ecs/modules/input';
import { findLdtkLayer, findLdtkLevel, ldtkField, ldtkIntGridAt, ldtkTileSprite, spawnLdtkLevel } from '@pierre/ecs/modules/ldtk';
import { RenderableDef, RenderOrderDef } from '@pierre/ecs/modules/render-canvas2d';
import { PositionDef } from '@pierre/ecs/modules/transform';

/** Pixels per cell: the tile grid of the level and of the Tiny Dungeon sheet. */
export const TILE = 16;

// The level's tile layers draw at 0..2 (bottom-first index); entity sprites go above.
const ENTITY_ORDER = 10;
const HERO_ORDER = 11;

/** The four moves the hero can make. */
export type Step = 'down' | 'left' | 'right' | 'up';

/** The cell offset of each move. */
export const STEPS: Record<Step, readonly [number, number]> = {
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
};

/** The keys that make each move: arrows and WASD. */
export const KEY_BINDINGS: Record<Step, KeyboardCode[]> = {
  down: [Key.ArrowDown, Key.KeyS],
  left: [Key.ArrowLeft, Key.KeyA],
  right: [Key.ArrowRight, Key.KeyD],
  up: [Key.ArrowUp, Key.KeyW],
};

export interface GridPos { x: number; y: number }
/** The cell an entity stands on; `PositionDef` is derived from it. */
export const GridPosDef = simpleComponent<GridPos>('gridPos', { x: 'i32', y: 'i32' });

/** What a chest holds: the name of the Item enum value set in the editor. */
export const LootDef = simpleComponent<{ item: string }>('loot', { item: 'string' });

/** The text of a sign. */
export const NoteDef = simpleComponent<{ text: string }>('note', { text: 'string' });

/** Where a portal leads: the id of the portal entity its `target` field points at. */
export const PortalDef = simpleComponent<{ target: number }>('portal', { target: 'number' });

export const HeroTag: TagDef = { name: 'hero' };
export const ChestTag: TagDef = { name: 'chest' };
export const SignTag: TagDef = { name: 'sign' };
export const PortalTag: TagDef = { name: 'portal' };

export interface Game {
  heroId: EntityId;
  level: LdtkLevel;
  /** Latest message for the HUD line. */
  message: string;
  /** Number of tile entities the level spawned. */
  tiles: number;
  /** The level's `title` field. */
  title: string;
  /** The IntGrid layer: any value other than 0 blocks. */
  walls: LdtkLayer;
  world: EcsWorld;
}

export function makeWorld(): EcsWorld {
  const world = new EcsWorld();
  for (const def of [PositionDef, RenderableDef, RenderOrderDef, GridPosDef, LootDef, NoteDef, PortalDef])
    world.registerComponent(def as Parameters<EcsWorld['registerComponent']>[0]);
  for (const tag of [HeroTag, ChestTag, SignTag, PortalTag])
    world.registerTag(tag);
  return world;
}

/** The level's entity as a sprite: the tile the editor shows for it, drawn above the tile layers. */
function drawEntity(world: EcsWorld, project: LdtkProject, id: EntityId, entity: LdtkEntity, order: number): void {
  if (entity.tile === null)
    return;
  const { atlas, frame } = ldtkTileSprite(project, entity.tile);
  world.getStore(RenderableDef).set(id, { anchor: 'top-left', atlas, dh: TILE, dw: TILE, frame, kind: 'sprite' });
  world.getStore(RenderOrderDef).set(id, { value: order });
}

/**
 * Spawns the level into a fresh world: its tiles as sprites, and each editor
 * entity as a tagged entity with the fields it carries as components. The
 * Player entity is the hero.
 */
export function createGame(project: LdtkProject, levelId: string): Game {
  const level = findLdtkLevel(project, levelId);
  if (level === undefined)
    throw new Error(`ldtk example: no level '${levelId}'`);
  const walls = findLdtkLayer(level, 'Walls');
  if (walls === undefined)
    throw new Error(`ldtk example: level '${levelId}' has no 'Walls' layer`);

  const world = makeWorld();
  const cells = world.getStore(GridPosDef);
  const positions = world.getStore(PositionDef);
  let heroId: EntityId | undefined;

  const place = (id: EntityId, entity: LdtkEntity): void => {
    cells.set(id, { x: entity.cx, y: entity.cy });
    positions.set(id, { x: entity.cx * TILE, y: entity.cy * TILE });
  };

  const { tiles } = spawnLdtkLevel({
    level,
    project,
    world,
    entities: {
      Chest: (id, entity) => {
        place(id, entity);
        world.getTag(ChestTag).add(id);
        world.getStore(LootDef).set(id, { item: ldtkField(entity.fields, 'loot', 'Enum') ?? 'nothing' });
        drawEntity(world, project, id, entity, ENTITY_ORDER);
      },
      Player: (id, entity) => {
        place(id, entity);
        world.getTag(HeroTag).add(id);
        heroId = id;
        drawEntity(world, project, id, entity, HERO_ORDER);
      },
      Portal: (id, entity, ctx) => {
        place(id, entity);
        world.getTag(PortalTag).add(id);
        const target = ldtkField(entity.fields, 'target', 'EntityRef');
        const destination = target === null ? undefined : ctx.resolve(target);
        if (destination !== undefined)
          world.getStore(PortalDef).set(id, { target: destination });
        drawEntity(world, project, id, entity, ENTITY_ORDER);
      },
      Sign: (id, entity) => {
        place(id, entity);
        world.getTag(SignTag).add(id);
        world.getStore(NoteDef).set(id, { text: ldtkField(entity.fields, 'text', 'String') ?? '' });
        drawEntity(world, project, id, entity, ENTITY_ORDER);
      },
    },
  });
  if (heroId === undefined)
    throw new Error(`ldtk example: level '${levelId}' has no Player entity`);

  return {
    heroId,
    level,
    message: 'Arrows or WASD to move.',
    tiles,
    title: ldtkField(level.fields, 'title', 'String') ?? level.identifier,
    walls,
    world,
  };
}

/** The entity of `tag` standing on a cell, if any. */
function entityAt(game: Game, tag: TagDef, x: number, y: number): EntityId | undefined {
  const cells = game.world.getStore(GridPosDef);
  for (const id of game.world.getTag(tag)) {
    const cell = cells.get(id)!;
    if (cell.x === x && cell.y === y)
      return id;
  }
  return undefined;
}

function setHeroCell(game: Game, x: number, y: number): void {
  game.world.getStore(GridPosDef).set(game.heroId, { x, y });
  game.world.getStore(PositionDef).set(game.heroId, { x: x * TILE, y: y * TILE });
}

/**
 * Steps the hero one cell. A wall (IntGrid value other than 0) or the edge of
 * the level blocks it; a chest blocks it too and shows its loot; a sign shows
 * its text; a portal carries the hero to the portal its `target` points at.
 * Returns whether the hero moved.
 */
export function moveHero(game: Game, dx: number, dy: number): boolean {
  const from = game.world.getStore(GridPosDef).get(game.heroId)!;
  const x = from.x + dx;
  const y = from.y + dy;
  if (x < 0 || y < 0 || x >= game.walls.cWidth || y >= game.walls.cHeight || ldtkIntGridAt(game.walls, x, y) !== 0)
    return false;

  const chest = entityAt(game, ChestTag, x, y);
  if (chest !== undefined) {
    game.message = `Chest: ${game.world.getStore(LootDef).get(chest)!.item}`;
    return false;
  }

  setHeroCell(game, x, y);
  const sign = entityAt(game, SignTag, x, y);
  if (sign !== undefined)
    game.message = game.world.getStore(NoteDef).get(sign)!.text;
  const portal = entityAt(game, PortalTag, x, y);
  const link = portal === undefined ? undefined : game.world.getStore(PortalDef).get(portal);
  if (link !== undefined) {
    const exit = game.world.getStore(GridPosDef).get(asEntityId(link.target, 'portal target'));
    if (exit !== undefined) {
      setHeroCell(game, exit.x, exit.y);
      game.message = 'Through the portal.';
    }
  }
  return true;
}

/** The one HUD line: the level title, then the latest message. */
export function hudLine(game: Game): string {
  return `${game.title} · ${game.message}`;
}

/** A camera centred on the level, zoomed so the whole level fits a `width × height` view. */
export function fitCamera(level: LdtkLevel, width: number, height: number): Camera {
  return makeCamera({
    viewportH: height,
    viewportW: width,
    x: level.pxWidth / 2,
    y: level.pxHeight / 2,
    zoom: Math.min(width / level.pxWidth, height / level.pxHeight),
  });
}
