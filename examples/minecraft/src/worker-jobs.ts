import type { TerrainJobs, TerrainRequest, TerrainResponse } from './terrain-jobs';

import { WorkerPool } from '@pierre/ecs/modules/worker-pool';

/** The terrain jobs on three pools of Web Workers, and the pools' sizes and teardown. */
export interface WorkerJobs extends TerrainJobs {
  /** Workers running coarse jobs: the mesh streamer's job cap is this plus the one mesh worker. */
  coarseSize: number;
  /** Workers generating chunk columns: the data streamer's job cap. */
  dataSize: number;
  dispose: () => void;
}

/** One worker fewer than the CPU's threads leaves the main thread its own; three is the least that gives each pool one. */
function defaultPoolSize(): number {
  return Math.max(3, (globalThis.navigator?.hardwareConcurrency ?? 4) - 1);
}

/**
 * How `total` workers split into pools: one for chunk meshes, so an edit's re-mesh
 * never waits behind a coarse job, half of the rest for generating chunk columns,
 * the remainder for coarse nodes. Each pool gets at least one worker, so a `total`
 * under three still starts three.
 */
export function poolSizes(total: number): { coarse: number; data: number; mesh: number } {
  const data = Math.max(1, Math.floor((total - 1) / 2));
  return { coarse: Math.max(1, total - 1 - data), data, mesh: 1 };
}

/**
 * The terrain jobs of chunk columns generated from `seed`, and of their meshes,
 * in Web Workers: one pool each for generating, meshing chunks and coarse nodes
 * ({@link poolSizes} splits `size`). Cells go to a worker and meshes come back as
 * moved buffers, never copies; a mesh job moves its light too, and a generate job answers the cells with their own light; a coarse job moves its edits' cells too.
 */
export function workerJobs(seed: number, size: number = defaultPoolSize()): WorkerJobs {
  const sizes = poolSizes(size);
  const spawn = (): Worker => new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' });
  const data = new WorkerPool<TerrainRequest, TerrainResponse>(spawn, { size: sizes.data });
  const mesh = new WorkerPool<TerrainRequest, TerrainResponse>(spawn, { size: sizes.mesh });
  const coarse = new WorkerPool<TerrainRequest, TerrainResponse>(spawn, { size: sizes.coarse });
  return {
    coarseSize: coarse.size,
    dataSize: data.size,
    coarse: async (x, z, level, edits) => {
      const buffers = new Set(edits.map(edit => edit.cells.buffer as ArrayBuffer));
      const response = await coarse.run({ edits: [...edits], level, seed, type: 'coarse', x, z }, { transfer: [...buffers] });
      if (response.type !== 'coarse')
        throw new Error(`unexpected ${response.type} response to a coarse job`);
      return response.mesh;
    },
    dispose: () => {
      data.dispose();
      mesh.dispose();
      coarse.dispose();
    },
    generate: async (cx, cz) => {
      const response = await data.run({ cx, cz, seed, type: 'generate' });
      if (response.type !== 'generate')
        throw new Error(`unexpected ${response.type} response to a generate job`);
      return { cells: response.cells, light: response.light };
    },
    mesh: async (cx, cz, padded, sides, light) => {
      const transfer = light ? [padded.buffer as ArrayBuffer, light.buffer as ArrayBuffer] : [padded.buffer as ArrayBuffer];
      const response = await mesh.run({ cx, cz, light, padded, sides: sides ?? [], type: 'mesh' }, { transfer });
      if (response.type !== 'mesh')
        throw new Error(`unexpected ${response.type} response to a mesh job`);
      return response.mesh;
    },
  };
}
