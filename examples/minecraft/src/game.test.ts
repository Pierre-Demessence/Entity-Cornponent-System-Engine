import type { InputState } from '@pierre/ecs/modules/input';

import type { GameState, MinecraftAction, WorldOptions } from './game';
import type { MeshData, TerrainJobs } from './terrain-jobs';

import { EventBus } from '@pierre/ecs';
import { makeCameraRigSystem } from '@pierre/ecs/modules/camera-3d';
import { raycastVoxels } from '@pierre/ecs/modules/voxel';
import { describe, expect, it, vi } from 'vitest';

import { Block } from './blocks';
import { CameraTag, ChunkDef, ChunkTag, CooldownDef, GroundedDef, PlayerTag, Position3DDef, ready, Velocity3DDef } from './components';
import { updateView } from './frame';
import { JUMP_IMPULSE, makeWorld, playerLook, REACH, resetGame, respawn, setBlock, spawnHold, WALK_SPEED, WORLD_SEED } from './game';
import { interactSystem, movementSystem, streamingSystem } from './systems';
import { meshChunk, meshCoarse } from './terrain-jobs';
import { CHUNK, chunkKey, chunkOf, HEIGHT, pickableAt, surfaceY } from './voxels';
import { generateChunk } from './worldgen';

const generated = new Map<string, Uint8Array>();

/** `generateChunk` remembered across tests: every test streams the same chunks, and each costs a few ms. */
function cachedChunk(cx: number, cz: number): Uint8Array {
  const key = chunkKey(cx, cz);
  let cells = generated.get(key);
  if (!cells) {
    cells = generateChunk(cx, cz, WORLD_SEED);
    generated.set(key, cells);
  }
  return cells;
}

/** The coarse job over the cached terrain. */
const coarseCached: TerrainJobs['coarse'] = (x, z, level, edits) => meshCoarse(x, z, level, edits, cachedChunk);

/** In-process jobs that answer at once, with the cached terrain, and note the column of every mesh job. */
interface RecordingJobs extends TerrainJobs {
  meshCalls: string[];
}

function recordingJobs(): RecordingJobs {
  const meshCalls: string[] = [];
  return {
    coarse: coarseCached,
    generate: cachedChunk,
    meshCalls,
    mesh: (cx, cz, padded) => {
      meshCalls.push(chunkKey(cx, cz));
      return meshChunk(cx, cz, padded);
    },
  };
}

/** The radii the tests stream with unless they say otherwise: a mesh radius plus a chunk diagonal fits inside the data radius. */
const SMALL = { data: { loadRadius: 64, unloadRadius: 64 }, mesh: { loadRadius: 24, unloadRadius: 24 } };
/** A radius that meshes the nine chunks (0..2 on both axes) around chunk (1, 1) the edit tests use. */
const WIDE = { data: { loadRadius: 80, unloadRadius: 80 }, mesh: { loadRadius: 48, unloadRadius: 48 } };

/** A state whose world has streamed nothing yet: the player is held above the spawn column. */
function makeFreshState(options: WorldOptions = {}): GameState {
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
    world: makeWorld({ jobs: { coarse: coarseCached, generate: cachedChunk, mesh: meshChunk }, ...SMALL, ...options }),
  } as unknown as GameState;
  resetGame(state);
  return state;
}

/** Run `ticks` streaming ticks. */
function tick(state: GameState, ticks = 1): void {
  for (let i = 0; i < ticks; i++)
    streamingSystem.run(state);
}

/** Stream until nothing more loads: every chunk within the load radii of the player is loaded and meshed and the player is placed. */
function settle(state: GameState): void {
  const { dataStreamer, meshStreamer } = state.world;
  let loaded = -1;
  while (dataStreamer.loadedCount + meshStreamer.loadedCount !== loaded) {
    loaded = dataStreamer.loadedCount + meshStreamer.loadedCount;
    tick(state);
  }
}

function makeState(options: WorldOptions = {}): GameState {
  const state = makeFreshState(options);
  settle(state);
  return state;
}

/** Mesh jobs that wait until `release`, to see a world between a job's start and its result. */
interface DeferredJobs extends RecordingJobs {
  /** Answers every mesh job asked so far and lets the promises settle. */
  release: () => Promise<void>;
}

function deferredJobs(): DeferredJobs {
  const recording = recordingJobs();
  let waiting: (() => void)[] = [];
  return {
    ...recording,
    mesh: (cx, cz, padded) => new Promise<MeshData>((resolve) => {
      recording.meshCalls.push(chunkKey(cx, cz));
      waiting.push(() => resolve(meshChunk(cx, cz, padded)));
    }),
    release: async () => {
      const answers = waiting;
      waiting = [];
      for (const answer of answers)
        answer();
      await new Promise(resolve => setTimeout(resolve, 0));
    },
  };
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
  it('starts with no chunk, a player and a camera, then gives each meshed chunk one chunk entity', () => {
    const state = makeFreshState();
    expect(state.world.chunkEntities.size).toBe(0);
    expect(state.world.getTag(PlayerTag).size).toBe(1);
    expect(state.world.getTag(CameraTag).size).toBe(1);
    settle(state);
    expect(state.world.dataStreamer.loadedCount).toBeGreaterThan(state.world.meshStreamer.loadedCount);
    expect(state.world.meshStreamer.loadedCount).toBeGreaterThan(0);
    expect(state.world.chunkEntities.size).toBe(state.world.meshStreamer.loadedCount);
    expect(state.world.getTag(ChunkTag).size).toBe(state.world.chunkEntities.size);
    for (const [coord] of state.world.meshStreamer.entries()) {
      const chunk = state.world.getStore(ChunkDef).get(state.world.chunkEntities.get(chunkKey(coord.x, coord.z))!)!;
      expect(chunk).toMatchObject({ cx: coord.x, cz: coord.z, mesh: 1 });
    }
  });

  it('unloads every mesh and data chunk and drops the mesh bookkeeping', () => {
    const state = makeState();
    expect(state.world.meshVersions.size).toBeGreaterThan(0);
    resetGame(state);
    expect(state.world.meshStreamer.loadedCount).toBe(0);
    expect(state.world.meshVersions.size).toBe(0);
    expect(state.world.chunkEntities.size).toBe(0);
    expect(state.world.getTag(ChunkTag).size).toBe(0);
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
      jobs: {
        coarse: coarseCached,
        mesh: meshChunk,
        generate: () => {
          throw new Error('no terrain yet');
        },
      },
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    streamingSystem.run(state);
    log.mockRestore();
    expect(state.world.dataStreamer.status(3, 0, 3)).toBe('failed');
    expect(state.world.meshStreamer.status(3, 0, 3)).toBe('waiting');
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
  it('loads and meshes ahead of the player and unloads behind, keeping both counts bounded over a 30-chunk walk', () => {
    const state = makeState({ data: { loadRadius: 64, unloadRadius: 80 }, mesh: { loadRadius: 32, unloadRadius: 48 } });
    const { dataStreamer, grid, meshStreamer } = state.world;
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    expect(dataStreamer.status(3, 0, 3)).toBe('loaded');
    expect(meshStreamer.status(3, 0, 3)).toBe('loaded');
    let peakData = 0;
    let peakMesh = 0;
    let bare = 0;
    for (let step = 0; step < 30; step++) {
      pos.x += CHUNK;
      let loaded = -1;
      while (dataStreamer.loadedCount + meshStreamer.loadedCount !== loaded) {
        loaded = dataStreamer.loadedCount + meshStreamer.loadedCount;
        tick(state);
        // Every meshed chunk has its eight neighbours' data, after every tick.
        for (const [coord] of meshStreamer.entries()) {
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!state.world.hasData(coord.x + dx, coord.z + dz))
                bare++;
            }
          }
        }
        peakData = Math.max(peakData, dataStreamer.loadedCount);
        peakMesh = Math.max(peakMesh, meshStreamer.loadedCount);
      }
      expect(meshStreamer.status(chunkOf(pos.x), 0, chunkOf(pos.z))).toBe('loaded');
      expect(meshStreamer.status(chunkOf(pos.x) + 2, 0, chunkOf(pos.z))).toBe('loaded');
      expect(state.world.chunkEntities.size).toBe(meshStreamer.loadedCount);
    }
    expect(bare).toBe(0);
    // A load or unload radius r spans at most (2r / CHUNK + 2) chunks per axis.
    expect(peakData).toBeLessThanOrEqual(12 * 12);
    expect(peakMesh).toBeLessThanOrEqual(8 * 8);
    expect(grid.chunkCount).toBeLessThanOrEqual(12 * 12);
    expect(dataStreamer.status(3, 0, 3)).toBe('unloaded');
    expect(meshStreamer.status(3, 0, 3)).toBe('unloaded');
    expect(grid.hasChunk(3, 0, 3)).toBe(false);
    expect(state.world.chunkEntities.has(chunkKey(3, 3))).toBe(false);
    expect(state.world.getTag(ChunkTag).size).toBe(meshStreamer.loadedCount);
    expect(state.world.meshVersions.size).toBeLessThanOrEqual(8 * 8);
    // Takes about 2 s alone; the default 5 s cap trips when the whole suite runs in parallel.
  }, 30_000);

  it('unloads a data chunk at once with its grid chunk and the meshes that read it, and loads and meshes it again while the player is near', () => {
    const state = makeState();
    const { chunkEntities, dataStreamer, grid, meshStreamer } = state.world;
    const meshed = chunkEntities.size;
    expect(meshStreamer.status(2, 0, 2)).toBe('loaded');
    dataStreamer.unload(2, 0, 2);
    expect(state.world.hasData(2, 2)).toBe(false);
    expect(grid.hasChunk(2, 0, 2)).toBe(false);
    for (let cz = 1; cz <= 3; cz++) {
      for (let cx = 1; cx <= 3; cx++) {
        expect(meshStreamer.status(cx, 0, cz)).toBe('unloaded');
        expect(chunkEntities.has(chunkKey(cx, cz))).toBe(false);
      }
    }
    expect(meshStreamer.status(4, 0, 4)).toBe('loaded');
    expect(chunkEntities.size).toBe(meshed - 9);
    expect(state.world.getTag(ChunkTag).size).toBe(meshed - 9);
    settle(state);
    expect(state.world.hasData(2, 2)).toBe(true);
    expect(chunkEntities.size).toBe(meshed);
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

describe('session edits', () => {
  /** A cell inside chunk (1, 1), away from its borders, and a block that differs from what is generated there. */
  const CELL = { x: CHUNK + 8, y: 20, z: CHUNK + 8 };

  /** A block that is not `id`. */
  function differentFrom(id: number): number {
    return id === Block.Planks ? Block.Sand : Block.Planks;
  }

  function movePlayer(state: GameState, x: number): void {
    Object.assign(state.world.getStore(Position3DDef).get(state.playerId!)!, { x, z: 48.5 });
  }

  it('keeps an edit through the unload and the load of its chunk', () => {
    const state = makeState();
    const { dataStreamer, grid } = state.world;
    const generated = cachedChunk(1, 1).slice();
    const other = differentFrom(grid.get(CELL.x, CELL.y, CELL.z));
    setBlock(state.world, CELL.x, CELL.y, CELL.z, other);
    dataStreamer.unload(1, 0, 1);
    expect(grid.hasChunk(1, 0, 1)).toBe(false);
    expect(state.world.savedChunks.has(chunkKey(1, 1))).toBe(true);
    settle(state);
    expect(dataStreamer.status(1, 0, 1)).toBe('loaded');
    expect(grid.get(CELL.x, CELL.y, CELL.z)).toBe(other);
    // Everything else in the chunk is what it was: one cell differs from the generated column.
    const cells = grid.readRegion({ x: CHUNK, y: 0, z: CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK });
    expect(cells.filter((v, i) => v !== generated[i])).toHaveLength(1);
  });

  it('keeps an edit through a walk away and back, and meshes it again', () => {
    const state = makeState();
    const { dataStreamer, grid } = state.world;
    const other = differentFrom(grid.get(CELL.x, CELL.y, CELL.z));
    setBlock(state.world, CELL.x, CELL.y, CELL.z, other);
    movePlayer(state, 48.5 + 300);
    settle(state);
    expect(dataStreamer.status(1, 0, 1)).toBe('unloaded');
    expect(grid.hasChunk(1, 0, 1)).toBe(false);
    expect(state.world.chunkEntities.has(chunkKey(1, 1))).toBe(false);
    movePlayer(state, 48.5);
    settle(state);
    expect(grid.get(CELL.x, CELL.y, CELL.z)).toBe(other);
    expect(state.world.chunkEntities.has(chunkKey(1, 1))).toBe(true);
  });

  it('keeps a chunk edited twice across two unloads, with the later edit', () => {
    const state = makeState();
    const { dataStreamer, grid } = state.world;
    const first = differentFrom(grid.get(CELL.x, CELL.y, CELL.z));
    const second = differentFrom(grid.get(CELL.x + 1, CELL.y, CELL.z));
    setBlock(state.world, CELL.x, CELL.y, CELL.z, first);
    dataStreamer.unload(1, 0, 1);
    settle(state);
    setBlock(state.world, CELL.x + 1, CELL.y, CELL.z, second);
    dataStreamer.unload(1, 0, 1);
    settle(state);
    expect(grid.get(CELL.x, CELL.y, CELL.z)).toBe(first);
    expect(grid.get(CELL.x + 1, CELL.y, CELL.z)).toBe(second);
  });

  it('saves a reloaded chunk again unchanged when it is not edited a second time', () => {
    const state = makeState();
    const { dataStreamer, grid } = state.world;
    const other = differentFrom(grid.get(CELL.x, CELL.y, CELL.z));
    setBlock(state.world, CELL.x, CELL.y, CELL.z, other);
    const region = [{ x: CHUNK, y: 0, z: CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK }] as const;
    const edited = grid.readRegion(...region).slice();
    dataStreamer.unload(1, 0, 1);
    settle(state);
    dataStreamer.unload(1, 0, 1);
    expect(state.world.savedChunks.has(chunkKey(1, 1))).toBe(true);
    settle(state);
    expect(grid.readRegion(...region)).toEqual(edited);
  });

  it('regenerates a chunk only touched by a neighbour\'s edit instead of storing it', () => {
    const state = makeState();
    const { dataStreamer, grid } = state.world;
    // The west edge of chunk (1, 1): chunk (0, 1) gets a new version but no edit.
    setBlock(state.world, CHUNK, HEIGHT - 1, CHUNK + 4, Block.Stone);
    expect([...state.world.editedChunks]).toEqual([chunkKey(1, 1)]);
    dataStreamer.unload(0, 0, 1);
    expect(state.world.savedChunks.has(chunkKey(0, 1))).toBe(false);
    settle(state);
    expect(grid.readRegion({ x: 0, y: 0, z: CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK })).toEqual(cachedChunk(0, 1));
  });

  it('forgets every edit on a reset', () => {
    const state = makeState();
    const before = cachedChunk(1, 1).slice();
    setBlock(state.world, CELL.x, CELL.y, CELL.z, Block.Planks);
    state.world.dataStreamer.unload(1, 0, 1);
    setBlock(state.world, 40, 20, 20, Block.Planks); // chunk (2, 1), still loaded
    expect(state.world.editedChunks.size).toBe(2);
    resetGame(state);
    expect(state.world.editedChunks.size).toBe(0);
    expect(state.world.savedChunks.size).toBe(0);
    settle(state);
    expect(state.world.grid.readRegion({ x: CHUNK, y: 0, z: CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK })).toEqual(before);
  });
});

describe('mesh streaming', () => {
  /** Answers the pending mesh jobs and ticks, enough times for every chunk in range to be meshed and any rerun to finish. */
  async function settleDeferred(state: GameState, jobs: DeferredJobs): Promise<void> {
    for (let i = 0; i < 30; i++) {
      tick(state);
      await jobs.release();
    }
    tick(state);
  }

  it.each([
    { name: 'on a chunk border', at: [CHUNK, HEIGHT - 1, CHUNK + 4], remeshed: ['0,1', '1,1'] },
    { name: 'on a chunk corner', at: [CHUNK, HEIGHT - 1, CHUNK], remeshed: ['0,0', '0,1', '1,0', '1,1'] },
    { name: 'inside a chunk', at: [CHUNK + 8, HEIGHT - 1, CHUNK + 8], remeshed: ['1,1'] },
  ] as const)('remeshes exactly the chunks a block edit $name touches', ({ at, remeshed }) => {
    const jobs = recordingJobs();
    const state = makeState({ ...WIDE, jobs });
    const { meshStreamer } = state.world;
    jobs.meshCalls.length = 0;
    setBlock(state.world, at[0], at[1], at[2], Block.Stone);
    tick(state, remeshed.length + 1); // one tick to notice, then at most two mesh jobs per tick
    expect([...jobs.meshCalls].sort()).toEqual(remeshed);
    for (const key of remeshed) {
      const [cx, cz] = key.split(',').map(Number) as [number, number];
      expect(meshStreamer.get(cx, 0, cz)?.version).toBe(version(state, cx, cz));
      expect(state.world.getStore(ChunkDef).get(state.world.chunkEntities.get(key)!)!.mesh).toBe(2);
    }
    tick(state, 3);
    expect(jobs.meshCalls).toHaveLength(remeshed.length);
  });

  it('does not remesh a chunk nothing changed in', () => {
    const jobs = recordingJobs();
    const state = makeState({ jobs });
    const calls = jobs.meshCalls.length;
    expect(calls).toBe(state.world.meshStreamer.loadedCount);
    tick(state, 5);
    expect(jobs.meshCalls).toHaveLength(calls);
  });

  it('keeps the old mesh until the new one is applied, and meshes once more for an edit that lands while its job runs', async () => {
    const jobs = deferredJobs();
    const state = makeFreshState({ jobs });
    const { chunkEntities, grid, meshStreamer } = state.world;
    await settleDeferred(state, jobs);
    const chunk = state.world.getStore(ChunkDef).get(chunkEntities.get(chunkKey(3, 3))!)!;
    const old = meshStreamer.get(3, 0, 3)!;
    expect(chunk.mesh).toBe(1);
    jobs.meshCalls.length = 0;

    setBlock(state.world, 50, HEIGHT - 1, 50, Block.Stone);
    tick(state, 2);
    expect(jobs.meshCalls).toEqual(['3,3']);
    expect(meshStreamer.status(3, 0, 3)).toBe('loaded');
    expect(meshStreamer.get(3, 0, 3)).toBe(old);
    expect(chunk.mesh).toBe(1);

    setBlock(state.world, 51, HEIGHT - 1, 50, Block.Stone);
    tick(state);
    await jobs.release();
    tick(state);
    const stale = meshStreamer.get(3, 0, 3)!;
    expect(stale).not.toBe(old);
    expect(stale.version).toBeLessThan(version(state, 3, 3)!);
    expect(chunk.mesh).toBe(2);

    tick(state);
    expect(jobs.meshCalls).toEqual(['3,3', '3,3']);
    expect(meshStreamer.get(3, 0, 3)).toBe(stale);
    await jobs.release();
    tick(state);
    expect(meshStreamer.get(3, 0, 3)!.version).toBe(grid.getChunk(3, 0, 3)!.version);
    expect(chunk.mesh).toBe(3);
    expect(jobs.meshCalls).toHaveLength(2);
  });

  it('meshes a chunk once more when an edit lands while its first mesh job runs', async () => {
    const jobs = deferredJobs();
    const state = makeFreshState({ jobs });
    for (let i = 0; i < 6 && jobs.meshCalls.length === 0; i++)
      tick(state);
    expect(jobs.meshCalls[0]).toBe('3,3');
    expect(state.world.meshStreamer.status(3, 0, 3)).toBe('loading');
    setBlock(state.world, 50, HEIGHT - 1, 50, Block.Stone);
    await settleDeferred(state, jobs);
    expect(jobs.meshCalls.filter(key => key === '3,3')).toHaveLength(2);
    expect(state.world.meshStreamer.get(3, 0, 3)!.version).toBe(version(state, 3, 3));
  });

  it('holds a chunk back while any of the data it reads is missing', () => {
    const jobs = recordingJobs();
    const state = makeFreshState({ jobs });
    tick(state);
    expect(state.world.dataStreamer.loadedCount).toBe(4);
    expect(state.world.meshStreamer.status(3, 0, 3)).toBe('waiting');
    expect(jobs.meshCalls).toEqual([]);
    settle(state);
    expect(state.world.meshStreamer.status(3, 0, 3)).toBe('loaded');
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
