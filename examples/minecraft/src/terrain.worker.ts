import type { TerrainRequest, TerrainResponse } from './terrain-jobs';

import { handleJobs } from '@pierre/ecs/modules/worker-pool';

import { meshChunk } from './terrain-jobs';
import { generateChunk } from './worldgen';

handleJobs<TerrainRequest, TerrainResponse>(
  (request) => {
    if (request.type === 'generate')
      return { cells: generateChunk(request.cx, request.cz, request.seed), type: 'generate' };
    return { mesh: meshChunk(request.cx, request.cz, request.padded), type: 'mesh' };
  },
  {
    // The worker keeps nothing of a result, so its buffers move to the main thread.
    transfer: response => response.type === 'generate'
      ? [response.cells.buffer as ArrayBuffer]
      : [response.mesh.positions.buffer as ArrayBuffer, response.mesh.colors.buffer as ArrayBuffer, response.mesh.indices.buffer as ArrayBuffer],
  },
);
