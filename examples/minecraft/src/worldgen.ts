import { fbm2D, fbm3D, perlin2D, simplex3D, valueNoise2D } from '@pierre/ecs/modules/noise';

import { Block } from './blocks';
import { CHUNK, HEIGHT } from './voxels';

export const SEA_LEVEL = 14;
const CAVE_THRESHOLD = 0.62;
const TREE_CHANCE = 0.012;
/** How far a canopy reaches from its trunk, in cells: a tree rooted this close outside a region still touches it. */
const TREE_REACH = 2;

/** Terrain surface height at a column: fractal hills, a broad biome mask lifting mountains, fine perlin detail. */
export function heightAt(x: number, z: number, seed: number): number {
  const hills = fbm2D(x * 0.018, z * 0.018, { octaves: 4, seed });
  const mountains = Math.max(0, valueNoise2D(x * 0.008, z * 0.008, seed + 101) - 0.45) * 2.2;
  const detail = perlin2D(x * 0.12, z * 0.12, seed + 7);
  return SEA_LEVEL + hills * 9 + mountains * 14 + detail * 1.2;
}

/**
 * The `CHUNK` × `HEIGHT` × `CHUNK` column of chunk (`cx`, `cz`) from `seed`, laid
 * out as the voxel grid reads a region (x fastest, then y, then z). Each chunk
 * is generated alone and the result does not depend on which others exist: see
 * {@link generateRegion}.
 */
export function generateChunk(cx: number, cz: number, seed: number): Uint8Array {
  return generateRegion(cx * CHUNK, cz * CHUNK, CHUNK, CHUNK, seed);
}

/**
 * The `width` × `HEIGHT` × `depth` block of columns whose minimum corner is the
 * world column (`x0`, `z0`), from `seed`: a 3D density (height gradient plus
 * `fbm3D`) carves overhangs, `simplex3D` tunnels caves under the surface, then
 * grass, dirt and sand shores are laid on the top, then trees. Ground is per
 * column. A tree is rooted on tree-free grass, drawn from a hash of its column
 * and `seed`, and its canopy may cross the region's border, so every column up
 * to {@link TREE_REACH} cells outside is considered: the cells of any region are
 * the same however the world is cut into regions.
 */
export function generateRegion(x0: number, z0: number, width: number, depth: number, seed: number): Uint8Array {
  const pw = width + 2 * TREE_REACH;
  const pd = depth + 2 * TREE_REACH;
  const ground = new Uint8Array(pw * HEIGHT * pd);
  for (let lz = 0; lz < pd; lz++) {
    for (let lx = 0; lx < pw; lx++)
      fillGroundColumn(ground, pw, lx, lz, x0 - TREE_REACH + lx, z0 - TREE_REACH + lz, seed);
  }

  const out = new Uint8Array(width * HEIGHT * depth);
  for (let z = 0; z < depth; z++) {
    for (let y = 0; y < HEIGHT; y++) {
      const from = TREE_REACH + pw * (y + HEIGHT * (z + TREE_REACH));
      out.set(ground.subarray(from, from + width), width * (y + HEIGHT * z));
    }
  }

  for (let lz = 0; lz < pd; lz++) {
    for (let lx = 0; lx < pw; lx++) {
      const hash = hashColumn(x0 - TREE_REACH + lx, z0 - TREE_REACH + lz, seed);
      if (hash / 0x100000000 >= TREE_CHANCE)
        continue;
      const top = groundTop(ground, pw, lx, lz);
      if (ground[lx + pw * (top + HEIGHT * lz)] !== Block.Grass || top + 8 >= HEIGHT)
        continue;
      plantTree(out, ground, { depth, pw, width }, lx, lz, top, 4 + (hash & 1));
    }
  }
  return out;
}

/** Stone under the surface, carved by caves, then the top turned to sand or grass: the ground of one world column. */
function fillGroundColumn(ground: Uint8Array, pw: number, lx: number, lz: number, wx: number, wz: number, seed: number): void {
  const h = heightAt(wx, wz, seed);
  const at = (y: number): number => lx + pw * (y + HEIGHT * lz);
  let top = 0;
  for (let y = 0; y < HEIGHT; y++) {
    const overhang = fbm3D(wx * 0.04, y * 0.06, wz * 0.04, { octaves: 3, seed: seed + 31 });
    const density = (h - y) / 6 + overhang * 0.7;
    if (density <= 0 && y > 0)
      continue;
    const cave = y > 2 && y < h - 3 && simplex3D(wx * 0.07, y * 0.1, wz * 0.07, seed + 57) > CAVE_THRESHOLD;
    if (!cave) {
      ground[at(y)] = Block.Stone;
      top = y;
    }
  }
  if (top < 1)
    return;
  if (top <= SEA_LEVEL - 3) {
    ground[at(top)] = Block.Sand;
    return;
  }
  // Only stone that sees the sky becomes grass; high peaks stay bare.
  if (top < SEA_LEVEL + 15) {
    ground[at(top)] = Block.Grass;
    for (let d = 1; d <= 3; d++) {
      if (ground[at(top - d)] === Block.Stone)
        ground[at(top - d)] = Block.Dirt;
    }
  }
}

/** Y of the highest solid cell of a padded ground column. */
function groundTop(ground: Uint8Array, pw: number, lx: number, lz: number): number {
  for (let y = HEIGHT - 1; y > 0; y--) {
    if (ground[lx + pw * (y + HEIGHT * lz)] !== Block.Air)
      return y;
  }
  return 0;
}

interface RegionShape {
  depth: number;
  /** Width of the padded ground, which is also its x stride. */
  pw: number;
  width: number;
}

/**
 * Lay one tree rooted at padded column (`lx`, `lz`) into `out`. Wood wins over
 * leaves, and leaves fill only cells the tree-free ground leaves open, so the
 * result is the same whichever tree is laid first.
 */
function plantTree(out: Uint8Array, ground: Uint8Array, shape: RegionShape, lx: number, lz: number, top: number, trunk: number): void {
  const { depth, pw, width } = shape;
  const ox = lx - TREE_REACH;
  const oz = lz - TREE_REACH;
  const inside = (x: number, z: number): boolean => x >= 0 && x < width && z >= 0 && z < depth;
  if (inside(ox, oz)) {
    for (let y = 1; y <= trunk; y++)
      out[ox + width * (top + y + HEIGHT * oz)] = Block.Wood;
  }
  for (let dx = -TREE_REACH; dx <= TREE_REACH; dx++) {
    for (let dz = -TREE_REACH; dz <= TREE_REACH; dz++) {
      if (!inside(ox + dx, oz + dz))
        continue;
      for (let dy = trunk - 1; dy <= trunk + 1; dy++) {
        const reach = Math.abs(dx) + Math.abs(dz) + (dy === trunk + 1 ? 1 : 0);
        if (reach > 3)
          continue;
        const cell = (ox + dx) + width * (top + dy + HEIGHT * (oz + dz));
        const open = ground[(lx + dx) + pw * (top + dy + HEIGHT * (lz + dz))] === Block.Air;
        if (open && out[cell] !== Block.Wood)
          out[cell] = Block.Leaves;
      }
    }
  }
}

/** A well-mixed unsigned 32-bit integer of a world column and the seed (the murmur3 finalizer), so a tree never depends on generation order. */
function hashColumn(x: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 0x85EBCA6B) ^ Math.imul(z | 0, 0xC2B2AE35) ^ Math.imul(seed | 0, 0x27D4EB2F);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85EBCA6B);
  h ^= h >>> 13;
  h = Math.imul(h, 0xC2B2AE35);
  h ^= h >>> 16;
  return h >>> 0;
}
