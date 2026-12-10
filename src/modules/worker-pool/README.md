# `@pierre/ecs/modules/worker-pool`

Task-parallelism helper: run whole jobs on a pool of Web Workers, off the main
thread, and get a `Promise` back. This is *task* parallelism (offload a
self-contained job) — distinct from *data* parallelism over shared memory.

Use it for coarse-grained, self-contained work whose input/output is small
relative to the compute — pathfinding a whole flow-field, procedural
generation, image/asset decoding, audio DSP. Not for per-tick ECS systems: the
`postMessage` copy would cost more than the work. Large typed-array inputs and
results can move instead of being copied (see [Transferring buffers](#transferring-buffers)).

## API

- `WorkerPool<TIn, TOut>` — main-thread pool.
  - `new WorkerPool(spawn, { size? })` — `spawn` returns a `Worker` (typically
    `() => new Worker(new URL('./job.worker.ts', import.meta.url), { type: 'module' })`).
    `size` defaults to `navigator.hardwareConcurrency` (or 4).
  - `size` — the number of workers (`0` after `dispose`).
  - `run(input, { transfer? }): Promise<TOut>` — dispatches to an idle worker, or
    queues if all are busy; resolves with the worker's result, rejects if the job
    threw. `transfer` lists the objects moved to the worker instead of copied.
  - `dispose()` — terminate every worker.
- `handleJobs<TIn, TOut>(fn, { transfer? })` — worker-side. Wires the message
  protocol so the worker script only supplies the job function (sync or async).
  `transfer` picks, from a result, the objects moved back instead of copied.

## Example

```ts
// job.worker.ts
import { handleJobs } from '@pierre/ecs/modules/worker-pool';
handleJobs((input: Grid) => solveFlowField(input));
```

```ts
// main.ts
import { WorkerPool } from '@pierre/ecs/modules/worker-pool';

const pool = new WorkerPool<Grid, FlowField>(
  () => new Worker(new URL('./job.worker.ts', import.meta.url), { type: 'module' }),
);
const field = await pool.run(grid); // main thread never stalls
```

See [`examples/worker-offload`](../../../examples/worker-offload/) for a live
main-thread-stall demo (job on the main thread freezes the page; in the worker
the animation stays smooth).

## Transferring buffers

Inputs and results are structured-cloned by default. A big `ArrayBuffer` can
move instead, at no copy cost: list it in `run`'s `transfer` for the input, and
return it from `handleJobs`' `transfer` picker for the result. A transferred
buffer is detached on the sending side (`byteLength` is `0`), so the sender must
not touch it afterwards; a queued job detaches its buffers when it is
dispatched, not when it is queued. The picker names the buffers explicitly
because the pool cannot tell which ones the worker still needs. Only a plain
`ArrayBuffer` can move: a typed array's `.buffer` is typed `ArrayBufferLike`,
so give the array an `ArrayBuffer`-backed type (`Float32Array<ArrayBuffer>`) or
cast the buffer. A job whose transfer list cannot be posted (a buffer already
detached, listed twice, or not transferable) rejects its `run` Promise and the
worker stays available.

```ts
// mesh.worker.ts
import { handleJobs } from '@pierre/ecs/modules/worker-pool';
handleJobs(
  (cells: Uint8Array) => buildPositions(cells), // returns a Float32Array
  { transfer: positions => [positions.buffer] },
);
```

```ts
// main.ts
const positions = await pool.run(cells, { transfer: [cells.buffer] });
// `cells` is detached here; `positions` owns its buffer.
```
