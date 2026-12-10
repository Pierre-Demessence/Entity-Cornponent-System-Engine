import { meshVisibleFaces, VoxelGrid, voxelQuadsToMesh } from '@pierre/ecs/modules/voxel';
import { describe, expect, it } from 'vitest';

import { Block, BLOCK_COLOR } from './blocks';
import { inlineJobs } from './inline-jobs';
import { meshChunk, PADDED_SIZE, paddedBox } from './terrain-jobs';
import { CHUNK, HEIGHT } from './voxels';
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

describe('inlineJobs', () => {
  it('generates with the seed it was given and meshes with the shared mesh job', async () => {
    const jobs = inlineJobs(7);
    expect(jobs.generate(1, 2)).toEqual(generateChunk(1, 2, 7));
    expect(jobs.generate(1, 2)).not.toEqual(generateChunk(1, 2, 8));
    const cells = padded([[1, 1, 1, Block.Grass]]);
    expect(await jobs.mesh(0, 0, cells)).toEqual(meshChunk(0, 0, cells));
  });
});
