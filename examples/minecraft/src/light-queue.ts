import type { VoxelLight } from '@pierre/ecs/modules/voxel';

import { chunkKey } from './voxels';

/** A chunk column waiting to be lit: with the light its job computed, when it did. */
interface LoadJob {
  cx: number;
  cz: number;
  own: Uint8Array | undefined;
}

/** A chunk column waiting to be unlit. */
interface RemoveJob {
  cx: number;
  cz: number;
}

/**
 * About the longest a job takes in the hub on the development machine (a
 * 16 × 48 × 16 chunk), in milliseconds: lighting a chunk, and unlighting one. A
 * job starts only when its cost fits in what is left of the tick.
 */
const LOAD_COST_MS = 2.6;
const REMOVE_COST_MS = 1.5;

/** Ticks a waiting job may be held back by its deadline before `run` runs one anyway. */
const MAX_HELD_TICKS = 30;

/** Chunk columns waiting to be lit beyond which the world is catching up (just opened, or reset); a sprint crossing a chunk border adds about 25. */
export const LIGHT_BACKLOG = 96;

/** Chunk columns lit per tick while catching up: as many as the data streamer applies. */
export const LIGHT_BURST = 4;

/**
 * The light work the data streamer owes the world's light store, done a few
 * chunks per tick, and only when they fit in the tick: lighting a chunk costs
 * 1 to 3 ms, so a burst of loads must not land in one tick. A chunk has at most one job, the latest word on
 * it: a load replaces an unload still waiting, an unload cancels a load still
 * waiting. Loads run first, in arrival order (the data streamer loads the nearest
 * chunks first, so the nearest light first), then unloads: an unlit chunk far
 * behind the player matters to no mesh, a lit chunk ahead of it does. Until its
 * job runs a chunk is unlit and passes no light, so the store stays equal to a
 * flood fill over the lit chunks at every moment.
 */
export class LightQueue {
  private catchingUp = false;
  private heldTicks = 0;
  private readonly loads = new Map<string, LoadJob>();
  private readonly removes = new Map<string, RemoveJob>();
  private readonly store: VoxelLight;

  constructor(store: VoxelLight) {
    this.store = store;
  }

  /** Light the chunk column (`cx`, `cz`), whose cells are written, with `own`, its light alone, when known. */
  add(cx: number, cz: number, own?: Uint8Array): void {
    const key = chunkKey(cx, cz);
    this.removes.delete(key);
    this.loads.set(key, { cx, cz, own });
  }

  /** Forget the jobs without running them. */
  clear(): void {
    this.loads.clear();
    this.removes.clear();
    this.catchingUp = false;
    this.heldTicks = 0;
  }

  /**
   * The cells of chunk column (`cx`, `cz`) changed since its `own` light was
   * computed: a load still waiting computes its light from the cells instead.
   */
  invalidate(cx: number, cz: number): void {
    const job = this.loads.get(chunkKey(cx, cz));
    if (job)
      job.own = undefined;
  }

  /** The kind of the job to run now: a load if one waits and fits before `deadline`, else an unload that fits, else none. */
  private nextKind(deadline: number): 'load' | 'remove' | undefined {
    const late = deadline < Infinity && this.heldTicks < MAX_HELD_TICKS;
    const now = late ? performance.now() : 0;
    if (this.loads.size > 0 && (!late || now + LOAD_COST_MS <= deadline))
      return 'load';
    if (this.removes.size > 0 && (!late || now + REMOVE_COST_MS <= deadline))
      return 'remove';
    return undefined;
  }

  /** Unlight the chunk column (`cx`, `cz`), whose data is unloaded; a chunk never lit has nothing to undo. */
  remove(cx: number, cz: number): void {
    const key = chunkKey(cx, cz);
    this.loads.delete(key);
    if (this.store.isLit(cx, 0, cz))
      this.removes.set(key, { cx, cz });
    else
      this.removes.delete(key);
  }

  /**
   * Run up to `budget` jobs, loads before unloads; returns how many ran. A job
   * starts only when it should end before the clock (`performance.now()`) reaches
   * `deadline`, by its longest known cost, so a tick that is already long gets
   * only the cheaper job, or none; a job held back for more than
   * {@link MAX_HELD_TICKS} runs in a row runs anyway.
   */
  run(budget: number, deadline = Infinity): number {
    let ran = 0;
    while (ran < budget) {
      const kind = this.nextKind(deadline);
      if (kind === undefined) {
        if (ran === 0 && this.size > 0)
          this.heldTicks++;
        break;
      }
      if (kind === 'load') {
        const [key, job] = this.loads.entries().next().value!;
        this.loads.delete(key);
        this.store.addChunk(job.cx, 0, job.cz, job.own);
      }
      else {
        const [key, job] = this.removes.entries().next().value!;
        this.removes.delete(key);
        this.store.removeChunk(job.cx, 0, job.cz);
      }
      ran++;
    }
    if (ran > 0)
      this.heldTicks = 0;
    return ran;
  }

  /** How many chunks wait for their light job. */
  get size(): number {
    return this.loads.size + this.removes.size;
  }

  /**
   * One streaming tick's light work: `perTick` jobs, each only if it fits before
   * `deadline` (see {@link run}). Once more than {@link LIGHT_BACKLOG}
   * loads wait, it catches up instead, {@link LIGHT_BURST} a tick at any time,
   * until no load waits.
   */
  tick(perTick: number, deadline: number): number {
    if (this.loads.size > LIGHT_BACKLOG)
      this.catchingUp = true;
    else if (this.loads.size === 0)
      this.catchingUp = false;
    return this.catchingUp ? this.run(Math.max(perTick, LIGHT_BURST)) : this.run(perTick, deadline);
  }
}
