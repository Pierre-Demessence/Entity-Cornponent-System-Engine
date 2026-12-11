import type { TerrainRequest, TerrainResponse } from './terrain-jobs';

import { VoxelFace } from '@pierre/ecs/modules/voxel';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { Block } from './blocks';
import { ownLight, PADDED_SIZE } from './terrain-jobs';
import { CHUNK, HEIGHT } from './voxels';
import { poolSizes, workerJobs } from './worker-jobs';

// A worker script installs its protocol on the worker global (`handleJobs`), so these tests import
// it in the test's own global and drive it by hand, then through `workerJobs` over a loopback Worker.
interface WorkerGlobal {
  onmessage: ((e: { data: unknown }) => void) | null;
  postMessage: ((message: unknown, transfer?: Transferable[]) => void) | undefined;
}
const ctx = globalThis as unknown as WorkerGlobal;

interface Reply { id: number; error?: string; result?: TerrainResponse }

beforeAll(async () => {
  await import('./terrain.worker');
});

afterEach(() => {
  ctx.postMessage = undefined;
  vi.unstubAllGlobals();
});

/** Delivers one request to the worker script and returns the reply it posted, with its transfer list. */
async function send(request: TerrainRequest): Promise<{ reply: Reply; transfer: Transferable[] | undefined }> {
  const posted = new Promise<{ reply: Reply; transfer: Transferable[] | undefined }>((resolve) => {
    ctx.postMessage = (message, transfer): void => resolve({ reply: message as Reply, transfer });
  });
  ctx.onmessage!({ data: { id: 3, input: request } });
  return posted;
}

function paddedWithStone(): Uint8Array {
  const out = new Uint8Array(PADDED_SIZE.x * PADDED_SIZE.y * PADDED_SIZE.z);
  out[1 + PADDED_SIZE.x * (11 + PADDED_SIZE.y * 1)] = Block.Stone;
  return out;
}

describe('terrain.worker', () => {
  it('answers a generate request with the column and moves its buffer', async () => {
    const { reply, transfer } = await send({ cx: 2, cz: -1, seed: 7, type: 'generate' });
    expect(reply.id).toBe(3);
    const result = reply.result!;
    if (result.type !== 'generate')
      throw new Error('expected a generate response');
    expect(result.cells).toHaveLength(CHUNK * HEIGHT * CHUNK);
    expect(result.light).toEqual(ownLight(result.cells));
    expect(transfer).toEqual([result.cells.buffer, result.light.buffer]);
  });

  it('answers a mesh request with the mesh and moves its three distinct buffers', async () => {
    const { reply, transfer } = await send({ cx: 0, cz: 0, padded: paddedWithStone(), sides: [], type: 'mesh' });
    const result = reply.result!;
    if (result.type !== 'mesh')
      throw new Error('expected a mesh response');
    const { colors, indices, positions } = result.mesh;
    expect(indices.length).toBeGreaterThan(0);
    expect(transfer).toEqual([positions.buffer, colors.buffer, indices.buffer]);
    expect(new Set(transfer).size).toBe(3);
    for (const buffer of transfer!)
      expect(buffer).toBeInstanceOf(ArrayBuffer);
  });

  it('opens the sides a mesh request lists', async () => {
    const closed = await send({ cx: 0, cz: 0, padded: paddedWithStone(), sides: [], type: 'mesh' });
    const padded = paddedWithStone();
    // A solid cell just west of the stone cell, on the border, hides its west face unless that side is open.
    padded[0 + PADDED_SIZE.x * (11 + PADDED_SIZE.y * 1)] = Block.Dirt;
    const hidden = await send({ cx: 0, cz: 0, padded: padded.slice(), sides: [], type: 'mesh' });
    const open = await send({ cx: 0, cz: 0, padded, sides: [VoxelFace.NegX], type: 'mesh' });
    const count = (reply: { reply: Reply }): number => (reply.reply.result as { mesh: { indices: Uint32Array } }).mesh.indices.length / 6;
    expect(count(closed)).toBe(6);
    expect(count(hidden)).toBe(5);
    expect(count(open)).toBe(6);
  });

  it('answers a coarse request with the node mesh, moves its three buffers, and reads the edits it is given', async () => {
    const column = new Uint8Array(CHUNK * HEIGHT * CHUNK).fill(Block.Stone);
    const edits = Array.from({ length: 4 }, (_, i) => ({ cells: column.slice(), cx: i % 2, cz: i >> 1 }));
    const { reply, transfer } = await send({ edits, level: 1, seed: 7, type: 'coarse', x: 0, z: 0 });
    const result = reply.result!;
    if (result.type !== 'coarse')
      throw new Error('expected a coarse response');
    const { colors, indices, positions } = result.mesh;
    // Every column of the node is edited to solid stone, so the node is one block: six faces.
    expect(indices).toHaveLength(6 * 6);
    expect(Math.max(...positions)).toBe(HEIGHT);
    expect(transfer).toEqual([positions.buffer, colors.buffer, indices.buffer]);
  });

  it('reports a request it cannot serve instead of posting a result', async () => {
    const { reply, transfer } = await send({ cx: 0, cz: 0, padded: new Uint8Array(10), sides: [], type: 'mesh' });
    expect(reply.error).toContain('RangeError');
    expect(transfer).toBeUndefined();
  });
});

describe('poolSizes', () => {
  it('gives the mesh pool one worker, half of the rest to generation and the remainder to coarse nodes', () => {
    expect(poolSizes(31)).toEqual({ coarse: 15, data: 15, mesh: 1 });
    expect(poolSizes(7)).toEqual({ coarse: 3, data: 3, mesh: 1 });
    expect(poolSizes(6)).toEqual({ coarse: 3, data: 2, mesh: 1 });
    expect(poolSizes(3)).toEqual({ coarse: 1, data: 1, mesh: 1 });
  });

  it('keeps at least one worker in each pool', () => {
    expect(poolSizes(1)).toEqual({ coarse: 1, data: 1, mesh: 1 });
  });
});

describe('workerJobs', () => {
  /** Every request the pools posted, with its transfer list. */
  const posted: { request: TerrainRequest; transfer: Transferable[] | undefined }[] = [];

  /** A Worker that runs the worker script in this thread and hands its replies back to the pool. */
  function stubWorker(respond?: (request: TerrainRequest) => TerrainResponse): void {
    posted.length = 0;
    class LoopbackWorker {
      private listener: ((e: MessageEvent) => void) | null = null;
      addEventListener(_type: 'message', listener: (e: MessageEvent) => void): void {
        this.listener = listener;
      }

      postMessage(message: { id: number; input: TerrainRequest }, transfer?: Transferable[]): void {
        posted.push({ request: message.input, transfer });
        if (respond) {
          const result = respond(message.input);
          queueMicrotask(() => this.listener?.({ data: { id: message.id, result } } as MessageEvent));
          return;
        }
        ctx.postMessage = (reply): void => {
          queueMicrotask(() => this.listener?.({ data: reply } as MessageEvent));
        };
        ctx.onmessage!({ data: message });
      }

      terminate(): void {}
    }
    vi.stubGlobal('Worker', LoopbackWorker);
  }

  it('generates and meshes a column through the pool', async () => {
    stubWorker();
    const jobs = workerJobs(7, 1);
    const { cells, light } = await jobs.generate(0, 0);
    expect(cells).toHaveLength(CHUNK * HEIGHT * CHUNK);
    expect(light).toEqual(ownLight(cells));
    const mesh = await jobs.mesh(0, 0, paddedWithStone());
    expect(mesh.indices.length).toBeGreaterThan(0);
    jobs.dispose();
  });

  it('sizes each pool from the poolSizes of its total', () => {
    stubWorker();
    const jobs = workerJobs(7, 7);
    expect(jobs.dataSize).toBe(3);
    expect(jobs.coarseSize).toBe(3);
    jobs.dispose();
  });

  it('runs a coarse job through the pool and moves each edit buffer once', async () => {
    stubWorker();
    const jobs = workerJobs(7, 3);
    const solid = new Uint8Array(CHUNK * HEIGHT * CHUNK).fill(Block.Stone);
    const edits = [{ cells: solid, cx: 0, cz: 0 }, { cells: solid.slice(), cx: 1, cz: 0 }, { cells: solid.slice(), cx: 0, cz: 1 }, { cells: solid.slice(), cx: 1, cz: 1 }];
    const buffers = edits.map(edit => edit.cells.buffer);
    const mesh = await jobs.coarse(0, 0, 1, edits);
    expect(mesh.indices).toHaveLength(6 * 6);
    expect(posted[0]!.request.type).toBe('coarse');
    expect(posted[0]!.transfer).toEqual(buffers);
    jobs.dispose();
  });

  it('rejects a response of the wrong type', async () => {
    stubWorker(() => ({ cells: new Uint8Array(0), light: new Uint8Array(0), type: 'generate' }));
    const jobs = workerJobs(7, 1);
    await expect(jobs.mesh(0, 0, paddedWithStone())).rejects.toThrow('unexpected generate response to a mesh job');
    await expect(jobs.coarse(0, 0, 1, [])).rejects.toThrow('unexpected generate response to a coarse job');
    jobs.dispose();
  });
});
