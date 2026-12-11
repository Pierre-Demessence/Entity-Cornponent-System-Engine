import type { StreamOptions } from './data-streamer';
import type { VoxelWorld } from './game';
import type { CoarseEdit, MeshData, TerrainJobs } from './terrain-jobs';

import { ChunkStreamer } from '@pierre/ecs/modules/chunk-streaming';
import { VOXEL_MAX_CHUNK_COORD, VoxelFace } from '@pierre/ecs/modules/voxel';

import { ChunkDef, ChunkTag, Position3DDef, ShapeAabb3DDef } from './components';
import { paddedBox } from './terrain-jobs';
import { CHUNK, chunkKey, HEIGHT, nodeKey } from './voxels';

/** World units, box distance from the player: nodes are meshed this far and dropped past the unload radius. */
export const MESH_LOAD_RADIUS = 1024;
export const MESH_UNLOAD_RADIUS = 1088;
/** How far each level of detail reaches (see `ChunkStreamerOptions.lodRadii`): levels 0 to 3, whose blocks are 1, 2, 4 and 8 wide. */
export const MESH_LOD_RADII: readonly number[] = [128, 256, 512];
/** World units a player must pass a level's radius before its nodes merge back, so walking along a ring edge swaps nothing. */
export const MESH_LOD_MARGIN = 16;
/** Meshing jobs running or waiting to be applied, and meshes applied per tick. */
export const MESH_IN_FLIGHT = 2;
export const MESH_APPLIED_PER_TICK = 2;

/** A mesh streamer's radii and budgets; with `lodRadii` empty every node is one chunk column. */
export interface MeshStreamOptions extends StreamOptions {
  /** World units a source must pass a level's radius before its nodes merge back. Default {@link MESH_LOD_MARGIN}. */
  lodMargin?: number;
  /** How far each level of detail reaches, ascending and below `loadRadius`. Default {@link MESH_LOD_RADII}. */
  lodRadii?: readonly number[];
}

/** A node's mesh with the grid version of the cells it was built from (always `0` for a coarse node, which no edit reaches). */
export interface MeshEntry {
  mesh: MeshData;
  version: number;
}

/** The four sides a level-0 mesh opens towards coarser nodes, as the bits of a mask. */
const SIDES = [
  { dx: -1, dz: 0, face: VoxelFace.NegX },
  { dx: 1, dz: 0, face: VoxelFace.PosX },
  { dx: 0, dz: -1, face: VoxelFace.NegZ },
  { dx: 0, dz: 1, face: VoxelFace.PosZ },
] as const;

function isThenable<T>(value: PromiseLike<T> | T): value is PromiseLike<T> {
  return typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function';
}

/** Whether a coarser node covers chunk column (`cx`, `cz`): in the wanted layout, or still shown while a swap waits. */
function isCoarseAt(world: VoxelWorld, cx: number, cz: number): boolean {
  const wanted = world.meshStreamer.levelOf(cx, 0, cz);
  if (wanted !== undefined && wanted > 0)
    return true;
  for (let level = 1; level <= world.meshTopLevel; level++) {
    if (world.chunkEntities.has(nodeKey(cx >> level, cz >> level, level)))
      return true;
  }
  return false;
}

/** The sides of level-0 chunk (`cx`, `cz`) that face a coarser node, as a bit mask over {@link SIDES}. */
export function openSideMask(world: VoxelWorld, cx: number, cz: number): number {
  let mask = 0;
  for (const [bit, side] of SIDES.entries()) {
    if (isCoarseAt(world, cx + side.dx, cz + side.dz))
      mask |= 1 << bit;
  }
  return mask;
}

/** How many nodes are shown at each level, from level 0 to the top level (`world.meshTopLevel`); levels with none count 0. */
export function nodesPerLevel(world: VoxelWorld): number[] {
  const counts: number[] = Array.from<number>({ length: world.meshTopLevel + 1 }).fill(0);
  const chunks = world.getStore(ChunkDef);
  for (const id of world.chunkEntities.values()) {
    const chunk = chunks.get(id);
    if (chunk)
      counts[chunk.level] = (counts[chunk.level] ?? 0) + 1;
  }
  return counts;
}

/** The faces a side mask opens. */
export function facesOf(mask: number): VoxelFace[] {
  return SIDES.filter((_, bit) => (mask & (1 << bit)) !== 0).map(side => side.face);
}

/**
 * The cells of every edited chunk column of the level-`level` node (`x`, `z`), as
 * fresh arrays: a worker job moves their buffers away, so nothing handed out
 * may be the grid's storage or a saved copy, and each call copies again. A column
 * whose data is loaded is read from the grid, any other from its saved copy.
 */
function editsOf(world: VoxelWorld, x: number, z: number, level: number): CoarseEdit[] {
  const span = 1 << level;
  const edits: CoarseEdit[] = [];
  for (let j = 0; j < span; j++) {
    for (let i = 0; i < span; i++) {
      const cx = x * span + i;
      const cz = z * span + j;
      const key = chunkKey(cx, cz);
      if (!world.editedChunks.has(key))
        continue;
      const cells = world.hasData(cx, cz)
        ? world.grid.readRegion({ x: cx * CHUNK, y: 0, z: cz * CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK }, new Uint8Array(CHUNK * HEIGHT * CHUNK))
        : world.savedChunks.get(key)?.slice();
      if (cells)
        edits.push({ cells: cells as Uint8Array, cx, cz });
    }
  }
  return edits;
}

/**
 * The streamer of the world's meshes. Near the player a node is one chunk column
 * meshed once the data and light of the column and its eight neighbours are loaded; farther
 * out a node covers `2^level` columns per side, built from generated terrain
 * with the player's edits laid over it, and drawn with blocks `2^level` wide.
 * Each shown node has one chunk entity for the renderer, whose `mesh` counter
 * moves each time a new mesh is applied; the old mesh stays until the new one
 * arrives. A level-0 mesh opens its side towards a coarser neighbour, so the
 * walls there hide the crack between the two. Mesh arrays stay in the streamer.
 */
export function makeMeshStreamer(world: VoxelWorld, jobs: TerrainJobs, options: MeshStreamOptions = {}): ChunkStreamer<MeshEntry> {
  return new ChunkStreamer<MeshEntry>({
    chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK },
    loadRadius: options.loadRadius ?? MESH_LOAD_RADIUS,
    lodMargin: options.lodMargin ?? MESH_LOD_MARGIN,
    lodRadii: options.lodRadii ?? MESH_LOD_RADII,
    maxAppliedPerUpdate: options.maxAppliedPerUpdate ?? MESH_APPLIED_PER_TICK,
    maxInFlight: options.maxInFlight ?? MESH_IN_FLIGHT,
    unloadRadius: options.unloadRadius ?? MESH_UNLOAD_RADIUS,
    bounds: {
      max: { x: VOXEL_MAX_CHUNK_COORD, y: 0, z: VOXEL_MAX_CHUNK_COORD },
      min: { x: -VOXEL_MAX_CHUNK_COORD, y: 0, z: -VOXEL_MAX_CHUNK_COORD },
    },
    ready: (coord, level) => level > 0 || hasNineLoaded(world, coord.x, coord.z),
    load: (coord, level) => {
      const { x: cx, z: cz } = coord;
      if (level > 0) {
        const coarse = jobs.coarse(cx, cz, level, editsOf(world, cx, cz, level));
        return isThenable(coarse) ? coarse.then(mesh => ({ mesh, version: 0 })) : { mesh: coarse, version: 0 };
      }
      const version = world.grid.getChunk(cx, 0, cz)?.version ?? 0;
      const lightVersion = world.light.getChunk(cx, 0, cz)?.version ?? 0;
      const sides = openSideMask(world, cx, cz);
      world.meshVersions.set(chunkKey(cx, cz), { cx, cz, lightVersion, sides, version });
      const box = paddedBox(cx, cz);
      const cells = box.size.x * box.size.y * box.size.z;
      const padded = new Uint8Array(cells);
      world.grid.readRegion(box.min, box.size, padded);
      const light = new Uint8Array(cells);
      world.light.readRegion(box.min, box.size, light);
      const result = jobs.mesh(cx, cz, padded, facesOf(sides), light);
      return isThenable(result) ? result.then(mesh => ({ mesh, version })) : { mesh: result, version };
    },
    onError: (coord, error, level) => {
      console.error(`level ${level} node (${coord.x}, ${coord.z}) failed to mesh`, error);
    },
    onLoad: (coord, _value, _previous, level) => {
      const key = nodeKey(coord.x, coord.z, level);
      const span = 1 << level;
      let id = world.chunkEntities.get(key);
      if (id === undefined) {
        id = world.createEntity();
        world.getStore(ChunkDef).set(id, { cx: coord.x, cz: coord.z, level, mesh: 0, visible: 1 });
        world.getStore(Position3DDef).set(id, { x: (coord.x + 0.5) * span * CHUNK, y: HEIGHT / 2, z: (coord.z + 0.5) * span * CHUNK });
        world.getStore(ShapeAabb3DDef).set(id, { d: span * CHUNK, h: HEIGHT, w: span * CHUNK });
        world.getTag(ChunkTag).add(id);
        world.chunkEntities.set(key, id);
      }
      const chunk = world.getStore(ChunkDef).get(id);
      if (chunk)
        chunk.mesh += 1;
    },
    onUnload: (coord, _value, level) => {
      const key = nodeKey(coord.x, coord.z, level);
      const id = world.chunkEntities.get(key);
      if (id !== undefined)
        world.destroyEntity(id);
      world.chunkEntities.delete(key);
    },
  });
}

/** Whether the data and the light of column (`cx`, `cz`) and of the eight around it are loaded: what a level-0 mesh job reads, the light final once the eight around are lit. */
function hasNineLoaded(world: VoxelWorld, cx: number, cz: number): boolean {
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (world.dataStreamer.status(cx + dx, 0, cz + dz) !== 'loaded' || !world.light.isLit(cx + dx, 0, cz + dz))
        return false;
    }
  }
  return true;
}

/**
 * Asks for a new mesh of every level-0 chunk the layout wants at level 0 whose
 * grid or light version is no longer the one its running or applied mesh was built
 * from, which is how an edit of a block in it or beside it, or a change of light
 * in or beside it, reaches the mesh, and of
 * every one whose sides towards coarser nodes are no longer the ones it was
 * meshed with. A chunk whose job is running gets one more run after it; one
 * meshed keeps its mesh until the new one is applied, which waits for the data
 * around it to be loaded.
 */
export function reloadStaleMeshes(world: VoxelWorld): void {
  for (const [key, { cx, cz, lightVersion, sides, version }] of world.meshVersions) {
    if (world.meshStreamer.status(cx, 0, cz) === 'unloaded') {
      world.meshVersions.delete(key);
      continue;
    }
    // A chunk the layout no longer wants at level 0 is about to be replaced: a new mesh would only delay the nodes that replace it.
    if (world.meshStreamer.levelOf(cx, 0, cz) !== 0)
      continue;
    if ((world.grid.getChunk(cx, 0, cz)?.version ?? 0) !== version
      || (world.light.getChunk(cx, 0, cz)?.version ?? 0) !== lightVersion
      || openSideMask(world, cx, cz) !== sides) {
      world.meshStreamer.reload(cx, 0, cz);
    }
  }
}
