import type { Vec3 } from '../math';
import type { VoxelMesh } from './geometry';
import type { VoxelQuads, VoxelRegion, VoxelSource } from './mesher';

import { describe, expect, it } from 'vitest';

import { downsampleVoxels, voxelArraySource } from './downsample';
import { voxelQuadsToMesh } from './geometry';
import { meshGreedyQuads, meshVisibleFaces, VoxelFace } from './mesher';

/**
 * Two regions of one terrain side by side along a border plane, the nearer one at
 * a finer level of detail than the other. Each side of the border is described in
 * a local frame: `a` runs across the border (negative on the fine side, the
 * border plane at `a = 0`) and `b` along it.
 */
interface Side {
  /** The world axis across the border: 0 for x, 2 for z. */
  axis: 0 | 2;
  /** Which way the fine region looks at the coarse one: `1` for +, `-1` for −. */
  direction: 1 | -1;
  face: VoxelFace;
  label: string;
  local: (x: number, z: number) => readonly [number, number];
}

const SIDES: readonly Side[] = [
  { axis: 0, direction: 1, face: VoxelFace.PosX, label: '+x', local: (x, z) => [x, z] },
  { axis: 0, direction: -1, face: VoxelFace.NegX, label: '-x', local: (x, z) => [-1 - x, z] },
  { axis: 2, direction: 1, face: VoxelFace.PosZ, label: '+z', local: (x, z) => [z, x] },
  { axis: 2, direction: -1, face: VoxelFace.NegZ, label: '-z', local: (x, z) => [-1 - z, x] },
];

const LEVEL_PAIRS: readonly (readonly [number, number])[] = [[0, 1], [0, 3], [1, 2], [2, 3]];

/** Cells along the border, across it (each side half of it) and up. */
const ALONG = 32;
const HALF = 16;
const HEIGHT = 64;

const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/**
 * The terrain's height at a column: a slope along the border, a cliff on each side
 * of it, and a trench behind the coarse side's border with a one-column-wide ridge
 * that a coarser level loses.
 */
function surface(a: number, b: number): number {
  let h = 10 + Math.floor(b / 4);
  if (b < 8 && a >= 0)
    h = a === 0 && b % 2 === 1 ? h + 4 : 1;
  if (b >= 8 && b < 16 && a < 0)
    h += 12; // the fine side stands above the coarse one
  if (b >= 16 && b < 24 && a >= 0)
    h += 12; // the coarse side stands above the fine one
  return h;
}

function terrain(side: Side): VoxelSource {
  return {
    get(x, y, z) {
      const [a, b] = side.local(x, z);
      return y >= 0 && y < surface(a, b) ? 1 : 0;
    },
  };
}

/** A box of the world, `across` cells across the border and `ALONG` along it, starting at world `acrossMin`. */
function box(side: Side, acrossMin: number, across: number): VoxelRegion {
  return side.axis === 0
    ? { min: v3(acrossMin, 0, 0), size: v3(across, HEIGHT, ALONG) }
    : { min: v3(0, 0, acrossMin), size: v3(ALONG, HEIGHT, across) };
}

interface Level {
  level: number;
  /** The region to mesh, in cells of this level. */
  region: VoxelRegion;
  source: VoxelSource;
}

/** The terrain of `world` shrunk to `level` and offered as an array source, as a coarse chunk worker would. */
function levelOf(side: Side, world: VoxelRegion, source: VoxelRegion, level: number): Level {
  const scale = 2 ** level;
  const data = downsampleVoxels(terrain(side), source, level);
  const cells = (v: Vec3): Vec3 => v3(v.x / scale, v.y / scale, v.z / scale);
  return {
    level,
    region: { min: cells(world.min), size: cells(world.size) },
    source: voxelArraySource(data, cells(source.min), cells(source.size)),
  };
}

type Mesher = typeof meshGreedyQuads;

/** One border-plane quad's unit squares, keyed by the normal's sign along the border axis. */
function coverage(mesh: VoxelMesh, quads: VoxelQuads, level: number, side: Side): Set<string> {
  const covered = new Set<string>();
  const scale = 2 ** level;
  const along = side.axis === 0 ? 2 : 0;
  const base = [quads.min.x * scale, quads.min.y * scale, quads.min.z * scale];
  for (let q = 0; q < quads.count; q++) {
    const sign = mesh.normals[q * 12 + side.axis]!;
    if (sign === 0)
      continue;
    let b0 = Infinity;
    let b1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    let onBorder = true;
    for (let k = 0; k < 4; k++) {
      const p = (q * 4 + k) * 3;
      if (base[side.axis]! + mesh.positions[p + side.axis]! !== 0)
        onBorder = false;
      const b = base[along]! + mesh.positions[p + along]!;
      const y = base[1]! + mesh.positions[p + 1]!;
      b0 = Math.min(b0, b);
      b1 = Math.max(b1, b);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    if (!onBorder)
      continue;
    for (let b = b0; b < b1; b++) {
      for (let y = y0; y < y1; y++)
        covered.add(`${sign}:${b},${y}`);
    }
  }
  return covered;
}

/** The terrain's height, in world cells, of the column of `level` cells beside the border at world coordinate `b`. */
function columnHeight(side: Side, level: Level, edge: number, b: number): number {
  const scale = 2 ** level.level;
  const alongCell = Math.floor(b / scale);
  let cells = 0;
  for (let y = 0; y < HEIGHT / scale; y++) {
    const id = side.axis === 0
      ? level.source.get(edge, y, alongCell)
      : level.source.get(alongCell, y, edge);
    if (id !== 0)
      cells++;
  }
  return cells * scale;
}

interface Seam {
  /** Squares between the two surfaces, with the sign of the normal that must cover each. */
  coarseHigher: number;
  fineHigher: number;
  missing: string[];
}

/**
 * Meshes the fine side (optionally with its border side open) and the coarse side
 * of `side`'s border, and lists every unit square of the border plane between the
 * two surfaces that no quad facing the lower side covers.
 */
function seam(side: Side, fineLevel: number, coarseLevel: number, mesher: Mesher, openFineSide: boolean): Seam {
  const fineHalf = box(side, side.direction === 1 ? -HALF : 0, HALF);
  const coarseHalf = box(side, side.direction === 1 ? 0 : -HALF, HALF);
  // The fine side sees the terrain on the far side of the border too, as a chunk grid with its neighbour loaded would.
  const fine = levelOf(side, fineHalf, box(side, -HALF, 2 * HALF), fineLevel);
  const coarse = levelOf(side, coarseHalf, coarseHalf, coarseLevel);

  const fineQuads = mesher(fine.source, fine.region, openFineSide ? { emptySides: [side.face] } : {});
  const coarseQuads = mesher(coarse.source, coarse.region);
  const covered = new Set([
    ...coverage(voxelQuadsToMesh(fineQuads, { scale: 2 ** fineLevel }), fineQuads, fineLevel, side),
    ...coverage(voxelQuadsToMesh(coarseQuads, { scale: 2 ** coarseLevel }), coarseQuads, coarseLevel, side),
  ]);

  const fineEdge = side.direction === 1 ? -1 : 0;
  const coarseEdge = side.direction === 1 ? 0 : -1;
  const result: Seam = { coarseHigher: 0, fineHigher: 0, missing: [] };
  for (let b = 0; b < ALONG; b++) {
    const fineTop = columnHeight(side, fine, fineEdge, b);
    const coarseTop = columnHeight(side, coarse, coarseEdge, b);
    if (fineTop === coarseTop)
      continue;
    const fineHigher = fineTop > coarseTop;
    // The lower side is the coarse one when the fine surface is higher: the quad faces along the fine → coarse direction.
    const sign = fineHigher === (side.direction === 1) ? 1 : -1;
    if (fineHigher)
      result.fineHigher++;
    else
      result.coarseHigher++;
    for (let y = Math.min(fineTop, coarseTop); y < Math.max(fineTop, coarseTop); y++) {
      if (!covered.has(`${sign}:${b},${y}`))
        result.missing.push(`${sign}:${b},${y}`);
    }
  }
  return result;
}

const MESHERS: readonly (readonly [string, Mesher])[] = [
  ['meshVisibleFaces', meshVisibleFaces],
  ['meshGreedyQuads', meshGreedyQuads],
];

describe('level-of-detail seams', () => {
  describe.each(LEVEL_PAIRS)('levels %i and %i', (fineLevel, coarseLevel) => {
    describe.each(MESHERS)('%s', (_name, mesher) => {
      it.each(SIDES)('closes the $label border over a slope and a cliff on each side', (side) => {
        const result = seam(side, fineLevel, coarseLevel, mesher, true);
        expect(result.fineHigher).toBeGreaterThan(0);
        expect(result.coarseHigher).toBeGreaterThan(0);
        expect(result.missing).toEqual([]);
      });
    });
  });

  it('leaves a hole under the fine side when its border is not open', () => {
    for (const side of SIDES) {
      const result = seam(side, 0, 1, meshVisibleFaces, false);
      expect(result.missing.length).toBeGreaterThan(0);
      // Only the squares under the fine surface are lost: the coarse side's own wall still covers the rest.
      expect(result.missing.every(key => key.startsWith(`${side.direction}:`))).toBe(true);
    }
  });
});
