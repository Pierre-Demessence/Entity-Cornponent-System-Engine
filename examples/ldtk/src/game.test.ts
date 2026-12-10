import type { Game, Step } from './game';

import { Key } from '@pierre/ecs/modules/input';
import { parseLdtk } from '@pierre/ecs/modules/ldtk';
import { PositionDef } from '@pierre/ecs/modules/transform';
import { describe, expect, it } from 'vitest';

import ldtkText from './dungeon.ldtk?raw';
import { createGame, fitCamera, GridPosDef, hudLine, KEY_BINDINGS, moveHero, STEPS, TILE } from './game';

/** The real level file, loaded as the page loads it. */
function load(): Game {
  return createGame(parseLdtk(ldtkText), 'Dungeon');
}

/** Presses each step in turn, like key presses; returns the results. */
function walk(game: Game, ...steps: [Step, number][]): boolean[] {
  return steps.flatMap(([step, count]) =>
    Array.from({ length: count }, () => moveHero(game, ...STEPS[step])));
}

const cell = (game: Game): { x: number; y: number } => game.world.getStore(GridPosDef).get(game.heroId)!;

describe('the controls', () => {
  it('moves one cell per key, with the arrows and WASD', () => {
    expect(STEPS).toEqual({ down: [0, 1], left: [-1, 0], right: [1, 0], up: [0, -1] });
    expect(KEY_BINDINGS.up).toEqual([Key.ArrowUp, Key.KeyW]);
    expect(KEY_BINDINGS.down).toEqual([Key.ArrowDown, Key.KeyS]);
    expect(KEY_BINDINGS.left).toEqual([Key.ArrowLeft, Key.KeyA]);
    expect(KEY_BINDINGS.right).toEqual([Key.ArrowRight, Key.KeyD]);
  });
});

describe('the level', () => {
  it('names a tileset image that exists, relative to the level file', () => {
    const relPath = parseLdtk(ldtkText).tilesets[0]!.relPath!;
    // Vite lists the files under the pattern with paths relative to this folder, as the level file writes them.
    const images = Object.keys(import.meta.glob('../../assets/kenney_tiny-dungeon/Tilemap/*.png'));
    expect(images).toContain(relPath);
  });

  it('spawns a sprite per tile and the hero from the Player entity', () => {
    const game = load();
    // 24 x 16 floor and wall tiles on Floor, three on Decor.
    expect(game.tiles).toBe(24 * 16 + 3);
    expect(game.title).toBe('Tiny Dungeon');
    expect(cell(game)).toEqual({ x: 3, y: 6 });
    expect(game.world.getStore(PositionDef).get(game.heroId)).toEqual({ x: 3 * TILE, y: 6 * TILE });
  });

  it('shows the title and then the latest message on one line', () => {
    const game = load();
    expect(hudLine(game)).toBe('Tiny Dungeon · Arrows or WASD to move.');
  });

  it('is fitted by a camera that shows all of it', () => {
    const game = load();
    const cam = fitCamera(game.level, 384, 256);
    expect(cam).toMatchObject({ x: 192, y: 128, zoom: 1 });
    expect(fitCamera(game.level, 192, 256)).toMatchObject({ zoom: 0.5 });
  });
});

describe('moving', () => {
  it('steps one cell per press and moves the hero sprite with it', () => {
    const game = load();
    expect(walk(game, ['right', 2], ['down', 1])).toEqual([true, true, true]);
    expect(cell(game)).toEqual({ x: 5, y: 7 });
    expect(game.world.getStore(PositionDef).get(game.heroId)).toEqual({ x: 5 * TILE, y: 7 * TILE });
  });

  it('is stopped by the outer wall', () => {
    const game = load();
    expect(walk(game, ['left', 3])).toEqual([true, true, false]);
    expect(cell(game)).toEqual({ x: 1, y: 6 });
    walk(game, ['up', 5]);
    expect(cell(game)).toEqual({ x: 1, y: 1 });
  });

  it('is stopped by an IntGrid wall inside a room', () => {
    const game = load();
    // The pillar at (9, 8): the row above it is open, the cell is not.
    expect(walk(game, ['right', 6], ['down', 2])).toEqual([true, true, true, true, true, true, true, false]);
    expect(cell(game)).toEqual({ x: 9, y: 7 });
    expect(game.walls.intGrid![8 * game.walls.cWidth + 9]).toBe(1);
  });
});

describe('chests', () => {
  it('show their loot when walked into, and stay shut to the hero', () => {
    const game = load();
    // Down the middle room to the chest at (10, 10), approached from the right.
    walk(game, ['right', 8], ['down', 4]);
    expect(cell(game)).toEqual({ x: 11, y: 10 });
    expect(moveHero(game, -1, 0)).toBe(false);
    expect(cell(game)).toEqual({ x: 11, y: 10 });
    expect(hudLine(game)).toBe('Tiny Dungeon · Chest: Sword');
  });

  it('each show their own loot', () => {
    const game = load();
    // The chest at (20, 3), through the doorway on row 6, approached from the left.
    walk(game, ['right', 16], ['up', 3]);
    expect(cell(game)).toEqual({ x: 19, y: 3 });
    expect(walk(game, ['right', 1])).toEqual([false]);
    expect(game.message).toBe('Chest: Potion');
  });
});

describe('signs', () => {
  it('show their text when the hero stands on them', () => {
    const game = load();
    walk(game, ['right', 8], ['up', 2]);
    expect(game.message).toBe('Arrows or WASD to move.');
    walk(game, ['up', 1]);
    expect(cell(game)).toEqual({ x: 11, y: 3 });
    expect(game.message).toBe('Portals link the rooms.');
  });
});

describe('portals', () => {
  it('carry the hero to the portal their target field points at, and back', () => {
    const game = load();
    walk(game, ['up', 2]);
    expect(cell(game)).toEqual({ x: 3, y: 4 });
    walk(game, ['left', 1]);
    expect(cell(game)).toEqual({ x: 21, y: 11 });
    expect(game.world.getStore(PositionDef).get(game.heroId)).toEqual({ x: 21 * TILE, y: 11 * TILE });
    expect(game.message).toBe('Through the portal.');

    // Arriving does not trigger the exit portal; stepping off and on again does.
    walk(game, ['right', 1], ['left', 1]);
    expect(cell(game)).toEqual({ x: 2, y: 4 });
  });
});
