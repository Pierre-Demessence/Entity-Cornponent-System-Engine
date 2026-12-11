import type { CoarseEdit } from './terrain-jobs';

import { downsampleVoxels, meshGreedyQuads, meshVisibleFaces, voxelArraySource, VoxelFace, VoxelGrid, voxelQuadsToMesh } from '@pierre/ecs/modules/voxel';
import { describe, expect, it } from 'vitest';

import { Block, BLOCK_COLOR } from './blocks';
import { inlineJobs } from './inline-jobs';
import { litChunk, MAX_COARSE_LEVEL, meshChunk, meshCoarse, ownLight, PADDED_SIZE, paddedBox } from './terrain-jobs';
import { CHUNK, chunkKey, HEIGHT } from './voxels';
import { generateChunk } from './worldgen';

/** A padded box of air with `cells` set, as `[localX, y, localZ, id]` of the column (0 to 15), the border being at -1 and 16. */
function padded(cells: readonly (readonly [number, number, number, number])[]): Uint8Array {
  const out = new Uint8Array(PADDED_SIZE.x * PADDED_SIZE.y * PADDED_SIZE.z);
  for (const [x, y, z, id] of cells)
    out[(x + 1) + PADDED_SIZE.x * ((y + 1) + PADDED_SIZE.y * (z + 1))] = id;
  return out;
}

const QUAD_VERTICES = 4;

describe('paddedBox', () => {
  it('is the column plus one cell on every side', () => {
    expect(paddedBox(2, -3)).toEqual({ min: { x: 2 * CHUNK - 1, y: -1, z: -3 * CHUNK - 1 }, size: { x: CHUNK + 2, y: HEIGHT + 2, z: CHUNK + 2 } });
  });
});

describe('meshChunk', () => {
  it('draws the six faces of a lone block, chunk-local, in the block colour', () => {
    const mesh = meshChunk(5, -2, padded([[3, 10, 4, Block.Stone]]));
    expect(mesh.positions).toHaveLength(6 * QUAD_VERTICES * 3);
    expect(mesh.indices).toHaveLength(6 * 6);
    expect(Math.min(...mesh.positions)).toBe(3);
    expect(Math.max(...mesh.positions)).toBe(11);
    const [r, g, b] = [mesh.colors[0]!, mesh.colors[1]!, mesh.colors[2]!];
    const base = BLOCK_COLOR[Block.Stone]!;
    // Shading only dims or brightens by at most 6% around the face's fixed factor.
    expect(r).toBeLessThanOrEqual(((base >> 16) & 0xFF) / 255 * 1.06 + 1e-6);
    expect(g).toBeLessThanOrEqual(((base >> 8) & 0xFF) / 255 * 1.06 + 1e-6);
    expect(b).toBeLessThanOrEqual((base & 0xFF) / 255 * 1.06 + 1e-6);
  });

  it('hides the face towards a solid cell of the neighbouring column and draws it against air', () => {
    const against = (neighbour: number): number => meshChunk(0, 0, padded([[0, 10, 4, Block.Stone], [-1, 10, 4, neighbour]])).indices.length / 6;
    expect(against(Block.Air)).toBe(6);
    expect(against(Block.Dirt)).toBe(5);
  });

  it('draws the face towards a solid neighbouring cell on a side it is told to open, and no other', () => {
    // One block against the west border and one against the north border, each with a dirt cell beyond it.
    const cells = padded([[0, 10, 4, Block.Stone], [-1, 10, 4, Block.Dirt], [8, 10, 0, Block.Stone], [8, 10, -1, Block.Dirt]]);
    const faces = (sides: readonly VoxelFace[]): number => meshChunk(0, 0, cells, sides).indices.length / 6;
    expect(faces([])).toBe(10);
    expect(faces([VoxelFace.NegX])).toBe(11);
    expect(faces([VoxelFace.PosX, VoxelFace.PosZ])).toBe(10);
    expect(faces([VoxelFace.NegX, VoxelFace.NegZ])).toBe(12);
  });

  it('meshes the bottom and the top of the world, which have no neighbour above or below', () => {
    const faces = meshChunk(0, 0, padded([[0, 0, 0, Block.Stone], [0, HEIGHT - 1, 0, Block.Stone]])).indices.length / 6;
    expect(faces).toBe(12);
  });

  it('draws nothing for a column of air', () => {
    expect(meshChunk(0, 0, padded([])).indices).toHaveLength(0);
  });

  it('refuses cells that are not the padded box', () => {
    expect(() => meshChunk(0, 0, new Uint8Array(10))).toThrow(RangeError);
  });

  it('matches the mesh of the same cells read straight from a grid', () => {
    const grid = new VoxelGrid({ chunkSize: { x: CHUNK, y: HEIGHT, z: CHUNK }, idType: 'uint8' });
    for (let cz = 1; cz <= 3; cz++) {
      for (let cx = 1; cx <= 3; cx++)
        grid.writeRegion({ x: cx * CHUNK, y: 0, z: cz * CHUNK }, { x: CHUNK, y: HEIGHT, z: CHUNK }, generateChunk(cx, cz, 1337));
    }
    const box = paddedBox(2, 2);
    const cells = new Uint8Array(box.size.x * box.size.y * box.size.z);
    grid.readRegion(box.min, box.size, cells);
    const mesh = meshChunk(2, 2, cells);
    const reference = voxelQuadsToMesh(meshVisibleFaces(grid, { min: { x: 2 * CHUNK, y: 0, z: 2 * CHUNK }, size: { x: CHUNK, y: HEIGHT, z: CHUNK } }));
    expect(mesh.positions).toEqual(reference.positions);
    expect(mesh.indices).toEqual(reference.indices);
    expect(mesh.colors).toHaveLength(reference.positions.length);
  });
});

const SEED = 1337;

/** `generateChunk` remembered, since a coarse node generates up to 64 columns. */
const generated = new Map<string, Uint8Array>();
function generate(cx: number, cz: number): Uint8Array {
  const key = chunkKey(cx, cz);
  let cells = generated.get(key);
  if (!cells) {
    cells = generateChunk(cx, cz, SEED);
    generated.set(key, cells);
  }
  return cells;
}

/** A column of stone from the bottom up to `top` (exclusive). */
function stoneColumn(top: number): Uint8Array {
  const cells = new Uint8Array(CHUNK * HEIGHT * CHUNK);
  cells.fill(Block.Stone, 0, CHUNK * top * CHUNK);
  return cells;
}

/**
 * The mesh of a level-`level` node built the long way: every column laid into one
 * full-resolution array, downsampled once, then meshed with every side open. Only
 * the geometry is compared, so the shading stays the job's own.
 */
function referenceMesh(x: number, z: number, level: number, edits: readonly CoarseEdit[]): { indices: Uint32Array; positions: Float32Array } {
  const columns = 1 << level;
  const wide = columns * CHUNK;
  const full = new Uint8Array(wide * HEIGHT * wide);
  const edited = new Map(edits.map(edit => [chunkKey(edit.cx, edit.cz), edit.cells]));
  for (let j = 0; j < columns; j++) {
    for (let i = 0; i < columns; i++) {
      const cx = x * columns + i;
      const cz = z * columns + j;
      const cells = edited.get(chunkKey(cx, cz)) ?? generate(cx, cz);
      for (let dz = 0; dz < CHUNK; dz++) {
        for (let y = 0; y < HEIGHT; y++)
          full.set(cells.subarray(CHUNK * (y + HEIGHT * dz), CHUNK * (y + HEIGHT * dz + 1)), i * CHUNK + wide * (y + HEIGHT * (j * CHUNK + dz)));
      }
    }
  }
  const fine = { min: { x: x * wide, y: 0, z: z * wide }, size: { x: wide, y: HEIGHT, z: wide } };
  const coarse = downsampleVoxels(voxelArraySource(full, fine.min, fine.size), fine, level);
  const region = { min: { x: x * CHUNK, y: 0, z: z * CHUNK }, size: { x: CHUNK, y: Math.ceil(HEIGHT / columns), z: CHUNK } };
  const quads = meshGreedyQuads(voxelArraySource(coarse, region.min, region.size), region, {
    emptySides: [VoxelFace.NegX, VoxelFace.NegY, VoxelFace.NegZ, VoxelFace.PosX, VoxelFace.PosY, VoxelFace.PosZ],
  });
  return voxelQuadsToMesh(quads, { scale: columns });
}

describe('meshCoarse', () => {
  it.each([[1, 0, 0], [1, -3, 2], [2, 1, -1], [3, -1, -2]])('level %i node (%i, %i) equals meshing the downsampled node', (level, x, z) => {
    const mesh = meshCoarse(x, z, level, [], generate);
    const reference = referenceMesh(x, z, level, []);
    expect(mesh.indices.length).toBeGreaterThan(0);
    expect(mesh.positions).toEqual(reference.positions);
    expect(mesh.indices).toEqual(reference.indices);
    expect(mesh.colors).toHaveLength(reference.positions.length);
  });

  it('takes an edited column from the edits, not from the generator, and the others from the generator', () => {
    const edits: CoarseEdit[] = [{ cells: stoneColumn(30), cx: 5, cz: -2 }];
    const asked: string[] = [];
    const mesh = meshCoarse(1, -1, 2, edits, (cx, cz) => {
      asked.push(chunkKey(cx, cz));
      return generate(cx, cz);
    });
    const reference = referenceMesh(1, -1, 2, edits);
    expect(mesh.positions).toEqual(reference.positions);
    expect(mesh.indices).toEqual(reference.indices);
    expect(mesh.positions).not.toEqual(meshCoarse(1, -1, 2, [], generate).positions);
    expect(asked).toHaveLength(15);
    expect(new Set(asked).size).toBe(15);
    expect(asked).not.toContain(chunkKey(5, -2));
    for (const key of asked) {
      const [cx, cz] = key.split(',').map(Number);
      expect(cx).toBeGreaterThanOrEqual(4);
      expect(cx).toBeLessThanOrEqual(7);
      expect(cz).toBeGreaterThanOrEqual(-4);
      expect(cz).toBeLessThanOrEqual(-1);
    }
  });

  it('leaves every side open, the bottom and the node border included, and places the mesh in world cells from its corner', () => {
    const mesh = meshCoarse(-1, 4, 2, [], () => stoneColumn(HEIGHT));
    // One merged quad per side of the solid node.
    expect(mesh.indices).toHaveLength(6 * 6);
    expect(mesh.positions).toHaveLength(6 * QUAD_VERTICES * 3);
    const axis = (offset: number): number[] => Array.from({ length: mesh.positions.length / 3 }, (_, i) => mesh.positions[i * 3 + offset]!);
    const width = CHUNK * 4;
    expect(Math.min(...axis(0))).toBe(0);
    expect(Math.max(...axis(0))).toBe(width);
    expect(Math.min(...axis(1))).toBe(0);
    expect(Math.max(...axis(1))).toBe(HEIGHT);
    expect(Math.min(...axis(2))).toBe(0);
    expect(Math.max(...axis(2))).toBe(width);
  });

  it('draws nothing for a node of air', () => {
    expect(meshCoarse(0, 0, 3, [], () => new Uint8Array(CHUNK * HEIGHT * CHUNK)).indices).toHaveLength(0);
  });

  it('refuses a level outside 1 to the coarsest, and cells that are not a column', () => {
    for (const level of [0, MAX_COARSE_LEVEL + 1, 1.5, Number.NaN])
      expect(() => meshCoarse(0, 0, level, [], generate)).toThrow(RangeError);
    expect(() => meshCoarse(0, 0, 1, [{ cells: new Uint8Array(10), cx: 0, cz: 0 }], generate)).toThrow(RangeError);
  });

  it('meshes the coarsest level, where a column is one coarse cell wide', () => {
    const mesh = meshCoarse(0, 0, MAX_COARSE_LEVEL, [], generate);
    const reference = referenceMesh(0, 0, MAX_COARSE_LEVEL, []);
    expect(mesh.positions).toEqual(reference.positions);
    expect(mesh.indices).toEqual(reference.indices);
  });
});

describe('inlineJobs', () => {
  it('generates with the seed it was given and meshes with the shared mesh job', async () => {
    const jobs = inlineJobs(7);
    expect(jobs.generate(1, 2)).toEqual(litChunk(generateChunk(1, 2, 7)));
    expect(jobs.generate(1, 2)).not.toEqual(litChunk(generateChunk(1, 2, 8)));
    const cells = padded([[1, 1, 1, Block.Grass]]);
    expect(await jobs.mesh(0, 0, cells)).toEqual(meshChunk(0, 0, cells));
    expect(await jobs.coarse(1, -1, 1, [])).toEqual(meshCoarse(1, -1, 1, [], (cx, cz) => generateChunk(cx, cz, 7)));
  });
});

describe('ownLight', () => {
  it('lights a column alone: open sky above the ground, none under a roof, a torch\'s 14 and its fall-off', () => {
    const cells = new Uint8Array(CHUNK * HEIGHT * CHUNK);
    const at = (x: number, y: number, z: number): number => x + CHUNK * (y + HEIGHT * z);
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++)
        cells[at(x, 10, z)] = Block.Stone;
    }
    cells[at(4, 5, 4)] = Block.Torch;
    const light = ownLight(cells);
    expect(light[at(8, 20, 8)]! >> 4).toBe(15);
    expect(light[at(8, 5, 8)]! >> 4).toBe(0);
    expect(light[at(4, 5, 4)]! & 15).toBe(14);
    expect(light[at(6, 5, 4)]! & 15).toBe(12);
    expect(light).toHaveLength(cells.length);
  });

  it('is what litChunk carries with the cells', () => {
    const cells = generateChunk(0, 0, 7);
    expect(litChunk(cells)).toEqual({ cells, light: ownLight(cells) });
  });
});

describe('meshChunk with light', () => {
  it('takes the light of the padded box and draws the same faces', () => {
    const cells = padded([[3, 10, 4, Block.Stone], [3, 11, 4, Block.Torch]]);
    const light = new Uint8Array(cells.length).fill(0xF0);
    const plain = meshChunk(0, 0, cells);
    const lit = meshChunk(0, 0, cells, [], light);
    expect(lit.positions).toEqual(plain.positions);
    expect(lit.colors).toEqual(plain.colors);
    expect(lit.indices).toHaveLength(plain.indices.length);
  });
});
