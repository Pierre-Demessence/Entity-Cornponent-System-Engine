import type { Vec3 } from '../math';
import type { ChunkStreamerOptions } from './chunk-streamer';

import { describe, expect, it } from 'vitest';

import { ChunkStreamer } from './chunk-streamer';

const SIZE = { x: 16, y: 16, z: 16 };
const flat = { max: { x: 100, y: 0, z: 0 }, min: { x: -100, y: 0, z: 0 } };

function at(x: number, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

function label(coord: Readonly<Vec3>): string {
  return `${coord.x},${coord.y},${coord.z}`;
}

interface Deferred<T> { promise: Promise<T>; reject: (e: unknown) => void; resolve: (v: T) => void }

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

/** Lets promise callbacks run. */
async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

/** A streamer over a row of chunks (`y` and `z` bounds `0..0`) that loads the label of each chunk, logging calls. */
function setup(overrides: Partial<ChunkStreamerOptions<string>> = {}) {
  const log = { errors: [] as string[], loads: [] as string[], onLoads: [] as string[], unloads: [] as string[] };
  const streamer = new ChunkStreamer<string>({
    bounds: flat,
    chunkSize: SIZE,
    loadRadius: 20,
    onError: (coord, error) => log.errors.push(`${label(coord)}:${String(error)}`),
    onLoad: (coord, value, previous) => log.onLoads.push(`${label(coord)}=${value}<${previous}`),
    onUnload: coord => log.unloads.push(label(coord)),
    load: (coord) => {
      log.loads.push(label(coord));
      return label(coord);
    },
    ...overrides,
  });
  return { log, streamer };
}

describe('construction', () => {
  it.each([
    ['unloadRadius below loadRadius', { unloadRadius: 10 }],
    ['a zero chunk size', { chunkSize: { x: 0, y: 16, z: 16 } }],
    ['a negative chunk size', { chunkSize: { x: 16, y: -1, z: 16 } }],
    ['a NaN chunk size', { chunkSize: { x: 16, y: 16, z: Number.NaN } }],
    ['maxInFlight below 1', { maxInFlight: 0 }],
    ['maxAppliedPerUpdate below 1', { maxAppliedPerUpdate: 0 }],
    ['a negative loadRadius', { loadRadius: -1 }],
    ['inverted bounds', { bounds: { max: { x: 0, y: 0, z: 0 }, min: { x: 1, y: 0, z: 0 } } }],
    ['bounds beyond the coordinate limit', { bounds: { max: { x: 65537, y: 0, z: 0 }, min: { x: 0, y: 0, z: 0 } } }],
    ['fractional bounds', { bounds: { max: { x: 1.5, y: 0, z: 0 }, min: { x: 0, y: 0, z: 0 } } }],
  ] as [string, Partial<ChunkStreamerOptions<string>>][])('throws a RangeError for %s', (_name, overrides) => {
    expect(() => setup(overrides)).toThrow(RangeError);
  });

  it('accepts unloadRadius equal to loadRadius and maxInFlight of 1', () => {
    expect(() => setup({ maxInFlight: 1, unloadRadius: 20 })).not.toThrow();
  });
});

describe('chunkCoordOf', () => {
  it('floors a position into chunk coordinates, negatives included', () => {
    const { streamer } = setup();
    expect(streamer.chunkCoordOf(at(0, 0, 0))).toEqual({ x: 0, y: 0, z: 0 });
    expect(streamer.chunkCoordOf(at(15.9, 16, -0.1))).toEqual({ x: 0, y: 1, z: -1 });
    expect(streamer.chunkCoordOf(at(-16, -16.1, 31))).toEqual({ x: -1, y: -2, z: 1 });
  });
});

describe('loading', () => {
  it('loads the chunks within the load radius, nearest first, ties by coordinate', () => {
    const { log, streamer } = setup({ maxInFlight: 100 });
    streamer.update([at(8)]);
    // Chunk 0 holds the source; -1 and 1 touch it at distance 8; -2 and 2 are 24 away.
    expect(log.loads).toEqual(['0,0,0', '-1,0,0', '1,0,0']);
    expect(streamer.loadedCount).toBe(3);
  });

  it('measures from the exact position, recomputed every update', () => {
    const { log, streamer } = setup({ loadRadius: 8, maxInFlight: 100 });
    // Inside chunk 0: 7.5 from chunk 1 (starts at 16), 8.5 from chunk -1 (ends at 0).
    streamer.update([at(8.5)]);
    expect(log.loads.sort()).toEqual(['0,0,0', '1,0,0']);
    // Still inside chunk 0, now 8.5 from chunk 1 and 7.5 from chunk -1.
    streamer.update([at(7.5)]);
    expect(streamer.status(-1, 0, 0)).toBe('loaded');
    expect(streamer.status(1, 0, 0)).toBe('unloaded');
    expect(log.loads.sort()).toEqual(['-1,0,0', '0,0,0', '1,0,0']);
  });

  it('includes a chunk exactly at the load radius', () => {
    const { streamer } = setup({ loadRadius: 8, maxInFlight: 100 });
    streamer.update([at(8)]);
    expect(streamer.status(1, 0, 0)).toBe('loaded');
    expect(streamer.status(-1, 0, 0)).toBe('loaded');
    streamer.update([at(8.01)]);
    expect(streamer.status(-1, 0, 0)).toBe('unloaded');
  });

  it('never starts a chunk outside the bounds', () => {
    const { log, streamer } = setup({ bounds: { max: { x: 0, y: 0, z: 0 }, min: { x: 0, y: 0, z: 0 } }, maxInFlight: 100 });
    streamer.update([at(8)]);
    expect(log.loads).toEqual(['0,0,0']);
  });

  it('works in three dimensions with several sources, loading each chunk once', () => {
    const loads: string[] = [];
    const streamer = new ChunkStreamer<number>({
      bounds: { max: { x: 5, y: 5, z: 5 }, min: { x: -5, y: -5, z: -5 } },
      chunkSize: SIZE,
      loadRadius: 4,
      maxInFlight: 1000,
      load: (coord) => {
        loads.push(label(coord));
        return 1;
      },
    });
    streamer.update([at(8, 8, 8), at(8, 8, 8)]);
    expect(loads).toEqual(['0,0,0']);
    streamer.update([at(8, 8, 8), at(40, 8, 8)]);
    expect(new Set(loads).size).toBe(loads.length);
    expect(streamer.status(2, 0, 0)).toBe('loaded');
  });

  it('loads around the nearer of two sources first', () => {
    const { log, streamer } = setup({ loadRadius: 1, maxInFlight: 1 });
    streamer.update([at(8), at(-8 + 16 * 10)]);
    expect(log.loads).toEqual(['0,0,0']);
    streamer.update([at(8), at(8 + 16 * 10)]);
    expect(log.loads).toEqual(['0,0,0', '10,0,0']);
  });

  it('calls onLoad with the value and no previous value', () => {
    const { log, streamer } = setup({ loadRadius: 0 });
    streamer.update([at(8)]);
    expect(log.onLoads).toEqual(['0,0,0=0,0,0<undefined']);
    expect(streamer.get(0, 0, 0)).toBe('0,0,0');
    expect(streamer.has(0, 0, 0)).toBe(true);
    expect(streamer.has(1, 0, 0)).toBe(false);
    expect(streamer.get(1, 0, 0)).toBeUndefined();
  });

  it('starts at most maxInFlight sync loads per update', () => {
    const { log, streamer } = setup({ maxInFlight: 2 });
    streamer.update([at(8)]);
    expect(log.loads).toEqual(['0,0,0', '-1,0,0']);
    streamer.update([at(8)]);
    expect(log.loads).toEqual(['0,0,0', '-1,0,0', '1,0,0']);
  });

  it('applies at most maxAppliedPerUpdate results per update, nearest first, and keeps the rest counted in flight', () => {
    const { log, streamer } = setup({ maxAppliedPerUpdate: 1, maxInFlight: 3 });
    streamer.update([at(8)]);
    expect(log.onLoads).toHaveLength(1);
    expect(streamer.loadedCount).toBe(1);
    expect(streamer.pendingCount).toBe(2);
    // Two results wait, so one slot is free: one new load would fit but none is wanted.
    streamer.update([at(8)]);
    expect(streamer.loadedCount).toBe(2);
    streamer.update([at(8)]);
    expect(streamer.loadedCount).toBe(3);
    expect(streamer.pendingCount).toBe(0);
  });

  it('applies an async result in the first update after it settles', async () => {
    const jobs = new Map<string, Deferred<string>>();
    const { streamer } = setup({
      loadRadius: 0,
      load: (coord) => {
        const d = deferred<string>();
        jobs.set(label(coord), d);
        return d.promise;
      },
    });
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('loading');
    expect(streamer.pendingCount).toBe(1);
    jobs.get('0,0,0')!.resolve('done');
    await flush();
    expect(streamer.status(0, 0, 0)).toBe('loading');
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
    expect(streamer.get(0, 0, 0)).toBe('done');
    expect(streamer.pendingCount).toBe(0);
  });

  it('counts running and unapplied async jobs against maxInFlight', async () => {
    const jobs: Deferred<string>[] = [];
    const { streamer } = setup({
      maxInFlight: 2,
      load: () => {
        const d = deferred<string>();
        jobs.push(d);
        return d.promise;
      },
    });
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
    jobs[0]!.resolve('a');
    await flush();
    // Settled but unapplied still holds its slot... until this update applies it.
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(3);
  });

  it('entries lists the chunks that have a value', () => {
    const { streamer } = setup({ loadRadius: 8, maxInFlight: 100 });
    streamer.update([at(8.5)]);
    expect([...streamer.entries()].map(([coord, value]) => `${label(coord)}=${value}`).sort())
      .toEqual(['0,0,0=0,0,0', '1,0,0=1,0,0']);
  });

  it('an update with no new sources and nothing to do calls nothing', () => {
    const { log, streamer } = setup({ loadRadius: 0 });
    streamer.update([at(8)]);
    streamer.update([at(8)]);
    expect(log.loads).toEqual(['0,0,0']);
  });

  it('ignores a source with an unmeasurable position', () => {
    const { log, streamer } = setup();
    streamer.update([at(Number.NaN)]);
    expect(log.loads).toEqual([]);
  });

  it('throws when update is called from a callback', () => {
    const streamer: ChunkStreamer<number> = new ChunkStreamer<number>({
      chunkSize: SIZE,
      loadRadius: 0,
      load: () => 1,
      onLoad: () => streamer.update([at(8)]),
    });
    expect(() => streamer.update([at(8)])).toThrow('callback');
    // The guard is released.
    expect(() => streamer.update([])).not.toThrow();
  });

  it('stays consistent when a callback throws, finishing the rest next update', () => {
    let fail = true;
    const { streamer } = setup({
      loadRadius: 8,
      maxInFlight: 10,
      onLoad: () => {
        if (fail)
          throw new Error('boom');
      },
    });
    expect(() => streamer.update([at(8.5)])).toThrow('boom');
    fail = false;
    streamer.update([at(8.5)]);
    expect(streamer.loadedCount).toBe(2);
    expect(streamer.pendingCount).toBe(0);
  });
});

describe('unloading', () => {
  it('unloads a chunk beyond the unload radius once, and keeps one between the radii', () => {
    const { log, streamer } = setup({ loadRadius: 8, maxInFlight: 100, unloadRadius: 40 });
    streamer.update([at(8.5)]);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
    // Chunk 0 ends at 16, so it is exactly 40 from 56: between the radii, it stays.
    streamer.update([at(56)]);
    expect(log.unloads).toEqual([]);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
    streamer.update([at(56.5)]);
    expect(log.unloads).toEqual(['0,0,0']);
    streamer.update([at(56.5)]);
    expect(log.unloads).toEqual(['0,0,0']);
    expect(streamer.status(0, 0, 0)).toBe('unloaded');
    expect(streamer.get(0, 0, 0)).toBeUndefined();
  });

  it('defaults the unload radius to the load radius', () => {
    const { log, streamer } = setup({ loadRadius: 8, maxInFlight: 100 });
    streamer.update([at(8.5)]);
    streamer.update([at(300)]);
    expect(log.unloads.sort()).toEqual(['0,0,0', '1,0,0']);
  });

  it('unloads everything when there are no sources', () => {
    const { log, streamer } = setup({ maxInFlight: 100 });
    streamer.update([at(8)]);
    streamer.update([]);
    expect(log.unloads).toHaveLength(3);
    expect(streamer.loadedCount).toBe(0);
  });

  it('drops a job that settles for a chunk beyond the unload radius, without onLoad', async () => {
    const d = deferred<string>();
    const { log, streamer } = setup({ loadRadius: 0, load: () => d.promise });
    streamer.update([at(8)]);
    streamer.update([at(5000)]);
    expect(streamer.status(0, 0, 0)).toBe('unloaded');
    d.resolve('late');
    await flush();
    streamer.update([at(5000)]);
    expect(log.onLoads).toEqual([]);
    expect(log.unloads).toEqual([]);
    expect(streamer.get(0, 0, 0)).toBeUndefined();
  });

  it('drops a settled but unapplied job when the chunk falls beyond the unload radius', async () => {
    const d = deferred<string>();
    const { log, streamer } = setup({ loadRadius: 0, load: () => d.promise });
    streamer.update([at(8)]);
    d.resolve('x');
    await flush();
    streamer.update([at(5000)]);
    expect(log.onLoads).toEqual([]);
    expect(streamer.status(0, 0, 0)).toBe('unloaded');
  });

  it('applies a late result to a chunk that was unloaded and wanted again only if it is the new job', async () => {
    const jobs: Deferred<string>[] = [];
    const { log, streamer } = setup({
      loadRadius: 0,
      load: () => {
        const d = deferred<string>();
        jobs.push(d);
        return d.promise;
      },
    });
    streamer.update([at(8)]);
    streamer.unload(0, 0, 0);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
    jobs[0]!.resolve('old');
    jobs[1]!.resolve('new');
    await flush();
    streamer.update([at(8)]);
    expect(streamer.get(0, 0, 0)).toBe('new');
    expect(log.onLoads).toEqual(['0,0,0=new<undefined']);
  });

  it('holds a discarded running job in flight until it settles', async () => {
    const jobs: Deferred<string>[] = [];
    const { streamer } = setup({
      loadRadius: 0,
      maxInFlight: 1,
      load: () => {
        const d = deferred<string>();
        jobs.push(d);
        return d.promise;
      },
    });
    streamer.update([at(8)]);
    streamer.unload(0, 0, 0);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(1);
    jobs[0]!.resolve('x');
    await flush();
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
  });

  it('clear discards a running job but holds its slot until it settles', async () => {
    const jobs: Deferred<string>[] = [];
    const { log, streamer } = setup({
      loadRadius: 0,
      maxInFlight: 1,
      load: () => {
        const d = deferred<string>();
        jobs.push(d);
        return d.promise;
      },
    });
    streamer.update([at(8)]);
    streamer.clear();
    expect(streamer.status(0, 0, 0)).toBe('unloaded');
    expect(streamer.pendingCount).toBe(0);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(1);
    jobs[0]!.resolve('x');
    await flush();
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
    expect(log.onLoads).toEqual([]);
    expect(log.unloads).toEqual([]);
  });

  it('unload drops a chunk at once, calling onUnload, and clear unloads all', () => {
    const { log, streamer } = setup({ maxInFlight: 100 });
    streamer.update([at(8)]);
    streamer.unload(1, 0, 0);
    expect(log.unloads).toEqual(['1,0,0']);
    expect(streamer.status(1, 0, 0)).toBe('unloaded');
    streamer.unload(1, 0, 0);
    streamer.unload(40, 0, 0);
    expect(log.unloads).toEqual(['1,0,0']);
    streamer.clear();
    expect(log.unloads.sort()).toEqual(['-1,0,0', '0,0,0', '1,0,0']);
    expect(streamer.loadedCount).toBe(0);
    expect([...streamer.entries()]).toEqual([]);
  });

  it('a chunk unloaded by hand loads again on the next update while in range', () => {
    const { log, streamer } = setup({ loadRadius: 0 });
    streamer.update([at(8)]);
    streamer.unload(0, 0, 0);
    streamer.update([at(8)]);
    expect(log.loads).toEqual(['0,0,0', '0,0,0']);
  });

  it('answers unloaded for coordinates it cannot address', () => {
    const { streamer } = setup();
    expect(streamer.status(70000, 0, 0)).toBe('unloaded');
    expect(streamer.status(0.5, 0, 0)).toBe('unloaded');
    streamer.reload(70000, 0, 0);
    streamer.unload(70000, 0, 0);
  });
});

describe('ready', () => {
  it('holds a chunk as waiting and retries it every update', () => {
    let allowed = false;
    const { log, streamer } = setup({ loadRadius: 0, ready: () => allowed });
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('waiting');
    expect(log.loads).toEqual([]);
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('waiting');
    allowed = true;
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
  });

  it('does not let a held chunk block the others or take a slot', () => {
    const { log, streamer } = setup({ maxInFlight: 1, ready: coord => coord.x !== 0 });
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('waiting');
    expect(log.loads).toEqual(['-1,0,0']);
  });

  it('forgets a waiting chunk that leaves the load radius, with no callbacks', () => {
    const { log, streamer } = setup({ loadRadius: 0, unloadRadius: 100, ready: () => false });
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('waiting');
    streamer.update([at(40)]);
    expect(streamer.status(0, 0, 0)).toBe('unloaded');
    expect(log.unloads).toEqual([]);
  });
});

describe('reload', () => {
  it('re-runs a loaded chunk while get returns the old value, and onLoad gets both', async () => {
    let n = 0;
    const jobs: Deferred<string>[] = [];
    const { log, streamer } = setup({
      loadRadius: 0,
      load: () => {
        n++;
        if (n === 1)
          return 'v1';
        const d = deferred<string>();
        jobs.push(d);
        return d.promise;
      },
    });
    streamer.update([at(8)]);
    log.onLoads.length = 0;
    streamer.reload(0, 0, 0);
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
    expect(streamer.get(0, 0, 0)).toBe('v1');
    expect(streamer.pendingCount).toBe(1);
    jobs[0]!.resolve('v2');
    await flush();
    streamer.update([at(8)]);
    expect(streamer.get(0, 0, 0)).toBe('v2');
    expect(log.onLoads).toEqual(['0,0,0=v2<v1']);
    expect(log.unloads).toEqual([]);
  });

  it('runs reloads ahead of new loads', () => {
    const { log, streamer } = setup({ maxInFlight: 1 });
    streamer.update([at(8)]);
    expect(log.loads).toEqual(['0,0,0']);
    streamer.reload(0, 0, 0);
    streamer.update([at(8)]);
    expect(log.loads).toEqual(['0,0,0', '0,0,0']);
    streamer.update([at(8)]);
    expect(log.loads).toEqual(['0,0,0', '0,0,0', '-1,0,0']);
  });

  it('holds a reload while ready is false and keeps the old value', () => {
    let allowed = true;
    const { log, streamer } = setup({ loadRadius: 0, ready: () => allowed });
    streamer.update([at(8)]);
    allowed = false;
    streamer.reload(0, 0, 0);
    streamer.update([at(8)]);
    expect(log.loads).toEqual(['0,0,0']);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
    allowed = true;
    streamer.update([at(8)]);
    expect(log.loads).toEqual(['0,0,0', '0,0,0']);
  });

  it('does not restart a reload when ready unloads the chunk', () => {
    let unloadOnReady = false;
    const { log, streamer } = setup({
      loadRadius: 0,
      ready: () => {
        if (unloadOnReady) {
          unloadOnReady = false;
          streamer.unload(0, 0, 0);
        }
        return true;
      },
    });
    streamer.update([at(8)]);
    unloadOnReady = true;
    streamer.reload(0, 0, 0);
    streamer.update([at(8)]);
    // Only the fresh record of the same chunk loads; the unloaded one does not run again.
    expect(log.loads).toEqual(['0,0,0', '0,0,0']);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
  });

  it('on a loading chunk applies the running result, then runs once more', async () => {
    const jobs: Deferred<string>[] = [];
    const { log, streamer } = setup({
      loadRadius: 0,
      load: () => {
        const d = deferred<string>();
        jobs.push(d);
        return d.promise;
      },
    });
    streamer.update([at(8)]);
    streamer.reload(0, 0, 0);
    streamer.reload(0, 0, 0);
    jobs[0]!.resolve('first');
    await flush();
    streamer.update([at(8)]);
    expect(streamer.get(0, 0, 0)).toBe('first');
    expect(jobs).toHaveLength(1);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
    jobs[1]!.resolve('second');
    await flush();
    streamer.update([at(8)]);
    expect(streamer.get(0, 0, 0)).toBe('second');
    expect(log.onLoads).toEqual(['0,0,0=first<undefined', '0,0,0=second<first']);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
  });

  it('on a loaded chunk whose reload is running applies that result, then runs once more', async () => {
    let n = 0;
    const jobs: Deferred<string>[] = [];
    const { log, streamer } = setup({
      loadRadius: 0,
      load: () => {
        if (n++ === 0)
          return 'v1';
        const d = deferred<string>();
        jobs.push(d);
        return d.promise;
      },
    });
    streamer.update([at(8)]);
    log.onLoads.length = 0;
    streamer.reload(0, 0, 0);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(1);
    streamer.reload(0, 0, 0);
    jobs[0]!.resolve('v2');
    await flush();
    streamer.update([at(8)]);
    expect(streamer.get(0, 0, 0)).toBe('v2');
    expect(jobs).toHaveLength(1);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
    jobs[1]!.resolve('v3');
    await flush();
    streamer.update([at(8)]);
    expect(streamer.get(0, 0, 0)).toBe('v3');
    expect(log.onLoads).toEqual(['0,0,0=v2<v1', '0,0,0=v3<v2']);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
  });

  it('retries a chunk that has an earlier value when its reload failed and another reload was requested', async () => {
    let n = 0;
    const jobs: Deferred<string>[] = [];
    const { log, streamer } = setup({
      loadRadius: 0,
      load: () => {
        if (n++ === 0)
          return 'v1';
        const d = deferred<string>();
        jobs.push(d);
        return d.promise;
      },
    });
    streamer.update([at(8)]);
    streamer.reload(0, 0, 0);
    streamer.update([at(8)]);
    streamer.reload(0, 0, 0);
    jobs[0]!.reject('bad');
    await flush();
    streamer.update([at(8)]);
    expect(log.errors).toEqual(['0,0,0:bad']);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
    expect(streamer.get(0, 0, 0)).toBe('v1');
    expect(jobs).toHaveLength(1);
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
    jobs[1]!.resolve('v3');
    await flush();
    streamer.update([at(8)]);
    expect(streamer.get(0, 0, 0)).toBe('v3');
    expect(log.errors).toHaveLength(1);
  });

  it('retries a failed chunk', () => {
    let fail = true;
    const { log, streamer } = setup({
      loadRadius: 0,
      load: (coord) => {
        if (fail)
          throw new Error('nope');
        return label(coord);
      },
    });
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('failed');
    fail = false;
    streamer.reload(0, 0, 0);
    expect(streamer.status(0, 0, 0)).toBe('waiting');
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
    expect(log.errors).toHaveLength(1);
  });

  it('does nothing for an unloaded or waiting chunk', () => {
    const { log, streamer } = setup({ loadRadius: 0, ready: () => false });
    streamer.reload(0, 0, 0);
    expect(streamer.status(0, 0, 0)).toBe('unloaded');
    streamer.update([at(8)]);
    streamer.reload(0, 0, 0);
    expect(streamer.status(0, 0, 0)).toBe('waiting');
    expect(log.loads).toEqual([]);
  });

  it('runs once more after a failed running job when a reload was requested', async () => {
    const jobs: Deferred<string>[] = [];
    const { log, streamer } = setup({
      loadRadius: 0,
      load: () => {
        const d = deferred<string>();
        jobs.push(d);
        return d.promise;
      },
    });
    streamer.update([at(8)]);
    streamer.reload(0, 0, 0);
    jobs[0]!.reject('bad');
    await flush();
    streamer.update([at(8)]);
    expect(log.errors).toEqual(['0,0,0:bad']);
    expect(streamer.status(0, 0, 0)).toBe('waiting');
    streamer.update([at(8)]);
    expect(jobs).toHaveLength(2);
  });
});

describe('callbacks', () => {
  it('may call reload, unload and the read methods', () => {
    const seen: string[] = [];
    const streamer: ChunkStreamer<string> = new ChunkStreamer<string>({
      bounds: flat,
      chunkSize: SIZE,
      loadRadius: 8,
      maxInFlight: 10,
      load: coord => label(coord),
      onUnload: coord => seen.push(`unload ${label(coord)}`),
      onLoad: (coord, value, previous) => {
        seen.push(`${value}<${previous}`);
        expect(streamer.get(coord.x, coord.y, coord.z)).toBe(value);
        expect(streamer.status(coord.x, coord.y, coord.z)).toBe('loaded');
        if (previous === undefined)
          streamer.reload(coord.x, coord.y, coord.z);
        if (coord.x === 1)
          streamer.unload(1, 0, 0);
      },
    });
    streamer.update([at(8.5)]);
    expect(seen).toEqual(['0,0,0<undefined', '1,0,0<undefined', 'unload 1,0,0']);
    streamer.update([at(8.5)]);
    // Chunk 0 reloads, as it asked to.
    expect(seen).toContain('0,0,0<0,0,0');
  });

  it('may unload a chunk from its own onError', () => {
    const { streamer } = setup({
      loadRadius: 0,
      onError: () => streamer.unload(0, 0, 0),
      load: () => {
        throw new Error('x');
      },
    });
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('unloaded');
  });
});

describe('errors', () => {
  it('calls onError for a sync throw and leaves the chunk failed, not retried', () => {
    const { log, streamer } = setup({
      loadRadius: 0,
      load: () => {
        throw new Error('sync');
      },
    });
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('failed');
    expect(log.errors).toEqual(['0,0,0:Error: sync']);
    streamer.update([at(8)]);
    streamer.update([at(8)]);
    expect(log.errors).toHaveLength(1);
    expect(streamer.has(0, 0, 0)).toBe(false);
    expect(streamer.pendingCount).toBe(0);
  });

  it('calls onError for a rejection', async () => {
    const d = deferred<string>();
    const { log, streamer } = setup({ loadRadius: 0, load: () => d.promise });
    streamer.update([at(8)]);
    d.reject('rejected');
    await flush();
    expect(log.errors).toEqual([]);
    streamer.update([at(8)]);
    expect(log.errors).toEqual(['0,0,0:rejected']);
    expect(streamer.status(0, 0, 0)).toBe('failed');
  });

  it('frees the slot of a failed job', () => {
    let calls = 0;
    const { streamer } = setup({
      maxInFlight: 1,
      load: (coord) => {
        if (calls++ === 0)
          throw new Error('x');
        return label(coord);
      },
    });
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('failed');
    streamer.update([at(8)]);
    expect(streamer.status(-1, 0, 0)).toBe('loaded');
  });

  it('loads a failed chunk again once it was unloaded and is wanted again', () => {
    let calls = 0;
    const { streamer } = setup({
      loadRadius: 0,
      load: (coord) => {
        if (calls++ === 0)
          throw new Error('x');
        return label(coord);
      },
    });
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('failed');
    streamer.update([at(5000)]);
    expect(streamer.status(0, 0, 0)).toBe('unloaded');
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
  });

  it('keeps the earlier value of a chunk whose reload failed, and unloads it with onUnload', () => {
    let calls = 0;
    const { log, streamer } = setup({
      loadRadius: 0,
      load: (coord) => {
        if (calls++ > 0)
          throw new Error('x');
        return label(coord);
      },
    });
    streamer.update([at(8)]);
    streamer.reload(0, 0, 0);
    streamer.update([at(8)]);
    expect(streamer.status(0, 0, 0)).toBe('failed');
    expect(streamer.get(0, 0, 0)).toBe('0,0,0');
    expect(streamer.has(0, 0, 0)).toBe(true);
    expect(streamer.loadedCount).toBe(0);
    streamer.reload(0, 0, 0);
    expect(streamer.status(0, 0, 0)).toBe('loaded');
    streamer.unload(0, 0, 0);
    expect(log.unloads).toEqual(['0,0,0']);
  });
});
