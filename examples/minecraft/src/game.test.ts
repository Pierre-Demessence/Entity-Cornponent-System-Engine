import type { InputState } from '@pierre/ecs/modules/input';

import type { GameState, MinecraftAction, WorldOptions } from './game';
import type { ChunkData, MeshData, TerrainJobs } from './terrain-jobs';

import { EventBus } from '@pierre/ecs';
import { Camera3DDef, camera3DFrustum, frustumIntersectsAabb, getCameraPose, makeCameraRigSystem } from '@pierre/ecs/modules/camera-3d';
import { computeVoxelLight, raycastVoxels, VoxelFace } from '@pierre/ecs/modules/voxel';
import { describe, expect, it, vi } from 'vitest';

import { Block, BLOCK_EMISSION, BLOCK_OPACITY, HOTBAR } from './blocks';
import { CameraTag, ChunkDef, ChunkTag, CooldownDef, GroundedDef, PlayerTag, Position3DDef, ready, ShapeAabb3DDef, Velocity3DDef } from './components';
import { updateView } from './frame';
import { JUMP_IMPULSE, makeWorld, playerLook, REACH, resetGame, respawn, selectedBlock, setBlock, spawnHold, WALK_SPEED, WORLD_SEED } from './game';
import { LIGHT_BURST } from './light-queue';
import { facesOf, nodesPerLevel } from './mesh-streamer';
import { inputSystem, interactSystem, movementSystem, streamingSystem } from './systems';
import { litChunk, meshChunk, meshCoarse, paddedBox } from './terrain-jobs';
import { CHUNK, chunkKey, chunkOf, HEIGHT, LIGHT_RULES, nodeKey, pickableAt, surfaceY } from './voxels';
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

/** `cachedChunk` with its own light, as a generate job answers it; the light is computed once per chunk like the cells. */
const litCache = new Map<string, ChunkData>();

function cachedData(cx: number, cz: number): ChunkData {
  const key = chunkKey(cx, cz);
  let data = litCache.get(key);
  if (!data) {
    data = litChunk(cachedChunk(cx, cz));
    litCache.set(key, data);
  }
  // Fresh copies: the world may keep what a job answers.
  return { cells: data.cells.slice(), light: data.light!.slice() };
}

/** The coarse job over the cached terrain. */
const coarseCached: TerrainJobs['coarse'] = (x, z, level, edits) => meshCoarse(x, z, level, edits, cachedChunk);

/** A coarse job as the tests saw it: the node, each edited column's cells as they were when the job started, and the arrays the job was given. */
interface CoarseCall {
  edits: { cells: Uint8Array; cx: number; cz: number }[];
  level: number;
  sent: Uint8Array[];
  x: number;
  z: number;
}

/** In-process jobs that answer at once, with the cached terrain, and note the column of every mesh job and every coarse job. */
interface RecordingJobs extends TerrainJobs {
  coarseCalls: CoarseCall[];
  /** The light each mesh job was given, by call. */
  meshCallLights: { cx: number; cz: number; light: Uint8Array | undefined }[];
  meshCalls: string[];
}

function recordingJobs(): RecordingJobs {
  const meshCalls: string[] = [];
  const meshCallLights: RecordingJobs['meshCallLights'] = [];
  const coarseCalls: CoarseCall[] = [];
  return {
    coarseCalls,
    generate: cachedData,
    meshCallLights,
    meshCalls,
    coarse: (x, z, level, edits) => {
      coarseCalls.push({ edits: edits.map(edit => ({ cells: edit.cells.slice(), cx: edit.cx, cz: edit.cz })), level, sent: edits.map(edit => edit.cells), x, z });
      return coarseCached(x, z, level, edits);
    },
    mesh: (cx, cz, padded, openSides, light) => {
      meshCalls.push(chunkKey(cx, cz));
      meshCallLights.push({ cx, cz, light: light?.slice() });
      return meshChunk(cx, cz, padded, openSides, light);
    },
  };
}

/** The radii the tests stream with unless they say otherwise: a mesh radius plus a chunk diagonal fits inside the data radius. */
const SMALL = { data: { loadRadius: 64, unloadRadius: 64 }, mesh: { loadRadius: 24, lodRadii: [], unloadRadius: 24 } };
/** A radius that meshes the nine chunks (0..2 on both axes) around chunk (1, 1) the edit tests use. */
const WIDE = { data: { loadRadius: 80, unloadRadius: 80 }, mesh: { loadRadius: 48, lodRadii: [], unloadRadius: 48 } };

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
    world: makeWorld({ jobs: { coarse: coarseCached, generate: cachedData, mesh: meshChunk }, lightPerTick: Infinity, lightTickMs: Infinity, ...SMALL, ...options }),
  } as unknown as GameState;
  resetGame(state);
  return state;
}

/** Run `ticks` streaming ticks. */
function tick(state: GameState, ticks = 1): void {
  for (let i = 0; i < ticks; i++)
    streamingSystem.run(state);
}

/** Stream until nothing more loads: every node within the load radii of the player is loaded and meshed and the player is placed. */
function settle(state: GameState): void {
  const { dataStreamer, meshStreamer } = state.world;
  let loaded = -1;
  let steady = 0;
  // A swap of nodes can wait a tick or two for the rest of its group, so one tick without a change is not the end.
  while (steady < 3) {
    const now = dataStreamer.loadedCount + meshStreamer.loadedCount;
    steady = now === loaded && dataStreamer.pendingCount + meshStreamer.pendingCount + state.world.lightQueue.size === 0 ? steady + 1 : 0;
    loaded = now;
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
    const state = makeState({ data: { loadRadius: 64, unloadRadius: 80 }, mesh: { loadRadius: 32, lodRadii: [], unloadRadius: 48 } });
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

  it('unloads a data chunk at once with its grid chunk but leaves the meshes that read it drawn, and meshes them again once the data is back', () => {
    const jobs = recordingJobs();
    const state = makeState({ jobs });
    const { chunkEntities, dataStreamer, grid, meshStreamer } = state.world;
    const meshed = chunkEntities.size;
    expect(meshStreamer.status(2, 0, 2)).toBe('loaded');
    const before = new Map([1, 2, 3].flatMap(cz => [1, 2, 3].map(cx => [chunkKey(cx, cz), meshStreamer.get(cx, 0, cz)!] as const)));
    dataStreamer.unload(2, 0, 2);
    expect(state.world.hasData(2, 2)).toBe(false);
    expect(grid.hasChunk(2, 0, 2)).toBe(false);
    for (let cz = 1; cz <= 3; cz++) {
      for (let cx = 1; cx <= 3; cx++) {
        expect(meshStreamer.status(cx, 0, cz)).toBe('loaded');
        expect(chunkEntities.has(chunkKey(cx, cz))).toBe(true);
      }
    }
    expect(chunkEntities.size).toBe(meshed);
    expect(state.world.getTag(ChunkTag).size).toBe(meshed);

    jobs.meshCalls.length = 0;
    settle(state);
    expect(state.world.hasData(2, 2)).toBe(true);
    expect(chunkEntities.size).toBe(meshed);
    // The grid chunk is a new one: every mesh that reads across a border it shares is rebuilt from it.
    const beside = ['1,2', '2,1', '2,2', '2,3', '3,2'];
    expect(jobs.meshCalls).toEqual(expect.arrayContaining(beside));
    expect(jobs.meshCalls.every(key => before.has(key))).toBe(true);
    for (const key of beside) {
      const [cx, cz] = key.split(',').map(Number) as [number, number];
      expect(meshStreamer.get(cx, 0, cz)).not.toBe(before.get(key));
      expect(meshStreamer.get(cx, 0, cz)!.version).toBe(version(state, cx, cz));
    }
  });

  it('keeps the old mesh drawn and starts no re-mesh while the data around a chunk is missing, then re-meshes it', async () => {
    let held = false;
    const waiting: (() => void)[] = [];
    const jobs: RecordingJobs = {
      ...recordingJobs(),
      generate: (cx, cz) => held ? new Promise<ChunkData>(resolve => waiting.push(() => resolve(cachedData(cx, cz)))) : cachedData(cx, cz),
    };
    const state = makeState({ jobs });
    const { chunkEntities, dataStreamer, meshStreamer } = state.world;
    const old = meshStreamer.get(2, 0, 2)!;
    held = true;
    dataStreamer.unload(2, 0, 2);
    jobs.meshCalls.length = 0;
    tick(state, 4);
    expect(dataStreamer.status(2, 0, 2)).toBe('loading');
    expect(jobs.meshCalls).toEqual([]);
    expect(meshStreamer.get(2, 0, 2)).toBe(old);
    expect(chunkEntities.has(chunkKey(2, 2))).toBe(true);

    held = false;
    for (const answer of waiting)
      answer();
    await new Promise(resolve => setTimeout(resolve, 0));
    tick(state, 6);
    expect(dataStreamer.status(2, 0, 2)).toBe('loaded');
    expect(jobs.meshCalls).toContain('2,2');
    expect(meshStreamer.get(2, 0, 2)).not.toBe(old);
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

describe('levels of detail', () => {
  /**
   * Two rings of coarser blocks inside a 128-unit view. The data radius covers the
   * farthest level-0 chunk (the ring and its margin, half a level-1 node's diagonal)
   * and one column beyond it.
   */
  const LOD = {
    data: { loadRadius: 96, unloadRadius: 112 },
    mesh: { loadRadius: 128, lodMargin: 16, lodRadii: [32, 64], unloadRadius: 144 },
  };

  const NO_FACES: readonly VoxelFace[] = [];

  function playerPos(state: GameState): { x: number; y: number; z: number } {
    return state.world.getStore(Position3DDef).get(state.playerId!)!;
  }

  /** The level of the shown node over each chunk column, by `chunkKey`, and how many shown nodes cover it. */
  function shown(state: GameState): { count: Map<string, number>; level: Map<string, number> } {
    const count = new Map<string, number>();
    const level = new Map<string, number>();
    for (const [coord, , nodeLevel] of state.world.meshStreamer.entries()) {
      const span = 1 << nodeLevel;
      for (let cz = coord.z * span; cz < (coord.z + 1) * span; cz++) {
        for (let cx = coord.x * span; cx < (coord.x + 1) * span; cx++) {
          const key = chunkKey(cx, cz);
          count.set(key, (count.get(key) ?? 0) + 1);
          level.set(key, nodeLevel);
        }
      }
    }
    return { count, level };
  }

  function boxDistance(px: number, pz: number, cx: number, cz: number): number {
    return Math.hypot(Math.max(cx * CHUNK - px, 0, px - (cx + 1) * CHUNK), Math.max(cz * CHUNK - pz, 0, pz - (cz + 1) * CHUNK));
  }

  /** The faces a level-0 chunk should be meshed with open: those towards a column a coarser node covers. */
  function expectedFaces(level: Map<string, number>, cx: number, cz: number): VoxelFace[] {
    const sides = [[-1, 0, VoxelFace.NegX], [1, 0, VoxelFace.PosX], [0, -1, VoxelFace.NegZ], [0, 1, VoxelFace.PosZ]] as const;
    return sides.filter(([dx, dz]) => (level.get(chunkKey(cx + dx, cz + dz)) ?? 0) > 0).map(([, , face]) => face);
  }

  /** After a settle: the shown nodes tile every column within the load radius once, each level-0 chunk has its data and the right open sides. */
  function expectLayout(state: GameState): void {
    const { count, level } = shown(state);
    const { dataStreamer, meshStreamer } = state.world;
    const { x, z } = playerPos(state);
    for (const [key, n] of count)
      expect(n, `columns ${key} covered ${n} times`).toBe(1);
    for (let cz = chunkOf(z) - 10; cz <= chunkOf(z) + 10; cz++) {
      for (let cx = chunkOf(x) - 10; cx <= chunkOf(x) + 10; cx++) {
        const key = chunkKey(cx, cz);
        if (boxDistance(x, z, cx, cz) <= LOD.mesh.loadRadius)
          expect(count.get(key), `column ${key} not covered`).toBe(1);
        if (meshStreamer.levelOf(cx, 0, cz) !== 0)
          continue;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++)
            expect(dataStreamer.status(cx + dx, 0, cz + dz), `data of ${cx + dx},${cz + dz} beside the level-0 column ${key}`).toBe('loaded');
        }
        expect(level.get(key)).toBe(0);
        expect(facesOf(state.world.meshVersions.get(key)!.sides).sort()).toEqual(expectedFaces(level, cx, cz).sort());
      }
    }
  }

  /** A shown level-1 node whose four columns have data, so an edit can land in it. */
  function levelOneNode(state: GameState): { cx: number; cz: number; x: number; z: number } {
    for (const [coord, , level] of state.world.meshStreamer.entries()) {
      if (level !== 1)
        continue;
      const [cx, cz] = [coord.x * 2, coord.z * 2];
      if ([0, 1].every(dz => [0, 1].every(dx => state.world.hasData(cx + dx, cz + dz))))
        return { cx, cz, x: coord.x, z: coord.z };
    }
    throw new Error('no level-1 node with data');
  }

  /** A solid slab over the top of a 4 × 4 patch of the column (`cx`, `cz`): enough to show in a node of 2-wide blocks. */
  function raiseSlab(state: GameState, cx: number, cz: number): void {
    for (let y = HEIGHT - 12; y < HEIGHT; y++) {
      for (let dz = 0; dz < 4; dz++) {
        for (let dx = 0; dx < 4; dx++)
          setBlock(state.world, cx * CHUNK + dx, y, cz * CHUNK + dz, Block.Stone);
      }
    }
  }

  function columnCells(state: GameState, cx: number, cz: number): Uint8Array {
    return state.world.grid.readRegion({ x: cx * CHUNK, y: 0, z: cz * CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK }, new Uint8Array(CHUNK * HEIGHT * CHUNK)) as Uint8Array;
  }

  it('shows nodes that tile every column within the view once, with their data and open sides, around the spawn', () => {
    const state = makeState(LOD);
    expectLayout(state);
    const levels = new Set([...state.world.meshStreamer.entries()].map(([, , level]) => level));
    expect([...levels].sort()).toEqual([0, 1, 2]);
    expect(state.world.chunkEntities.size).toBe(state.world.meshStreamer.loadedCount);
    for (const [coord, , level] of state.world.meshStreamer.entries()) {
      const id = state.world.chunkEntities.get(nodeKey(coord.x, coord.z, level))!;
      const span = CHUNK << level;
      expect(state.world.getStore(ChunkDef).get(id)).toMatchObject({ cx: coord.x, cz: coord.z, level, mesh: 1 });
      expect(state.world.getStore(Position3DDef).get(id)).toMatchObject({ x: coord.x * span + span / 2, y: HEIGHT / 2, z: coord.z * span + span / 2 });
      expect(state.world.getStore(ShapeAabb3DDef).get(id)).toEqual({ d: span, h: HEIGHT, w: span });
    }
  });

  it('counts the shown nodes at each level, none for a level the layout does not reach', () => {
    const state = makeState(LOD);
    const counts = nodesPerLevel(state.world);
    expect(counts).toHaveLength(3);
    for (const level of [0, 1, 2])
      expect(counts[level]).toBe([...state.world.meshStreamer.entries()].filter(([, , nodeLevel]) => nodeLevel === level).length);
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(state.world.chunkEntities.size);
    expect(nodesPerLevel(makeFreshState(LOD).world)).toEqual([0, 0, 0]);
    expect(nodesPerLevel(makeState({ mesh: { ...SMALL.mesh, lodRadii: [] } }).world)).toEqual([expect.any(Number)]);
  });

  it('meshes a level-0 chunk beside a coarser node with that side open', () => {
    const state = makeState(LOD);
    const { level } = shown(state);
    let beside = 0;
    for (const [coord, entry, nodeLevel] of state.world.meshStreamer.entries()) {
      const faces = nodeLevel === 0 ? expectedFaces(level, coord.x, coord.z) : [];
      if (faces.length === 0)
        continue;
      beside++;
      const box = paddedBox(coord.x, coord.z);
      const padded = state.world.grid.readRegion(box.min, box.size, new Uint8Array(box.size.x * box.size.y * box.size.z)) as Uint8Array;
      const light = state.world.light.readRegion(box.min, box.size, new Uint8Array(padded.length)) as Uint8Array;
      const open = meshChunk(coord.x, coord.z, padded, faces, light);
      expect(entry.mesh.positions).toEqual(open.positions);
      expect(entry.mesh.indices).toEqual(open.indices);
      expect(open.indices.length).toBeGreaterThan(meshChunk(coord.x, coord.z, padded, NO_FACES, light).indices.length);
    }
    expect(beside).toBeGreaterThan(0);
  });

  it('meshes a level-0 chunk again when the level beside it changes', () => {
    const state = makeState(LOD);
    const meshes = (): Map<string, number> => new Map([...state.world.meshStreamer.entries()]
      .filter(([, , level]) => level === 0)
      .map(([coord]) => [chunkKey(coord.x, coord.z), state.world.getStore(ChunkDef).get(state.world.chunkEntities.get(chunkKey(coord.x, coord.z))!)!.mesh]));
    const before = meshes();
    const facesBefore = new Map([...before.keys()].map(key => [key, state.world.meshVersions.get(key)!.sides]));
    const pos = playerPos(state);
    for (let step = 0; step < 4; step++) {
      pos.x += 16;
      tick(state, 3);
    }
    settle(state);
    expectLayout(state);
    let changed = 0;
    for (const [key, count] of meshes()) {
      if (!before.has(key) || state.world.meshVersions.get(key)!.sides === facesBefore.get(key))
        continue;
      changed++;
      expect(count, `column ${key} kept its mesh after a side opened or closed`).toBeGreaterThan(before.get(key)!);
    }
    expect(changed).toBeGreaterThan(0);
  });

  it('moves the rings with the player and drops what is left behind', () => {
    const state = makeState(LOD);
    const pos = playerPos(state);
    expect(state.world.meshStreamer.levelOf(3, 0, 3)).toBe(0);
    for (let step = 0; step < 10; step++) {
      pos.x += 20;
      tick(state, 3);
    }
    settle(state);
    expectLayout(state);
    expect(state.world.meshStreamer.levelOf(chunkOf(pos.x), 0, chunkOf(pos.z))).toBe(0);
    expect(state.world.meshStreamer.levelOf(3, 0, 3)).toBeUndefined();
    expect(state.world.meshStreamer.status(3, 0, 3)).toBe('unloaded');
    expect(state.world.chunkEntities.has(chunkKey(3, 3))).toBe(false);
    expect(state.world.getTag(ChunkTag).size).toBe(state.world.meshStreamer.loadedCount);
  });

  it('marks each node visible by its own box, a coarse one included', () => {
    const state = makeState(LOD);
    for (let i = 0; i < 120; i++)
      movementSystem.run(state);
    const rig = makeCameraRigSystem({ cameraTag: CameraTag, targetTag: PlayerTag });
    rig.run(state);
    const drawn = updateView(state);
    const lens = state.world.getStore(Camera3DDef).get(state.cameraId!)!;
    const frustum = camera3DFrustum(lens, getCameraPose(state.world, state.cameraId!));
    const seen = new Set<number>();
    let visible = 0;
    for (const id of state.world.chunkEntities.values()) {
      const chunk = state.world.getStore(ChunkDef).get(id)!;
      const span = CHUNK << chunk.level;
      const box = { center: { x: (chunk.cx + 0.5) * span, y: HEIGHT / 2, z: (chunk.cz + 0.5) * span }, half: { x: span / 2, y: HEIGHT / 2, z: span / 2 } };
      const inView = frustumIntersectsAabb(frustum, box);
      expect(chunk.visible).toBe(inView ? 1 : 0);
      if (inView) {
        visible++;
        seen.add(chunk.level);
      }
    }
    expect(visible).toBe(drawn);
    expect(visible).toBeLessThan(state.world.chunkEntities.size);
    expect(seen.has(0) && seen.has(2)).toBe(true);
  });

  it('gives a coarse job the edited columns of its node as copies, from the grid when loaded', () => {
    const jobs = recordingJobs();
    const state = makeState({ ...LOD, jobs });
    const node = levelOneNode(state);
    raiseSlab(state, node.cx, node.cz);
    jobs.coarseCalls.length = 0;
    state.world.meshStreamer.reload(node.x, 0, node.z, 1);
    tick(state, 2);
    const call = jobs.coarseCalls.find(c => c.level === 1 && c.x === node.x && c.z === node.z)!;
    expect(call.edits.map(edit => [edit.cx, edit.cz])).toEqual([[node.cx, node.cz]]);
    expect(call.edits[0]!.cells).toEqual(columnCells(state, node.cx, node.cz));
    // The job owns what it was given: spoiling it leaves the grid as it was.
    const expected = columnCells(state, node.cx, node.cz).slice();
    call.sent[0]!.fill(0);
    expect(columnCells(state, node.cx, node.cz)).toEqual(expected);
    const plain = meshCoarse(node.x, node.z, 1, [], cachedChunk);
    expect(state.world.meshStreamer.get(node.x, 0, node.z, 1)!.mesh.positions).not.toEqual(plain.positions);
  });

  it('gives a coarse job no light, and its node carries none', () => {
    const jobs = recordingJobs();
    const state = makeState({ ...LOD, jobs });
    expect(jobs.coarseCalls.length).toBeGreaterThan(0);
    for (const call of jobs.coarseCalls) {
      for (const edit of call.edits)
        expect(Object.keys(edit).sort()).toEqual(['cells', 'cx', 'cz']);
    }
    const nodes = [...state.world.meshStreamer.entries()].filter(([, , level]) => level > 0);
    expect(nodes.length).toBeGreaterThan(0);
    for (const [, entry] of nodes)
      expect('light' in entry.mesh).toBe(false);
  });

  it('gives a coarse job the edited columns whose data is unloaded from their saved copy', () => {
    const jobs = recordingJobs();
    const state = makeState({ ...LOD, jobs });
    const { dataStreamer, meshStreamer, savedChunks } = state.world;
    const cell = { x: CHUNK + 8, y: 20, z: CHUNK + 8 };
    setBlock(state.world, cell.x, cell.y, cell.z, state.world.grid.get(cell.x, cell.y, cell.z) === Block.Planks ? Block.Sand : Block.Planks);
    const edited = columnCells(state, 1, 1).slice();
    const pos = playerPos(state);
    for (let step = 0; step < 5; step++) {
      pos.x += 20;
      tick(state, 3);
    }
    settle(state);
    expect(dataStreamer.status(1, 0, 1)).toBe('unloaded');
    const saved = savedChunks.get(chunkKey(1, 1))!;
    expect(saved).toEqual(edited);
    const level = [1, 2].find(l => meshStreamer.has(1 >> l, 0, 1 >> l, l))!;
    expect(level).toBeDefined();
    jobs.coarseCalls.length = 0;
    meshStreamer.reload(1 >> level, 0, 1 >> level, level);
    tick(state, 2);
    const call = jobs.coarseCalls.find(c => c.level === level)!;
    expect(call.edits.map(edit => [edit.cx, edit.cz])).toEqual([[1, 1]]);
    expect(call.edits[0]!.cells).toEqual(edited);
    expect(call.sent[0]).not.toBe(saved);
    call.sent[0]!.fill(0);
    expect(savedChunks.get(chunkKey(1, 1))).toEqual(edited);
  });

  it('sends new copies of the edited cells when a coarse job is retried after a failure', () => {
    const calls: { cells: Uint8Array; copy: Uint8Array }[] = [];
    let failNext = false;
    const jobs: TerrainJobs = {
      ...recordingJobs(),
      coarse: (x, z, level, edits) => {
        for (const edit of edits)
          calls.push({ cells: edit.cells, copy: edit.cells.slice() });
        // What a worker job does to its input: the buffers move away.
        for (const edit of edits)
          structuredClone(edit.cells.buffer, { transfer: [edit.cells.buffer] });
        if (failNext) {
          failNext = false;
          throw new Error('worker crashed');
        }
        return meshCoarse(x, z, level, [], cachedChunk);
      },
    };
    const state = makeState({ ...LOD, jobs });
    const node = levelOneNode(state);
    raiseSlab(state, node.cx, node.cz);
    const expected = columnCells(state, node.cx, node.cz).slice();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    failNext = true;
    state.world.meshStreamer.reload(node.x, 0, node.z, 1);
    tick(state, 2);
    expect(log).toHaveBeenCalledTimes(1);
    expect(state.world.meshStreamer.status(node.x, 0, node.z, 1)).toBe('failed');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.cells.byteLength).toBe(0);
    expect(calls[0]!.copy).toEqual(expected);
    expect(columnCells(state, node.cx, node.cz)).toEqual(expected);

    state.world.meshStreamer.reload(node.x, 0, node.z, 1);
    tick(state, 2);
    log.mockRestore();
    expect(state.world.meshStreamer.status(node.x, 0, node.z, 1)).toBe('loaded');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.cells === calls[0]!.cells).toBe(false);
    expect(calls[1]!.copy).toEqual(expected);
    expect(calls[1]!.copy.byteLength).toBe(CHUNK * HEIGHT * CHUNK);
    expect(state.world.getStore(ChunkDef).get(state.world.chunkEntities.get(nodeKey(node.x, node.z, 1))!)!.mesh).toBe(2);
  });

  it('meshes every node from generated terrain again after a reset, the ones that held an edit included', () => {
    const state = makeState(LOD);
    const node = levelOneNode(state);
    raiseSlab(state, node.cx, node.cz);
    state.world.meshStreamer.reload(node.x, 0, node.z, 1);
    tick(state, 2);
    const plain = meshCoarse(node.x, node.z, 1, [], cachedChunk);
    expect(state.world.meshStreamer.get(node.x, 0, node.z, 1)!.mesh.positions).not.toEqual(plain.positions);
    resetGame(state);
    expect(state.world.chunkEntities.size).toBe(0);
    settle(state);
    expectLayout(state);
    expect(state.world.meshStreamer.get(node.x, 0, node.z, 1)!.mesh.positions).toEqual(plain.positions);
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

describe('block light', () => {
  /** The light of the chunk's 3 × 3 neighbourhood computed from the grid alone: what a mesh job's padded box must equal inside the world. */
  function neighbourhoodLight(state: GameState, cx: number, cz: number): (x: number, y: number, z: number) => number {
    const min = { x: (cx - 1) * CHUNK, y: 0, z: (cz - 1) * CHUNK };
    const size = { x: 3 * CHUNK, y: HEIGHT, z: 3 * CHUNK };
    const light = computeVoxelLight(state.world.grid, { min, size }, LIGHT_RULES);
    return (x, y, z) => light[(x - min.x) + size.x * (y + size.y * (z - min.z))]!;
  }

  /** The light box of the latest mesh job of chunk (`cx`, `cz`). */
  function lastLight(jobs: RecordingJobs, cx: number, cz: number): Uint8Array {
    const call = jobs.meshCallLights.findLast(entry => entry.cx === cx && entry.cz === cz);
    if (!call?.light)
      throw new Error(`no mesh job with light for chunk (${cx}, ${cz})`);
    return call.light;
  }

  /** The packed light a mesh job saw at a world cell of its padded box. */
  function seenAt(jobs: RecordingJobs, cx: number, cz: number, x: number, y: number, z: number): number {
    const box = paddedBox(cx, cz);
    return lastLight(jobs, cx, cz)[(x - box.min.x) + box.size.x * ((y - box.min.y) + box.size.y * (z - box.min.z))]!;
  }

  /** Every mesh job's padded light box of the meshed chunks with data all around equals the light of their 3 × 3 neighbourhood. */
  function expectPaddedLightsExact(state: GameState, jobs: RecordingJobs): number {
    let checked = 0;
    for (const [coord] of state.world.meshStreamer.entries()) {
      const { x: cx, z: cz } = coord;
      let nine = true;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++)
          nine &&= state.world.hasData(cx + dx, cz + dz);
      }
      if (!nine)
        continue;
      const expected = neighbourhoodLight(state, cx, cz);
      const box = paddedBox(cx, cz);
      const seen = lastLight(jobs, cx, cz);
      for (let z = 0; z < box.size.z; z++) {
        for (let y = 0; y < box.size.y; y++) {
          for (let x = 0; x < box.size.x; x++) {
            const wy = box.min.y + y;
            // Under the world nothing is lit, above it the sky is open.
            const want = wy < 0 ? 0 : wy >= HEIGHT ? 0xF0 : expected(box.min.x + x, wy, box.min.z + z);
            if (seen[x + box.size.x * (y + box.size.y * z)] !== want)
              expect.fail(`chunk (${cx}, ${cz}) padded light at (${box.min.x + x}, ${wy}, ${box.min.z + z}): ${seen[x + box.size.x * (y + box.size.y * z)]} is not ${want}`);
          }
        }
      }
      checked++;
    }
    return checked;
  }

  /** A closed stone box with a `[x0, x1] × [4, 8] × [z0, z1]` air room, dug with `setBlock`, so the light follows. */
  function digRoom(state: GameState, x0: number, x1: number, z0: number, z1: number): void {
    for (let z = z0 - 1; z <= z1 + 1; z++) {
      for (let y = 3; y <= 9; y++) {
        for (let x = x0 - 1; x <= x1 + 1; x++) {
          const inside = x >= x0 && x <= x1 && z >= z0 && z <= z1 && y >= 4 && y <= 8;
          setBlock(state.world, x, y, z, inside ? Block.Air : Block.Stone);
        }
      }
    }
  }

  it('gives the torch key 6, light 14, and the rules of the other blocks', () => {
    expect(HOTBAR[5]).toBe(Block.Torch);
    expect(LIGHT_RULES.emission!(Block.Torch)).toBe(14);
    expect(LIGHT_RULES.opacity!(Block.Torch)).toBe(0);
    expect(LIGHT_RULES.opacity!(Block.Leaves)).toBe(1);
    expect(LIGHT_RULES.opacity!(Block.Air)).toBe(0);
    for (const id of Object.values(Block).filter(id => id !== Block.Air && id !== Block.Torch && id !== Block.Leaves))
      expect(LIGHT_RULES.opacity!(id)).toBe(15);
    for (const id of Object.values(Block).filter(id => id !== Block.Torch))
      expect(LIGHT_RULES.emission!(id)).toBe(0);
    expect(Object.keys(BLOCK_OPACITY).map(Number).sort()).toEqual([Block.Air, Block.Leaves, Block.Torch].sort());
    expect(Object.keys(BLOCK_EMISSION).map(Number)).toEqual([Block.Torch]);
    expect(LIGHT_RULES.sky).toBe(HEIGHT);
  });

  it('selects the torch with the slot6 action and places it', () => {
    const state = makeState();
    state.input = { isDown: () => false, justPressed: (a: MinecraftAction) => a === 'slot6' } as unknown as InputState<MinecraftAction>;
    inputSystem.run(state);
    expect(selectedBlock(state)).toBe(Block.Torch);
  });

  it('lights a chunk with its data and unlights it when the data unloads', () => {
    const state = makeState();
    const { dataStreamer, light } = state.world;
    expect(dataStreamer.loadedCount).toBeGreaterThan(0);
    for (const [coord] of dataStreamer.entries())
      expect(light.isLit(coord.x, 0, coord.z)).toBe(true);
    dataStreamer.unload(2, 0, 2);
    state.world.lightQueue.run(Infinity);
    expect(light.isLit(2, 0, 2)).toBe(false);
    expect(light.isLit(3, 0, 3)).toBe(true);
  });

  it('lights a chunk loaded from its saved copy on the main thread, with the same light as one generated', () => {
    const state = makeState(WIDE);
    const { dataStreamer, light } = state.world;
    setBlock(state.world, CHUNK + 5, 20, CHUNK + 5, Block.Torch);
    const before = light.getChunk(1, 0, 1)!.data.slice();
    dataStreamer.unload(1, 0, 1);
    expect(state.world.savedChunks.has(chunkKey(1, 1))).toBe(true);
    state.world.lightQueue.run(Infinity);
    expect(light.getChunk(1, 0, 1)).toBeUndefined();
    tick(state, 4);
    expect(dataStreamer.status(1, 0, 1)).toBe('loaded');
    expect(light.getChunk(1, 0, 1)!.data).toEqual(before);
  });

  it('lights a chunk the same with or without the light its job computed', () => {
    const withOwn = makeState();
    const without = makeState({ jobs: { coarse: coarseCached, mesh: meshChunk, generate: (cx, cz) => ({ cells: cachedData(cx, cz).cells }) } });
    for (const [coord] of withOwn.world.dataStreamer.entries())
      expect(without.world.light.getChunk(coord.x, 0, coord.z)!.data).toEqual(withOwn.world.light.getChunk(coord.x, 0, coord.z)!.data);
  });

  it('gives every mesh job the padded light of its 3 × 3 neighbourhood, after the spawn settles', () => {
    const jobs = recordingJobs();
    const state = makeState({ jobs });
    expect(expectPaddedLightsExact(state, jobs)).toBeGreaterThan(4);
  });

  it('keeps the padded light exact after a walk across chunk borders', () => {
    const jobs = recordingJobs();
    const state = makeState({ jobs });
    const pos = state.world.getStore(Position3DDef).get(state.playerId!)!;
    for (let step = 0; step < 4; step++) {
      pos.x += CHUNK;
      pos.z -= CHUNK / 2;
      settle(state);
    }
    expect(expectPaddedLightsExact(state, jobs)).toBeGreaterThan(4);
  }, 30_000);

  describe('on a budget of one chunk per tick', () => {
    /** How many loaded chunk columns are lit. */
    function litCount(state: GameState): number {
      let lit = 0;
      for (const [coord] of state.world.dataStreamer.entries()) {
        if (state.world.light.isLit(coord.x, 0, coord.z))
          lit++;
      }
      return lit;
    }

    it('lights at most one chunk per tick, and meshes a chunk only once it and its eight neighbours are lit', () => {
      const jobs = recordingJobs();
      const unlitAtMesh: string[] = [];
      let state: GameState | undefined;
      const mesh: TerrainJobs['mesh'] = (cx, cz, padded, openSides, light) => {
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!state!.world.light.isLit(cx + dx, 0, cz + dz))
              unlitAtMesh.push(chunkKey(cx, cz));
          }
        }
        return jobs.mesh(cx, cz, padded, openSides, light);
      };
      // Fewer chunks than the backlog that makes the world catch up.
      state = makeFreshState({ data: { loadRadius: 48, unloadRadius: 48 }, jobs: { ...jobs, mesh }, lightPerTick: 1 });
      let before = 0;
      let queued = 0;
      for (let i = 0; i < 400; i++) {
        tick(state);
        queued = Math.max(queued, state.world.lightQueue.size);
        const now = litCount(state);
        expect(now - before).toBeLessThanOrEqual(1);
        before = now;
      }
      expect(queued).toBeGreaterThan(1);
      settle(state);
      expect(state.world.lightQueue.size).toBe(0);
      expect(litCount(state)).toBe(state.world.dataStreamer.loadedCount);
      expect(jobs.meshCalls.length).toBeGreaterThan(4);
      expect(unlitAtMesh).toEqual([]);
      expect(expectPaddedLightsExact(state, jobs)).toBeGreaterThan(4);
    }, 30_000);

    it('lights up to the burst per tick while a long backlog waits, and settles', () => {
      const state = makeFreshState({ data: { loadRadius: 128, unloadRadius: 128 }, lightPerTick: 1 });
      let before = 0;
      let most = 0;
      for (let i = 0; i < 400; i++) {
        tick(state);
        const now = litCount(state);
        most = Math.max(most, now - before);
        before = now;
      }
      expect(most).toBe(LIGHT_BURST);
      settle(state);
      expect(state.world.lightQueue.size).toBe(0);
      expect(litCount(state)).toBe(state.world.dataStreamer.loadedCount);
    }, 30_000);

    it('lights a chunk edited while it waits from its edited cells', () => {
      const jobs = recordingJobs();
      const state = makeFreshState({ jobs, lightPerTick: 1 });
      let waiting: { x: number; z: number } | undefined;
      for (let i = 0; i < 60 && !waiting; i++) {
        tick(state);
        waiting = [...state.world.dataStreamer.entries()].map(([coord]) => coord).find(coord => !state.world.light.isLit(coord.x, 0, coord.z));
      }
      expect(waiting).toBeDefined();
      const x = waiting!.x * CHUNK + 8;
      const z = waiting!.z * CHUNK + 8;
      setBlock(state.world, x, HEIGHT - 2, z, Block.Torch);
      expect(state.world.light.isLit(waiting!.x, 0, waiting!.z)).toBe(false);
      settle(state);
      expect(state.world.light.block(x, HEIGHT - 2, z)).toBe(14);
      expect(state.world.light.block(x + 1, HEIGHT - 2, z)).toBe(13);
      expect(expectPaddedLightsExact(state, jobs)).toBeGreaterThan(4);
    }, 30_000);

    it('drops the light a chunk waits for when its data unloads first', () => {
      const state = makeFreshState({ lightPerTick: 1 });
      let waiting: { x: number; z: number } | undefined;
      for (let i = 0; i < 60 && !waiting; i++) {
        tick(state);
        waiting = [...state.world.dataStreamer.entries()].map(([coord]) => coord).find(coord => !state.world.light.isLit(coord.x, 0, coord.z));
      }
      expect(waiting).toBeDefined();
      const queued = state.world.lightQueue.size;
      state.world.dataStreamer.unload(waiting!.x, 0, waiting!.z);
      expect(state.world.lightQueue.size).toBe(queued - 1);
      expect(state.world.light.isLit(waiting!.x, 0, waiting!.z)).toBe(false);
    });
  });

  it('starts with an empty light store after a reset', () => {
    const state = makeState();
    expect(state.world.light.getChunk(3, 0, 3)).toBeDefined();
    resetGame(state);
    expect(state.world.light.getChunk(3, 0, 3)).toBeUndefined();
    expect(state.world.light.get(48, 10, 48)).toBe(0);
  });

  it('darkens a closed room underground and lights it with a torch, until the torch is broken', () => {
    const jobs = recordingJobs();
    const state = makeState({ ...WIDE, jobs });
    const { light } = state.world;
    digRoom(state, 20, 28, 20, 28);
    tick(state, 6);
    expect(light.get(24, 6, 24)).toBe(0);
    expect(seenAt(jobs, 1, 1, 24, 6, 24)).toBe(0);

    setBlock(state.world, 24, 4, 24, Block.Torch);
    expect(light.block(24, 4, 24)).toBe(14);
    expect(light.block(25, 4, 24)).toBe(13);
    expect(light.block(26, 4, 24)).toBe(12);
    expect(light.sky(25, 4, 24)).toBe(0);
    jobs.meshCalls.length = 0;
    tick(state, 4);
    expect(jobs.meshCalls).toContain('1,1');
    expect(seenAt(jobs, 1, 1, 25, 4, 24) & 15).toBe(13);
    expect(seenAt(jobs, 1, 1, 26, 4, 24) & 15).toBe(12);

    setBlock(state.world, 24, 4, 24, Block.Air);
    expect(light.get(25, 4, 24)).toBe(0);
    tick(state, 4);
    expect(seenAt(jobs, 1, 1, 25, 4, 24)).toBe(0);
    expect(seenAt(jobs, 1, 1, 24, 4, 24)).toBe(0);
  }, 30_000);

  it('remeshes the neighbour a torch lights across a border, though its cells did not change', () => {
    const jobs = recordingJobs();
    const state = makeState({ ...WIDE, jobs });
    digRoom(state, 12, 20, 20, 28);
    tick(state, 8);
    const gridVersion = version(state, 0, 1);
    const lightVersion = state.world.light.getChunk(0, 0, 1)!.version;
    jobs.meshCalls.length = 0;
    setBlock(state.world, 17, 4, 24, Block.Torch);
    expect(version(state, 0, 1)).toBe(gridVersion);
    expect(state.world.light.getChunk(0, 0, 1)!.version).toBeGreaterThan(lightVersion);
    tick(state, 4);
    expect(jobs.meshCalls).toContain('0,1');
    expect(seenAt(jobs, 0, 1, 15, 4, 24) & 15).toBe(12);
    expect(seenAt(jobs, 0, 1, 16, 4, 24) & 15).toBe(13);
  }, 30_000);

  /** The mesh job's colours for chunk column (`cx`, `cz`) as the world reads them now, lit or, with `lit` false, as if it carried no light. */
  function meshNow(state: GameState, cx: number, cz: number, lit = true): MeshData {
    const box = paddedBox(cx, cz);
    const cells = box.size.x * box.size.y * box.size.z;
    const padded = new Uint8Array(cells);
    state.world.grid.readRegion(box.min, box.size, padded);
    const light = lit ? new Uint8Array(cells) : undefined;
    if (light)
      state.world.light.readRegion(box.min, box.size, light);
    return meshChunk(cx, cz, padded, [], light);
  }

  /** The red channel at each corner of each upward face at `y`, keyed `cellX,cellZ,cornerX,cornerZ` in world cells, of the mesh of chunk column (`cx`, `cz`). */
  function floorReds(mesh: MeshData, cx: number, cz: number, y: number): Map<string, number> {
    const reds = new Map<string, number>();
    for (let q = 0; q < mesh.positions.length / 12; q++) {
      const corners = [0, 1, 2, 3].map(k => ({
        red: mesh.colors[(q * 4 + k) * 3]!,
        x: mesh.positions[(q * 4 + k) * 3]! + cx * CHUNK,
        y: mesh.positions[(q * 4 + k) * 3 + 1]!,
        z: mesh.positions[(q * 4 + k) * 3 + 2]! + cz * CHUNK,
      }));
      if (corners.some(corner => corner.y !== y))
        continue;
      const cellX = Math.min(...corners.map(corner => corner.x));
      const cellZ = Math.min(...corners.map(corner => corner.z));
      for (const corner of corners)
        reds.set(`${cellX},${cellZ},${corner.x},${corner.z}`, corner.red);
    }
    return reds;
  }

  it('shows a closed room dark, and the torch lighting the floor around it with its own faces unlit', () => {
    const state = makeState(WIDE);
    digRoom(state, 20, 28, 20, 28);
    tick(state, 6);
    const dark = floorReds(meshNow(state, 1, 1), 1, 1, 4);
    expect(dark.size).toBe(9 * 9 * 4);

    setBlock(state.world, 24, 4, 24, Block.Torch);
    const withTorch = meshNow(state, 1, 1);
    const torchReds = floorReds(withTorch, 1, 1, 4);
    const unlitTorch = meshNow(state, 1, 1, false);
    setBlock(state.world, 24, 4, 24, Block.Air);

    // Roof removed: the room is open to the sky, so every floor vertex shows its full colour.
    for (let z = 19; z <= 29; z++) {
      for (let x = 19; x <= 29; x++) {
        for (let y = 9; y < HEIGHT; y++)
          setBlock(state.world, x, y, z, Block.Air);
      }
    }
    const open = floorReds(meshNow(state, 1, 1), 1, 1, 4);
    expect(open.size).toBe(dark.size);
    for (const [key, red] of dark)
      expect(red / open.get(key)!, key).toBeLessThanOrEqual(0.05);

    let near = 0;
    for (const [key, red] of torchReds) {
      const [cellX, cellZ] = key.split(',').map(Number) as [number, number];
      const distance = Math.abs(cellX - 24) + Math.abs(cellZ - 24);
      if (distance > 2 || distance === 0)
        continue;
      near++;
      expect(red / open.get(key)!, key).toBeGreaterThanOrEqual(0.4);
    }
    expect(near).toBe(12 * 4);

    // The torch's faces are the quads whose four corners all lie on its cell.
    let torchQuads = 0;
    for (let q = 0; q < withTorch.positions.length / 12; q++) {
      const inside = [0, 1, 2, 3].every((k) => {
        const x = withTorch.positions[(q * 4 + k) * 3]! + CHUNK;
        const y = withTorch.positions[(q * 4 + k) * 3 + 1]!;
        const z = withTorch.positions[(q * 4 + k) * 3 + 2]! + CHUNK;
        return x >= 24 && x <= 25 && y >= 4 && y <= 5 && z >= 24 && z <= 25;
      });
      if (!inside)
        continue;
      torchQuads++;
      for (let c = q * 12; c < q * 12 + 12; c++)
        expect(withTorch.colors[c]).toBe(unlitTorch.colors[c]);
    }
    expect(torchQuads).toBe(5);
  }, 60_000);

  it('never brightens a vertex with light, keeps the full colour under open sky and dims some of the ground', () => {
    const state = makeState(WIDE);
    const mesh = meshNow(state, 1, 1);
    const unlit = meshNow(state, 1, 1, false);
    expect(mesh.colors.length).toBe(unlit.colors.length);
    let bright = 0;
    let dim = 0;
    for (let i = 0; i < mesh.colors.length; i++) {
      expect(mesh.colors[i]!).toBeLessThanOrEqual(unlit.colors[i]! + 1e-6);
      if (mesh.colors[i] === unlit.colors[i])
        bright++;
      else
        dim++;
    }
    expect(bright).toBeGreaterThan(0);
    expect(dim).toBeGreaterThan(0);
  });

  it('darkens the cells below a shaft when it is closed at the top', () => {
    const jobs = recordingJobs();
    const state = makeState({ ...WIDE, jobs });
    const { light } = state.world;
    digRoom(state, 20, 28, 20, 28);
    // A shaft walled off from the open terrain beside it, up to the sky.
    for (let y = 9; y < HEIGHT; y++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++)
          setBlock(state.world, 24 + dx, y, 24 + dz, dx === 0 && dz === 0 ? Block.Air : Block.Stone);
      }
    }
    expect(light.sky(24, 5, 24)).toBe(15);
    expect(light.sky(25, 5, 24)).toBe(14);
    tick(state, 4);
    expect(seenAt(jobs, 1, 1, 24, 5, 24) >> 4).toBe(15);

    setBlock(state.world, 24, HEIGHT - 1, 24, Block.Stone);
    expect(light.sky(24, 5, 24)).toBe(0);
    expect(light.sky(24, HEIGHT - 2, 24)).toBe(0);
    tick(state, 4);
    expect(seenAt(jobs, 1, 1, 24, 5, 24)).toBe(0);
  }, 30_000);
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
