import type { EntityId, EventBus } from '@pierre/ecs';
import type { FirstPersonRig } from '@pierre/ecs/modules/camera-3d';
import type { ChunkStreamer } from '@pierre/ecs/modules/chunk-streaming';
import type { InputState, MouseLookState } from '@pierre/ecs/modules/input';
import type { Vec3 } from '@pierre/ecs/modules/math';
import type { VoxelRayHit } from '@pierre/ecs/modules/voxel';

import type { BlockId } from './blocks';
import type { StreamOptions } from './data-streamer';
import type { MeshEntry, MeshStreamOptions } from './mesh-streamer';
import type { ChunkData, TerrainJobs } from './terrain-jobs';

import { EcsWorld } from '@pierre/ecs';
import { Camera3DDef, FirstPersonRigDef, makeCamera3D, makeFirstPersonRig } from '@pierre/ecs/modules/camera-3d';
import { degToRad } from '@pierre/ecs/modules/math';
import { Rotation3DDef } from '@pierre/ecs/modules/transform-3d';
import { VoxelGrid, VoxelLight } from '@pierre/ecs/modules/voxel';

import { Block, HOTBAR } from './blocks';
import {
  CameraTag,
  ChunkDef,
  ChunkTag,
  CooldownDef,
  GroundedDef,
  makeCooldown,
  PlayerTag,
  Position3DDef,
  ShapeAabb3DDef,
  Velocity3DDef,
} from './components';
import { makeDataStreamer } from './data-streamer';
import { inlineJobs } from './inline-jobs';
import { LightQueue } from './light-queue';
import { makeMeshStreamer, MESH_LOD_RADII } from './mesh-streamer';
import { CHUNK, chunkKey, chunkOf, HEIGHT, inMap, LIGHT_RULES, surfaceY } from './voxels';

export const WORLD_SEED = 1337;

/** Chunk columns the light store lights or unlights per streaming tick: one costs about a millisecond, and a sprint loads a chunk every few ticks. */
export const LIGHT_PER_TICK = 1;

/** The length a streaming tick stays under, in milliseconds: a light job starts only when it fits (see `LightQueue.run`). */
export const LIGHT_TICK_MS = 4;

// Physics (1 world unit = 1 block ≈ 1 m).
export const GRAVITY = 30;
export const WALK_SPEED = 5;
export const SPRINT_SPEED = 8;
export const JUMP_IMPULSE = 9.5;
export const MAX_FALL_SPEED = 50;
export const AIR_CONTROL = 0.1;

// Player: a 0.6 × 1.8 × 0.6 box, camera 0.7 above its centre.
export const PLAYER_W = 0.6;
export const PLAYER_H = 1.8;
export const PLAYER_EYE = 0.7;
export const REACH = 6;
export const ACTION_COOLDOWN_MS = 220;
export const RESPAWN_Y = -10;

/** The camera's clip planes: far reaches past the mesh load radius, near is as close as the depth buffer holds at that range. */
export const CAMERA_NEAR = 0.1;
export const CAMERA_FAR = 1100;

export const MOUSE_SENSITIVITY = 0.0022;
export const VIEW_W = 800;
export const VIEW_H = 640;

export type MinecraftAction = 'back' | 'break' | 'forward' | 'jump' | 'left' | 'place' | 'reset' | 'right' | 'slot1' | 'slot2' | 'slot3' | 'slot4' | 'slot5' | 'slot6' | 'sprint';

export type MinecraftEvent = { type: 'BlockBroken'; block: number } | { type: 'BlockPlaced'; block: number };

/** The block column the player starts from (and returns to) and the chunk holding it. */
export const SPAWN_X = 48;
export const SPAWN_Z = 48;

/** What a world streams with: where its chunks are generated and meshed, and the radii and budgets of the data and mesh streamers, the levels of detail included. */
export interface WorldOptions {
  data?: StreamOptions;
  /** Default: `inlineJobs(WORLD_SEED)`, on the calling thread. */
  jobs?: TerrainJobs;
  /** Chunk columns lit or unlit per tick. Default {@link LIGHT_PER_TICK}. */
  lightPerTick?: number;
  /** The length, in milliseconds, a streaming tick keeps its light jobs within. Default {@link LIGHT_TICK_MS}. */
  lightTickMs?: number;
  mesh?: MeshStreamOptions;
}

/**
 * The game's world: the ECS world plus the voxel grid, the streamer that fills
 * the grid with the chunk columns around the player, and the streamer that
 * meshes them, near ones one by one and far ones in coarser nodes, for the chunk
 * entities the renderer draws.
 */
export class VoxelWorld extends EcsWorld {
  /** Chunk entity by `nodeKey(x, z, level)`, one per shown mesh node. */
  readonly chunkEntities = new Map<string, EntityId>();
  readonly dataStreamer: ChunkStreamer<ChunkData>;
  /** The `chunkKey` of every chunk column the player changed a block in this session; only these are kept when their data unloads. */
  readonly editedChunks = new Set<string>();
  /** One chunk tall: a chunk is a full column of the world. */
  readonly grid = new VoxelGrid({ chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK }, idType: 'uint8' });
  /** Whether the chunk column `(cx, cz)` has its data loaded: what collision and picking read, and the only way to tell, since a column of air creates no grid chunk. */
  readonly hasData = (cx: number, cz: number): boolean => this.dataStreamer.status(cx, 0, cz) === 'loaded';
  /** The light of the loaded chunk columns: added after their data, removed after it unloads (both through `lightQueue`), and kept up to date by `setBlock`. */
  readonly light = new VoxelLight(this.grid, LIGHT_RULES);
  /** How many chunk columns `lightQueue` runs per streaming tick. */
  readonly lightPerTick: number;
  /** The chunk columns whose light is added or removed on the coming ticks, `lightPerTick` at a time. */
  readonly lightQueue = new LightQueue(this.light);
  /** The length, in milliseconds, a streaming tick keeps its light jobs within. */
  readonly lightTickMs: number;
  readonly meshStreamer: ChunkStreamer<MeshEntry>;

  /** The coarsest level of the mesh streamer's nodes: its `lodRadii` count. */
  readonly meshTopLevel: number;

  /**
   * What each level-0 chunk's latest mesh job was built from, by `chunkKey`: the
   * grid and light versions and the sides opened towards coarser nodes (a bit
   * mask, see mesh-streamer.ts). Any having moved on means the mesh is stale.
   */
  readonly meshVersions = new Map<string, { cx: number; cz: number; lightVersion: number; sides: number; version: number }>();

  /** The cells of each edited chunk column that has unloaded, by `chunkKey`; its next load returns them instead of generating. */
  readonly savedChunks = new Map<string, Uint8Array>();

  constructor(options: WorldOptions = {}) {
    super();
    this.registerComponent(Position3DDef);
    this.registerComponent(Rotation3DDef);
    this.registerComponent(Velocity3DDef);
    this.registerComponent(ShapeAabb3DDef);
    this.registerComponent(GroundedDef);
    this.registerComponent(ChunkDef);
    this.registerComponent(CooldownDef);
    this.registerComponent(Camera3DDef);
    this.registerComponent(FirstPersonRigDef);
    this.registerTag(PlayerTag);
    this.registerTag(CameraTag);
    this.registerTag(ChunkTag);
    const jobs = options.jobs ?? inlineJobs(WORLD_SEED);
    this.lightPerTick = options.lightPerTick ?? LIGHT_PER_TICK;
    this.lightTickMs = options.lightTickMs ?? LIGHT_TICK_MS;
    this.meshTopLevel = (options.mesh?.lodRadii ?? MESH_LOD_RADII).length;
    this.dataStreamer = makeDataStreamer(this, jobs, options.data);
    this.meshStreamer = makeMeshStreamer(this, jobs, options.mesh);
  }
}

export interface GameState {
  cameraId: EntityId | null;
  dtMs: number;
  events: EventBus<MinecraftEvent>;
  /** The beacon's world point, set when the player is first placed after a reset; `null` until then. */
  home: Vec3 | null;
  input: InputState<MinecraftAction>;
  look: MouseLookState;
  playerId: EntityId | null;
  /** Hotbar slot in use. */
  selected: number;
  /** Whether the player is held still above the spawn column until its chunk's data is loaded. */
  spawning: boolean;
  /** The block under the crosshair, refreshed every frame after the camera is posed. */
  target: VoxelRayHit | null;
  world: VoxelWorld;
}

export function makeWorld(options?: WorldOptions): VoxelWorld {
  return new VoxelWorld(options);
}

export function playerLook(state: GameState): FirstPersonRig | undefined {
  return state.cameraId == null ? undefined : state.world.getStore(FirstPersonRigDef).get(state.cameraId);
}

export function selectedBlock(state: GameState): BlockId {
  return HOTBAR[state.selected] ?? Block.Grass;
}

/**
 * Where a fresh or respawned player waits: above the spawn column, so the
 * streamer, which follows the player, loads the spawn chunk first.
 */
export function spawnHold(): Vec3 {
  return { x: SPAWN_X + 0.5, y: HEIGHT, z: SPAWN_Z + 0.5 };
}

/** Hold the player above the spawn column, still, until `placeAtSpawn` finds its chunk loaded. */
export function respawn(state: GameState): void {
  state.spawning = true;
  if (state.playerId == null)
    return;
  const pos = state.world.getStore(Position3DDef).get(state.playerId);
  const vel = state.world.getStore(Velocity3DDef).get(state.playerId);
  if (pos)
    Object.assign(pos, spawnHold());
  if (vel)
    Object.assign(vel, { vx: 0, vy: 0, vz: 0 });
}

/**
 * Once the spawn chunk's data is loaded, stand the player on the surface of the
 * spawn column and end the hold; the first placement after a reset also sets
 * the home beacon above it. Returns whether the player was placed.
 */
export function placeAtSpawn(state: GameState): boolean {
  const world = state.world;
  if (!state.spawning || state.playerId == null || !world.hasData(chunkOf(SPAWN_X), chunkOf(SPAWN_Z)))
    return false;
  const pos = world.getStore(Position3DDef).get(state.playerId);
  if (!pos)
    return false;
  Object.assign(pos, { x: SPAWN_X + 0.5, y: surfaceY(world.grid, SPAWN_X, SPAWN_Z) + PLAYER_H / 2 + 0.05, z: SPAWN_Z + 0.5 });
  const vel = world.getStore(Velocity3DDef).get(state.playerId);
  if (vel)
    Object.assign(vel, { vx: 0, vy: 0, vz: 0 });
  state.home ??= { x: pos.x, y: pos.y + 6, z: pos.z };
  state.spawning = false;
  return true;
}

function spawnPlayer(state: GameState): EntityId {
  const world = state.world;
  const id = world.createEntity();
  world.getStore(Position3DDef).set(id, spawnHold());
  world.getStore(Velocity3DDef).set(id, { vx: 0, vy: 0, vz: 0 });
  world.getStore(ShapeAabb3DDef).set(id, { d: PLAYER_W, h: PLAYER_H, w: PLAYER_W });
  world.getStore(GroundedDef).set(id, { onGround: false });
  world.getStore(CooldownDef).set(id, makeCooldown(0));
  world.getTag(PlayerTag).add(id);
  return id;
}

function spawnCamera(state: GameState): EntityId {
  const id = state.world.createEntity();
  state.world.getStore(Camera3DDef).set(id, makeCamera3D({
    far: CAMERA_FAR,
    fovY: degToRad(70),
    near: CAMERA_NEAR,
    viewportH: VIEW_H,
    viewportW: VIEW_W,
  }));
  state.world.getStore(FirstPersonRigDef).set(id, makeFirstPersonRig({ eyeHeight: PLAYER_EYE }));
  state.world.getTag(CameraTag).add(id);
  return id;
}

/**
 * Change one block inside a loaded chunk. The grid gives new versions to the
 * chunk holding it and to the neighbours across any border it sits on, and the
 * light store relights around it and versions the chunks whose light changed;
 * `reloadStaleMeshes` (mesh-streamer.ts) compares them with the versions the
 * meshes were built from to know which chunks to remesh. Only the chunk holding
 * the block is marked edited (and so kept when it unloads): a neighbour's cells
 * are unchanged and regenerate the same.
 */
export function setBlock(world: VoxelWorld, x: number, y: number, z: number, id: number): void {
  if (!inMap(world.hasData, x, y, z))
    return;
  const previous = world.grid.get(x, y, z);
  world.grid.set(x, y, z, id);
  // A chunk still waiting for its light is lit from its cells, which this edit changed.
  world.lightQueue.invalidate(chunkOf(x), chunkOf(z));
  world.light.updateCell(x, y, z, previous);
  world.editedChunks.add(chunkKey(chunkOf(x), chunkOf(z)));
}

/** Tear the world down: forget every edit, unload every mesh and chunk, then start a player held above the spawn column until its chunk streams in. */
export function resetGame(state: GameState): void {
  const world = state.world;
  world.meshStreamer.clear();
  // Before the data streamer unloads its chunks, so each of them finds the light store and its queue already empty.
  world.lightQueue.clear();
  world.light.clear();
  world.dataStreamer.clear();
  // After the clear, which saves the edited chunks it unloads.
  world.editedChunks.clear();
  world.savedChunks.clear();
  world.clearAll();
  state.events.clear();
  world.grid.clear();
  world.chunkEntities.clear();
  world.meshVersions.clear();
  state.selected = 0;
  state.target = null;
  state.home = null;
  state.spawning = true;
  state.playerId = spawnPlayer(state);
  state.cameraId = spawnCamera(state);
}
