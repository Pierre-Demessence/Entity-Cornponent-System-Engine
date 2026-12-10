import type { InputState } from '@pierre/ecs/modules/input';

import type { DataStreamOptions } from './data-streamer';
import type { GameState, MinecraftAction } from './game';

import { EventBus } from '@pierre/ecs';
import { makeCameraRigSystem } from '@pierre/ecs/modules/camera-3d';
import { raycastVoxels } from '@pierre/ecs/modules/voxel';
import { describe, expect, it, vi } from 'vitest';

import { Block } from './blocks';
import { CameraTag, ChunkTag, CooldownDef, GroundedDef, PlayerTag, Position3DDef, ready, Velocity3DDef } from './components';
import { updateView } from './frame';
import { JUMP_IMPULSE, makeWorld, playerLook, REACH, resetGame, respawn, setBlock, spawnHold, WALK_SPEED, WORLD_SEED } from './game';
import { interactSystem, movementSystem, streamingSystem } from './systems';
import { CHUNK, chunkOf, HEIGHT, pickableAt, surfaceY } from './voxels';
import { generateChunk } from './worldgen';

const generated = new Map<string, Uint8Array>();

/** `generateChunk` remembered across tests: every test streams the same chunks, and each costs a few ms. */
function cachedChunk(cx: number, cz: number): Uint8Array {
  const key = `${cx},${cz}`;
  let cells = generated.get(key);
  if (!cells) {
    cells = generateChunk(cx, cz, WORLD_SEED);
    generated.set(key, cells);
  }
  return cells;
}

/** A state whose world has streamed nothing yet: the player is held above the spawn column. */
function makeFreshState(options: Partial<DataStreamOptions> = {}): GameState {
  const state = {
    cameraId: null,
    dtMs: 1000 / 60,
    events: new EventBus(),
    home: null,
    input: undefined,
    look: { locked: false },
    playerId: null,
    selected: 0,
    spawning: true,
    target: null,
    world: makeWorld({ generate: cachedChunk, loadRadius: 64, unloadRadius: 64, ...options }),
  } as unknown as GameState;
  resetGame(state);
  return state;
}

/** Stream until nothing more loads: every chunk within the load radius of the player is loaded and the player is placed. */
function settle(state: GameState): void {
  let loaded = -1;
  while (state.world.dataStreamer.loadedCount !== loaded) {
    loaded = state.world.dataStreamer.loadedCount;
    streamingSystem.run(state);
  }
}

function makeState(options: Partial<DataStreamOptions> = {}): GameState {
  const state = makeFreshState(options);
  settle(state);
  return state;
}

/** The grid's version of the chunk at chunk coordinates `(cx, cz)`. */
function version(state: GameState, cx: number, cz: number): number | undefined {
  return state.world.grid.getChunk(cx, 0, cz)?.version;
}

/**
 * A flat stone floor at y = 30 over `x, z` in `[8, 24)` with open air above it,
 * and the player standing on it at its centre. Away from the terrain, so a
 * test controls every block around the player.
 */
function standOnPlatform(state: GameState): { floorTop: number; x: number; z: number } {
  const grid = state.world.grid;
  grid.fill({ x: 8, y: 30, z: 8 }, { x: 16, y: 1, z: 16 }, Block.Stone);
  grid.fill({ x: 8, y: 31, z: 8 }, { x: 16, y: 10, z: 16 }, Block.Air);
  const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
  const vel = state.world.getStore(Velocity3DDef).get(state.playerId!)!;
  Object.assign(pos, { x: 16, y: 31 + 0.9, z: 16 });
  Object.assign(vel, { vx: 0, vy: 0, vz: 0 });
  return { floorTop: 31, x: 16, z: 16 };
}

/** The state set up to act: pointer locked, `action` held, a clear patch of sky near (10, 40, 10). */
function actingState(action: MinecraftAction): { placed: number[]; state: GameState } {
  const state = makeState();
  state.look = { locked: true };
  state.input = { isDown: (a: MinecraftAction) => a === action } as unknown as InputState<MinecraftAction>;
  state.world.grid.fill({ x: 8, y: 36, z: 8 }, { x: 6, y: 10, z: 6 }, Block.Air);
  const placed: number[] = [];
  state.events.on('BlockPlaced', e => placed.push(e.block));
  return { placed, state };
}

function aim(state: GameState, origin: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }): void {
  const { grid, hasData } = state.world;
  state.target = raycastVoxels((x, y, z) => pickableAt(grid, hasData, x, y, z), origin, dir, REACH);
}

describe('resetGame', () => {
  it('starts with no chunk, a player and a camera, then gives each loaded data chunk one chunk entity', () => {
    const state = makeFreshState();
    expect(state.world.chunkEntities.size).toBe(0);
    expect(state.world.getTag(PlayerTag).size).toBe(1);
    expect(state.world.getTag(CameraTag).size).toBe(1);
    settle(state);
    expect(state.world.dataStreamer.loadedCount).toBeGreaterThan(0);
    expect(state.world.chunkEntities.size).toBe(state.world.dataStreamer.loadedCount);
    expect(state.world.getTag(ChunkTag).size).toBe(state.world.chunkEntities.size);
  });

  it('regenerates the same terrain after a reset', () => {
    const state = makeState();
    const box = { min: { x: 0, y: 0, z: 0 }, size: { x: CHUNK * 6, y: HEIGHT, z: CHUNK * 6 } };
    const before = state.world.grid.readRegion(box.min, box.size);
    setBlock(state.world, 20, 20, 20, Block.Planks);
    resetGame(state);
    expect(state.world.dataStreamer.loadedCount).toBe(0);
    expect(state.world.grid.chunkCount).toBe(0);
    settle(state);
    expect(state.world.grid.readRegion(box.min, box.size)).toEqual(before);
  });

  it('holds the player still above the spawn column until its chunk loads, then stands them on its surface and sets the home', () => {
    const state = makeFreshState();
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    expect(state.spawning).toBe(true);
    expect(state.home).toBeNull();
    expect(pos).toEqual(spawnHold());
    for (let i = 0; i < 60; i++)
      movementSystem.run(state);
    expect(pos).toEqual(spawnHold());

    streamingSystem.run(state);
    expect(state.world.hasData(chunkOf(pos.x), chunkOf(pos.z))).toBe(true);
    expect(state.spawning).toBe(false);
    expect(pos.x).toBeCloseTo(48.5, 6);
    expect(pos.z).toBeCloseTo(48.5, 6);
    expect(pos.y).toBeCloseTo(surfaceY(state.world.grid, 48, 48) + 0.95, 6);
    expect(state.home).toEqual({ x: pos.x, y: pos.y + 6, z: pos.z });
  });

  it('keeps holding the player while the spawn chunk has no data', () => {
    const state = makeFreshState({
      generate: () => {
        throw new Error('no terrain yet');
      },
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    streamingSystem.run(state);
    log.mockRestore();
    expect(state.world.dataStreamer.status(3, 0, 3)).toBe('failed');
    expect(state.spawning).toBe(true);
    expect(state.home).toBeNull();
  });

  it('hides the home and holds the player again after a reset, until the spawn chunk reloads', () => {
    const state = makeState();
    expect(state.home).not.toBeNull();
    resetGame(state);
    expect(state.home).toBeNull();
    expect(state.spawning).toBe(true);
    expect(state.world.hasData(3, 3)).toBe(false);
    settle(state);
    expect(state.spawning).toBe(false);
    expect(state.home).not.toBeNull();
  });

  it('holds the player at spawn after a respawn and keeps the home', () => {
    const state = makeState();
    const home = state.home;
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    Object.assign(pos, { x: 200, y: -20, z: 200 });
    respawn(state);
    expect(state.spawning).toBe(true);
    expect(pos).toEqual(spawnHold());
    settle(state);
    expect(state.spawning).toBe(false);
    expect(pos.y).toBeCloseTo(surfaceY(state.world.grid, 48, 48) + 0.95, 6);
    expect(state.home).toBe(home);
  });
});

describe('streamingSystem', () => {
  it('loads data ahead of the player and unloads it behind, keeping both counts bounded over a 30-chunk walk', () => {
    const state = makeState({ loadRadius: 40, unloadRadius: 56 });
    const { dataStreamer, grid } = state.world;
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    expect(dataStreamer.status(3, 0, 3)).toBe('loaded');
    let peak = 0;
    for (let step = 0; step < 30; step++) {
      pos.x += CHUNK;
      settle(state);
      expect(state.world.hasData(chunkOf(pos.x), chunkOf(pos.z))).toBe(true);
      expect(state.world.hasData(chunkOf(pos.x) + 2, chunkOf(pos.z))).toBe(true);
      peak = Math.max(peak, dataStreamer.loadedCount);
      expect(state.world.chunkEntities.size).toBe(dataStreamer.loadedCount);
    }
    expect(peak).toBeLessThanOrEqual(81);
    expect(grid.chunkCount).toBeLessThanOrEqual(81);
    expect(dataStreamer.status(3, 0, 3)).toBe('unloaded');
    expect(grid.hasChunk(3, 0, 3)).toBe(false);
    expect(state.world.getTag(ChunkTag).size).toBe(dataStreamer.loadedCount);
  });

  it('unloads a data chunk at once together with its grid chunk and entity, and loads it again while the player is near', () => {
    const state = makeState();
    const { chunkEntities, dataStreamer, grid } = state.world;
    const count = dataStreamer.loadedCount;
    dataStreamer.unload(2, 0, 2);
    expect(state.world.hasData(2, 2)).toBe(false);
    expect(grid.hasChunk(2, 0, 2)).toBe(false);
    expect(chunkEntities.has('2,2')).toBe(false);
    expect(chunkEntities.size).toBe(count - 1);
    settle(state);
    expect(state.world.hasData(2, 2)).toBe(true);
    expect(chunkEntities.size).toBe(count);
  });
});

describe('movementSystem', () => {
  it('drops the player onto the terrain and keeps them above it', () => {
    const state = makeState();
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    const placedY = pos.y;
    pos.y += 6;
    for (let i = 0; i < 120; i++)
      movementSystem.run(state);
    expect(state.world.getStore(GroundedDef).get(state.playerId!)!.onGround).toBe(true);
    expect(pos.y).toBeGreaterThan(surfaceY(state.world.grid, Math.floor(pos.x), Math.floor(pos.z)));
    expect(pos.y).toBeLessThanOrEqual(placedY + 0.01);
  });

  it('stops at a chunk without loaded data as at a wall', () => {
    const state = makeState();
    standOnPlatform(state);
    state.world.dataStreamer.unload(1, 0, 0); // x 16..31, z 0..15
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    const vel = state.world.getStore(Velocity3DDef).get(state.playerId!)!;
    Object.assign(pos, { x: 12, z: 12 });
    for (let i = 0; i < 90; i++) {
      vel.vx = WALK_SPEED;
      movementSystem.run(state);
    }
    expect(pos.x).toBeCloseTo(16 - 0.3, 4);
    expect(vel.vx).toBe(0);
  });

  it('stays on a floor, grounded every tick, without sinking or bouncing', () => {
    const state = makeState();
    const { floorTop } = standOnPlatform(state);
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    const grounded = state.world.getStore(GroundedDef).get(state.playerId!)!;
    for (let i = 0; i < 120; i++) {
      movementSystem.run(state);
      expect(grounded.onGround).toBe(true);
      expect(pos.y).toBeCloseTo(floorTop + 0.9, 6);
    }
  });

  it('walks along the floor', () => {
    const state = makeState();
    const { floorTop, x } = standOnPlatform(state);
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    const vel = state.world.getStore(Velocity3DDef).get(state.playerId!)!;
    for (let i = 0; i < 30; i++) {
      vel.vx = WALK_SPEED;
      movementSystem.run(state);
    }
    expect(pos.x).toBeCloseTo(x + WALK_SPEED * 0.5, 4);
    expect(pos.y).toBeCloseTo(floorTop + 0.9, 6);
    expect(state.world.getStore(GroundedDef).get(state.playerId!)!.onGround).toBe(true);
  });

  it('stops at a wall and loses the speed into it', () => {
    const state = makeState();
    standOnPlatform(state);
    state.world.grid.fill({ x: 20, y: 31, z: 8 }, { x: 1, y: 3, z: 16 }, Block.Stone);
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    const vel = state.world.getStore(Velocity3DDef).get(state.playerId!)!;
    for (let i = 0; i < 90; i++) {
      vel.vx = WALK_SPEED;
      movementSystem.run(state);
    }
    expect(pos.x).toBeCloseTo(20 - 0.3, 4);
    expect(vel.vx).toBe(0);
  });

  it('jumps, rises, falls and is grounded again on the floor it left', () => {
    const state = makeState();
    const { floorTop } = standOnPlatform(state);
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    const vel = state.world.getStore(Velocity3DDef).get(state.playerId!)!;
    const grounded = state.world.getStore(GroundedDef).get(state.playerId!)!;
    movementSystem.run(state);
    expect(grounded.onGround).toBe(true);

    vel.vy = JUMP_IMPULSE;
    movementSystem.run(state);
    expect(grounded.onGround).toBe(false);
    let apex = pos.y;
    for (let i = 0; i < 120 && !grounded.onGround; i++) {
      movementSystem.run(state);
      apex = Math.max(apex, pos.y);
    }
    expect(apex).toBeGreaterThan(floorTop + 0.9 + 1);
    expect(grounded.onGround).toBe(true);
    expect(pos.y).toBeCloseTo(floorTop + 0.9, 6);
  });

  // Regression: with the wall gone, the floor cell beside it is still diagonal to the feet; it must not hold the player back.
  it.each([
    { dir: 1, stopX: 20 - 0.3, wallX: 20 },
    { dir: -1, stopX: 12 + 0.3, wallX: 11 },
  ])('walks on once a wall stopping it (direction $dir) is removed', ({ dir, stopX, wallX }) => {
    const state = makeState();
    const { floorTop } = standOnPlatform(state);
    for (let y = 31; y <= 33; y++) {
      for (let z = 8; z < 24; z++)
        setBlock(state.world, wallX, y, z, Block.Stone);
    }
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    const vel = state.world.getStore(Velocity3DDef).get(state.playerId!)!;
    const grounded = state.world.getStore(GroundedDef).get(state.playerId!)!;
    const push = (ticks: number): void => {
      for (let i = 0; i < ticks; i++) {
        vel.vx = dir * WALK_SPEED;
        movementSystem.run(state);
      }
    };

    push(90);
    expect(pos.x).toBeCloseTo(stopX, 4);
    expect(vel.vx).toBe(0);
    push(10);
    expect(pos.x).toBeCloseTo(stopX, 4);

    for (let y = 31; y <= 33; y++) {
      for (let z = 8; z < 24; z++)
        setBlock(state.world, wallX, y, z, Block.Air);
    }
    for (let i = 0; i < 40; i++) {
      const before = pos.x;
      push(1);
      expect((pos.x - before) * dir).toBeGreaterThan(0.05);
      expect(grounded.onGround).toBe(true);
      expect(pos.y).toBeCloseTo(floorTop + 0.9, 6);
    }
    expect(Math.abs(pos.x - stopX)).toBeCloseTo(WALK_SPEED * 40 / 60, 3);
  });

  it.each([
    { name: 'x', blocked: 'vx', free: 'vz', wall: { d: 16, w: 1, x: 20, z: 8 } },
    { name: 'z', blocked: 'vz', free: 'vx', wall: { d: 1, w: 16, x: 8, z: 20 } },
  ] as const)('keeps sliding along a wall on the $name axis: only the blocked axis stops', ({ blocked, free, wall }) => {
    const state = makeState();
    standOnPlatform(state);
    state.world.grid.fill({ x: wall.x, y: 31, z: wall.z }, { x: wall.w, y: 3, z: wall.d }, Block.Stone);
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    const vel = state.world.getStore(Velocity3DDef).get(state.playerId!)!;
    const grounded = state.world.getStore(GroundedDef).get(state.playerId!)!;
    vel.vx = WALK_SPEED;
    vel.vz = WALK_SPEED;
    const axisOf = { vx: 'x', vz: 'z' } as const;
    const stopAt = 20 - 0.3;
    for (let i = 0; i < 50; i++)
      movementSystem.run(state);
    expect(vel[blocked]).toBe(0);
    expect(pos[axisOf[blocked]]).toBeCloseTo(stopAt, 4);
    expect(vel[free]).toBe(WALK_SPEED);
    // The free axis was never held back: 50 ticks of full speed from the start.
    expect(pos[axisOf[free]]).toBeCloseTo(16 + WALK_SPEED * 50 / 60, 4);
    expect(grounded.onGround).toBe(true);
  });

  it('bumps its head on a ceiling and stops rising', () => {
    const state = makeState();
    standOnPlatform(state);
    state.world.grid.fill({ x: 8, y: 34, z: 8 }, { x: 16, y: 1, z: 16 }, Block.Stone);
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    const vel = state.world.getStore(Velocity3DDef).get(state.playerId!)!;
    vel.vy = JUMP_IMPULSE;
    for (let i = 0; i < 20; i++)
      movementSystem.run(state);
    expect(pos.y + 0.9).toBeLessThanOrEqual(34 + 1e-6);
    expect(vel.vy).toBeLessThanOrEqual(0);
  });
});

describe('setBlock', () => {
  it('remeshes the chunk holding the block and the neighbour across a border', () => {
    const state = makeState();
    const before = [version(state, 1, 1)!, version(state, 0, 1)!, version(state, 2, 1)!, version(state, 1, 0)!];
    setBlock(state.world, CHUNK, HEIGHT - 1, CHUNK + 4, Block.Stone); // west edge of chunk (1, 1)
    expect(version(state, 1, 1)).toBeGreaterThan(before[0]!);
    expect(version(state, 0, 1)).toBeGreaterThan(before[1]!);
    expect(version(state, 2, 1)).toBe(before[2]);
    expect(version(state, 1, 0)).toBe(before[3]);
    expect(state.world.grid.get(CHUNK, HEIGHT - 1, CHUNK + 4)).toBe(Block.Stone);
  });

  it('remeshes all four chunks around a block on a chunk corner', () => {
    const state = makeState();
    const around: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]];
    const outside: [number, number][] = [[2, 0], [2, 1], [2, 2], [0, 2], [1, 2]];
    const before = new Map([...around, ...outside].map(([cx, cz]) => [`${cx},${cz}`, version(state, cx, cz)]));
    setBlock(state.world, CHUNK, HEIGHT - 1, CHUNK, Block.Stone);
    for (const [cx, cz] of around)
      expect(version(state, cx, cz)).toBeGreaterThan(before.get(`${cx},${cz}`)!);
    for (const [cx, cz] of outside)
      expect(version(state, cx, cz)).toBe(before.get(`${cx},${cz}`));
  });

  it('remeshes only its own chunk for a block inside one', () => {
    const state = makeState();
    const before = new Map([[1, 1], [0, 1], [2, 1], [1, 0], [1, 2]].map(([cx, cz]) => [`${cx},${cz}`, version(state, cx!, cz!)]));
    setBlock(state.world, CHUNK + 8, HEIGHT - 1, CHUNK + 8, Block.Stone);
    expect(version(state, 1, 1)).toBeGreaterThan(before.get('1,1')!);
    for (const key of ['0,1', '2,1', '1,0', '1,2'])
      expect(version(state, ...(key.split(',').map(Number) as [number, number]))).toBe(before.get(key));
  });

  it('ignores a cell above or below the world and one in a chunk without loaded data', () => {
    const state = makeState();
    const count = state.world.grid.chunkCount;
    setBlock(state.world, 10, -1, 10, Block.Stone);
    setBlock(state.world, 10, HEIGHT, 10, Block.Stone);
    setBlock(state.world, -CHUNK * 20, 10, 10, Block.Stone);
    setBlock(state.world, CHUNK * 20, 10, 10, Block.Stone);
    expect(state.world.grid.chunkCount).toBe(count);
    expect(state.world.grid.get(10, -1, 10)).toBe(Block.Air);
    expect(state.world.grid.get(10, HEIGHT, 10)).toBe(Block.Air);
    expect(state.world.grid.get(-CHUNK * 20, 10, 10)).toBe(Block.Air);
  });

  it('edits a cell at negative coordinates once its chunk is loaded', () => {
    const state = makeState();
    setBlock(state.world, -1, 10, 10, Block.Stone);
    expect(state.world.grid.get(-1, 10, 10)).toBe(Block.Stone);
  });
});

describe('interactSystem', () => {
  it('places the selected block on the free cell in front of the struck face', () => {
    const { placed, state } = actingState('place');
    state.world.grid.set(10, 40, 10, Block.Stone);
    aim(state, { x: 10.5, y: 44.5, z: 10.5 }, { x: 0, y: -1, z: 0 });
    expect(state.target?.previous).toEqual({ x: 10, y: 41, z: 10 });
    interactSystem.run(state);
    state.events.flush();
    expect(state.world.grid.get(10, 41, 10)).toBe(Block.Grass);
    expect(state.world.grid.get(10, 40, 10)).toBe(Block.Stone);
    expect(placed).toEqual([Block.Grass]);
    expect(state.target).toBeNull();
  });

  it('places against the side face a horizontal ray strikes', () => {
    const { state } = actingState('place');
    state.world.grid.set(10, 40, 10, Block.Stone);
    aim(state, { x: 8.5, y: 40.5, z: 10.5 }, { x: 1, y: 0, z: 0 });
    interactSystem.run(state);
    expect(state.world.grid.get(9, 40, 10)).toBe(Block.Grass);
    expect(state.world.grid.get(11, 40, 10)).toBe(Block.Air);
  });

  it.each(['place', 'break'] as const)('does nothing on %s when the ray starts inside a block', (action) => {
    const { placed, state } = actingState(action);
    const broken: number[] = [];
    state.events.on('BlockBroken', e => broken.push(e.block));
    state.world.grid.set(10, 40, 10, Block.Stone);
    aim(state, { x: 10.5, y: 40.5, z: 10.5 }, { x: 0, y: 1, z: 0 });
    expect(state.target?.normal).toEqual({ x: 0, y: 0, z: 0 });
    const before = version(state, 0, 0);
    interactSystem.run(state);
    state.events.flush();
    expect(state.world.grid.get(10, 40, 10)).toBe(Block.Stone);
    expect(version(state, 0, 0)).toBe(before);
    expect(placed).toEqual([]);
    expect(broken).toEqual([]);
    expect(state.target).not.toBeNull();
    expect(ready(state.world.getStore(CooldownDef).get(state.playerId!)!)).toBe(true);
  });

  it('refuses a block that would overlap the player', () => {
    const { placed, state } = actingState('place');
    state.world.grid.set(10, 40, 10, Block.Stone);
    Object.assign(state.world.getStore(Position3DDef).get(state.playerId!)!, { x: 10.5, y: 41.9, z: 10.5 });
    aim(state, { x: 10.5, y: 44.5, z: 10.5 }, { x: 0, y: -1, z: 0 });
    interactSystem.run(state);
    state.events.flush();
    expect(state.world.grid.get(10, 41, 10)).toBe(Block.Air);
    expect(placed).toEqual([]);
  });

  it('refuses a block in a chunk without loaded data, which the crosshair sees as air', () => {
    const { placed, state } = actingState('place');
    state.world.grid.set(15, 40, 10, Block.Stone);
    state.world.dataStreamer.unload(1, 0, 0); // x 16..31, z 0..15
    aim(state, { x: 19.5, y: 40.5, z: 10.5 }, { x: -1, y: 0, z: 0 });
    expect(state.target?.cell).toEqual({ x: 15, y: 40, z: 10 });
    expect(state.target?.previous).toEqual({ x: 16, y: 40, z: 10 });
    interactSystem.run(state);
    expect(state.world.grid.hasChunk(1, 0, 0)).toBe(false);
    expect(state.world.grid.get(16, 40, 10)).toBe(Block.Air);
    expect(placed).toEqual([]);
  });

  it('refuses a block above the top of the world', () => {
    const { state } = actingState('place');
    state.world.grid.set(10, HEIGHT - 1, 10, Block.Stone);
    aim(state, { x: 10.5, y: HEIGHT + 2.5, z: 10.5 }, { x: 0, y: -1, z: 0 });
    expect(state.target?.cell).toEqual({ x: 10, y: HEIGHT - 1, z: 10 });
    interactSystem.run(state);
    expect(state.world.grid.get(10, HEIGHT, 10)).toBe(Block.Air);
  });

  it('breaks the targeted block and reports it', () => {
    const { state } = actingState('break');
    const broken: number[] = [];
    state.events.on('BlockBroken', e => broken.push(e.block));
    state.world.grid.set(10, 40, 10, Block.Dirt);
    aim(state, { x: 10.5, y: 44.5, z: 10.5 }, { x: 0, y: -1, z: 0 });
    interactSystem.run(state);
    state.events.flush();
    expect(state.world.grid.get(10, 40, 10)).toBe(Block.Air);
    expect(broken).toEqual([Block.Dirt]);
  });

  it('acts at most once per cooldown', () => {
    const { state } = actingState('place');
    state.world.grid.set(10, 40, 10, Block.Stone);
    aim(state, { x: 10.5, y: 44.5, z: 10.5 }, { x: 0, y: -1, z: 0 });
    interactSystem.run(state);
    expect(ready(state.world.getStore(CooldownDef).get(state.playerId!)!)).toBe(false);
    aim(state, { x: 10.5, y: 44.5, z: 10.5 }, { x: 0, y: -1, z: 0 });
    interactSystem.run(state);
    expect(state.world.grid.get(10, 42, 10)).toBe(Block.Air);
  });
});

describe('updateView', () => {
  it('culls chunks behind the camera and picks the block underfoot when looking down', () => {
    const state = makeState();
    for (let i = 0; i < 120; i++)
      movementSystem.run(state);
    const rig = makeCameraRigSystem({ cameraTag: CameraTag, targetTag: PlayerTag });
    const look = playerLook(state)!;
    look.yaw = 0;
    look.pitch = 0;
    rig.run(state);
    const visibleAhead = updateView(state);
    expect(visibleAhead).toBeGreaterThan(0);
    expect(visibleAhead).toBeLessThan(state.world.chunkEntities.size);

    look.pitch = -Math.PI / 2 + 0.05;
    rig.run(state);
    updateView(state);
    expect(state.target).not.toBeNull();
    expect(state.target!.previous.y).toBeGreaterThan(state.target!.cell.y);
    expect(state.target!.normal).toEqual({ x: 0, y: 1, z: 0 });
  });
});
