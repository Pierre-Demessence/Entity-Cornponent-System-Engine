import type { TerrainJobs } from './terrain-jobs';

import { meshChunk, meshCoarse } from './terrain-jobs';
import { generateChunk } from './worldgen';

/** The terrain jobs run on the calling thread, answering at once: the world's default jobs. */
export function inlineJobs(seed: number): TerrainJobs {
  const generate = (cx: number, cz: number): Uint8Array => generateChunk(cx, cz, seed);
  return {
    generate,
    mesh: meshChunk,
    coarse: (x, z, level, edits) => meshCoarse(x, z, level, edits, generate),
  };
}
