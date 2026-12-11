import type { Vec3 } from '../math';
import type { ChunkStreamerOptions } from './chunk-streamer';

import { describe, expect, it } from 'vitest';

import { ChunkStreamer } from './chunk-streamer';

const SIZE = { x: 16, y: 16, z: 16 };

function at(x: number, y = 8, z = 8): Vec3 {
  return { x, y, z };
}

function name(level: number, coord: Readonly<Vec3>): string {
  return `${level}:${coord.x},${coord.y},${coord.z}`;
}

interface Deferred { promise: Promise<string>; reject: (e: unknown) => void; resolve: (v: string) => void }

function deferred(): Deferred {
  let resolve!: (v: string) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<string>((res, rej) => {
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

/**
 * A streamer over a small box of chunks (`0..3` on x, `0..1` on y and z unless
 * overridden) with one level above 0 (`lodRadii` `[40]`), loading the node's name,
 * logging callbacks. After `deferLoads()` jobs return promises that the test settles.
 */
function setup(overrides: Partial<ChunkStreamerOptions<string>> = {}) {
  const pending = new Map<string, Deferred>();
  const log = { errors: [] as string[], events: [] as string[], loads: [] as string[], readies: [] as string[] };
  let deferred_ = false;
  const streamer = new ChunkStreamer<string>({
    bounds: { max: { x: 3, y: 1, z: 1 }, min: { x: 0, y: 0, z: 0 } },
    chunkSize: SIZE,
    loadRadius: 100,
    lodRadii: [40],
    maxInFlight: 100,
    onError: (coord, error, level) => log.errors.push(`${name(level, coord)}:${String(error)}`),
    onLoad: (coord, _value, previous, level) => log.events.push(`+${name(level, coord)}${previous === undefined ? '' : '<'}`),
    onUnload: (coord, _value, level) => log.events.push(`-${name(level, coord)}`),
    load: (coord, level) => {
      const id = name(level, coord);
      log.loads.push(id);
      if (!deferred_)
        return id;
      const job = deferred();
      pending.set(id, job);
      return job.promise;
    },
    ready: (coord, level) => {
      log.readies.push(name(level, coord));
      return true;
    },
    ...overrides,
  });
  return {
    log,
    pending,
    streamer,
    deferLoads: () => {
      deferred_ = true;
    },
    async fail(id: string) {
      pending.get(id)?.reject(new Error('boom'));
      pending.delete(id);
      await flush();
    },
    /** Resolves the named pending job with its own name. */
    async finish(...ids: string[]) {
      for (const id of ids) {
        pending.get(id)?.resolve(id);
        pending.delete(id);
      }
      await flush();
    },
  };
}

const CHILDREN_OF_ZERO = [
  '0:0,0,0',
  '0:0,0,1',
  '0:0,1,0',
  '0:0,1,1',
  '0:1,0,0',
  '0:1,0,1',
  '0:1,1,0',
  '0:1,1,1',
];

describe('lod options', () => {
  it.each([
    ['radii that are not ascending', { loadRadius: 100, lodRadii: [40, 40] }],
    ['radii that descend', { loadRadius: 100, lodRadii: [60, 40] }],
    ['a radius of zero', { loadRadius: 100, lodRadii: [0] }],
    ['a radius that is not a number', { loadRadius: 100, lodRadii: [Number.NaN] }],
    ['a radius equal to loadRadius', { loadRadius: 100, lodRadii: [100] }],
    ['a radius above loadRadius', { loadRadius: 100, lodRadii: [40, 120] }],
    ['more than 16 radii', { loadRadius: 100, lodRadii: Array.from({ length: 17 }, (_, i) => i + 1) }],
    ['a negative margin', { lodMargin: -1 }],
    ['a margin that is not finite', { lodMargin: Infinity }],
  ] as [string, Partial<ChunkStreamerOptions<string>>][])('throws a RangeError for %s', (_label, overrides) => {
    expect(() => setup(overrides)).toThrow(RangeError);
  });

  it('accepts a margin of zero, one radius and no radii', () => {
    expect(() => setup({ lodMargin: 0 })).not.toThrow();
    expect(() => setup({ lodRadii: [10] })).not.toThrow();
    expect(() => setup({ lodRadii: undefined })).not.toThrow();
  });
});

describe('layout', () => {
  /** Chunks `-16..15` on x, a row, with two levels: nodes of 1, 2 and 4 chunks. */
  function row() {
    return setup({
      bounds: { max: { x: 15, y: 0, z: 0 }, min: { x: -16, y: 0, z: 0 } },
      loadRadius: 128,
      lodRadii: [32, 64],
    });
  }

  it('picks the level of each chunk by its distance, finer near a source', () => {
    const { streamer } = row();
    streamer.update([at(8)]);
    const levels = Array.from({ length: 36 }, (_, i) => streamer.levelOf(i - 16, 0, 0));
    // Chunk 0 starts at x = 0. Level 0 within 32 units, level 1 within 64, level 2 beyond, none past 128.
    expect(levels.slice(12, 24)).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1]);
    expect(streamer.levelOf(-8, 0, 0)).toBe(2);
    expect(streamer.levelOf(8, 0, 0)).toBe(2);
    expect(streamer.levelOf(15, 0, 0)).toBeUndefined();
    expect(streamer.levelOf(-16, 0, 0)).toBeUndefined();
  });

  it('answers undefined before the first update, after clear and for a fractional chunk', () => {
    const { streamer } = row();
    expect(streamer.levelOf(0, 0, 0)).toBeUndefined();
    streamer.update([at(8)]);
    expect(streamer.levelOf(0, 0, 0)).toBe(0);
    expect(streamer.levelOf(0.5, 0, 0)).toBeUndefined();
    streamer.clear();
    expect(streamer.levelOf(0, 0, 0)).toBeUndefined();
  });

  it('numbers nodes on a grid aligned to 2^level and passes the level to the callbacks', () => {
    const { log, streamer } = row();
    streamer.update([at(8)]);
    // Level 2 node 2 covers chunks 8 to 11, level 1 node -2 chunks -4 and -3, level 0 chunk -1.
    expect(log.loads).toContain('2:2,0,0');
    expect(log.loads).toContain('1:-2,0,0');
    expect(log.loads).toContain('0:-1,0,0');
    expect(log.readies).toContain('2:2,0,0');
    expect(streamer.status(2, 0, 0, 2)).toBe('loaded');
    expect(streamer.status(5, 0, 0, 2)).toBe('unloaded');
    expect(streamer.get(2, 0, 0, 2)).toBe('2:2,0,0');
    expect(streamer.get(2, 0, 0)).toBe('0:2,0,0');
    expect(streamer.has(2, 0, 0, 2)).toBe(true);
    expect(streamer.has(5, 0, 0, 2)).toBe(false);
    const entry = [...streamer.entries()].find(([coord, , level]) => coord.x === 2 && level === 2);
    expect(entry?.[1]).toBe('2:2,0,0');
  });

  it('measures a node from its box clipped to the bounds', () => {
    const { streamer } = setup({
      bounds: { max: { x: 4, y: 0, z: 0 }, min: { x: 0, y: 0, z: 0 } },
      loadRadius: 80,
      lodRadii: [30],
    });
    // The level 1 node over chunks 4 and 5 is chunk 4 alone: 64 to 80, 90 from x = 170, not the 74 of the full node.
    streamer.update([at(170)]);
    expect(streamer.levelOf(4, 0, 0)).toBeUndefined();
    streamer.update([at(150)]);
    expect(streamer.levelOf(4, 0, 0)).toBe(1);
  });

  it('loads nearest first across levels', () => {
    const { log, streamer } = row();
    streamer.update([at(8)]);
    const distance = (id: string): number => {
      const [level, x] = id.split(':').map((part, i) => i === 0 ? Number(part) : Number(part.split(',')[0])) as [number, number];
      const min = x * 2 ** level * 16;
      const max = min + 2 ** level * 16;
      return Math.max(min - 8, 0, 8 - max);
    };
    const distances = log.loads.map(distance);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(new Set(log.loads.map(id => id[0])).size).toBe(3);
  });

  it('keeps every chunk of a level 0 only layout as level 0', () => {
    const { streamer } = setup({ bounds: { max: { x: 3, y: 0, z: 0 }, min: { x: 0, y: 0, z: 0 } }, lodRadii: undefined });
    streamer.update([at(8)]);
    expect(streamer.levelOf(0, 0, 0)).toBe(0);
    expect(streamer.levelOf(3, 0, 0)).toBe(0);
  });
});

describe('swaps', () => {
  /** Node 1:0 shown coarse, then the source moves in so it splits into eight level 0 nodes. */
  async function splitting(overrides: Partial<ChunkStreamerOptions<string>> = {}) {
    const test = setup({ bounds: { max: { x: 1, y: 1, z: 1 }, min: { x: 0, y: 0, z: 0 } }, ...overrides });
    test.streamer.update([at(-100, 16, 16)]);
    expect(test.log.events).toEqual(['+1:0,0,0']);
    test.log.events.length = 0;
    test.log.loads.length = 0;
    test.deferLoads();
    test.streamer.update([at(16, 16, 16)]);
    return test;
  }

  it('applies the new nodes together, then unloads the replaced one', async () => {
    const { finish, log, pending, streamer } = await splitting();
    expect([...pending.keys()].sort()).toEqual(CHILDREN_OF_ZERO);
    await finish(...CHILDREN_OF_ZERO.slice(0, 7));
    streamer.update([at(16, 16, 16)]);
    expect(log.events).toEqual([]);
    expect(streamer.status(0, 0, 0, 1)).toBe('loaded');
    await finish(CHILDREN_OF_ZERO[7] as string);
    streamer.update([at(16, 16, 16)]);
    expect(log.events).toEqual([...CHILDREN_OF_ZERO.map(id => `+${id}`), '-1:0,0,0']);
    expect(streamer.status(0, 0, 0, 1)).toBe('unloaded');
  });

  it('completes a swap larger than maxInFlight', async () => {
    const { finish, log, pending, streamer } = await splitting({ maxInFlight: 1 });
    for (let step = 0; step < 30 && !log.events.includes('-1:0,0,0'); step++) {
      expect(pending.size).toBeLessThanOrEqual(1);
      await finish(...pending.keys());
      streamer.update([at(16, 16, 16)]);
    }
    expect(log.events).toEqual([...CHILDREN_OF_ZERO.map(id => `+${id}`), '-1:0,0,0']);
  });

  it('applies a swap larger than maxAppliedPerUpdate in one update, never split', async () => {
    const { finish, log, pending, streamer } = await splitting({ maxAppliedPerUpdate: 3 });
    await finish(...pending.keys());
    streamer.update([at(16, 16, 16)]);
    expect(log.events).toEqual([...CHILDREN_OF_ZERO.map(id => `+${id}`), '-1:0,0,0']);
  });

  it('counts a swap against maxAppliedPerUpdate and waits for an update where it fits', async () => {
    const bounds = { max: { x: 3, y: 1, z: 1 }, min: { x: 0, y: 0, z: 0 } };
    const { log, streamer } = setup({ bounds, maxAppliedPerUpdate: 3 });
    streamer.update([at(-100, 16, 16)]);
    log.events.length = 0;
    // Node 1:1 is new, so its eight children are lone nodes, nearer than the swap of node 1:0.
    const source = at(70, 16, 16);
    const perUpdate: string[][] = [];
    for (let step = 0; step < 8; step++) {
      streamer.update([source]);
      perUpdate.push(log.events.splice(0));
    }
    const swapAdds = new Set(CHILDREN_OF_ZERO.map(id => `+${id}`));
    const swapUpdates = perUpdate.filter(events => events.some(event => swapAdds.has(event)));
    expect(swapUpdates).toHaveLength(1);
    expect(swapUpdates[0]?.filter(event => swapAdds.has(event))).toHaveLength(8);
    expect(swapUpdates[0]).toContain('-1:0,0,0');
    // The swap waited behind lone nodes that used the budget first.
    expect(perUpdate.findIndex(events => events.some(event => swapAdds.has(event)))).toBeGreaterThan(0);
    for (const events of perUpdate) {
      if (!events.some(event => swapAdds.has(event)))
        expect(events.length).toBeLessThanOrEqual(3);
    }
  });

  it('calls onError for a failing member and keeps the old node until a reload succeeds', async () => {
    const { fail, finish, log, pending, streamer } = await splitting();
    await fail('0:1,1,1');
    await finish(...[...pending.keys()]);
    streamer.update([at(16, 16, 16)]);
    expect(log.errors).toEqual(['0:1,1,1:Error: boom']);
    expect(log.events).toEqual([]);
    expect(streamer.status(0, 0, 0, 1)).toBe('loaded');
    expect(streamer.status(1, 1, 1)).toBe('failed');
    streamer.update([at(16, 16, 16)]);
    expect(log.events).toEqual([]);
    streamer.reload(1, 1, 1);
    streamer.update([at(16, 16, 16)]);
    expect(pending.has('0:1,1,1')).toBe(true);
    await finish('0:1,1,1');
    streamer.update([at(16, 16, 16)]);
    expect(log.events).toEqual([...CHILDREN_OF_ZERO.map(id => `+${id}`), '-1:0,0,0']);
  });

  it('drops an abandoned swap without onLoad and keeps the old node', async () => {
    const { finish, log, pending, streamer } = await splitting();
    await finish(...CHILDREN_OF_ZERO.slice(0, 4));
    // The source leaves before the rest arrives: the node merges back, so its children are not wanted.
    streamer.update([at(-100, 16, 16)]);
    expect(log.events).toEqual([]);
    expect(streamer.status(0, 0, 0, 1)).toBe('loaded');
    for (const id of CHILDREN_OF_ZERO)
      expect(streamer.status(Number(id[2]), Number(id[4]), Number(id[6]))).toBe('unloaded');
    await finish(...pending.keys());
    streamer.update([at(-100, 16, 16)]);
    expect(log.events).toEqual([]);
  });

  it('swaps nothing while a source moves back and forth inside the margin', () => {
    const { log, streamer } = setup({
      bounds: { max: { x: 3, y: 0, z: 0 }, min: { x: 0, y: 0, z: 0 } },
      lodMargin: 20,
    });
    streamer.update([at(20)]);
    expect(streamer.levelOf(0, 0, 0)).toBe(0);
    log.events.length = 0;
    // Node 1:0 spans x 0 to 32. It splits within 40, merges from 60.
    for (const x of [80, 20, 79, 45, 20, 78])
      streamer.update([at(x)]);
    expect(log.events).toEqual([]);
    expect(streamer.levelOf(0, 0, 0)).toBe(0);
    streamer.update([at(100)]);
    expect(streamer.levelOf(0, 0, 0)).toBe(1);
    expect(log.events).toEqual(['+1:0,0,0', '-0:0,0,0', '-0:1,0,0']);
  });

  it('keeps a node split while any source is within its margin, on every axis', () => {
    const { streamer } = setup({ lodMargin: 20 });
    // Node 1:0 spans 0 to 32 on every axis: it splits within 40 of a source and merges once every source is 60 away.
    streamer.update([at(100), at(16, 70, 8)]);
    expect(streamer.levelOf(0, 0, 0)).toBe(0);
    // The second source leaves; the first is 48 away, inside the margin.
    streamer.update([at(80), at(16, 100, 8)]);
    expect(streamer.levelOf(0, 0, 0)).toBe(0);
    // Both are now beyond the margin (63 and 68).
    streamer.update([at(95), at(16, 100, 8)]);
    expect(streamer.levelOf(0, 0, 0)).toBe(1);
  });

  it('runs the reload of a shown node as a swap of one', async () => {
    const { finish, log, pending, streamer } = await splitting();
    await finish(...pending.keys());
    streamer.update([at(16, 16, 16)]);
    log.events.length = 0;
    streamer.reload(0, 0, 0);
    streamer.update([at(16, 16, 16)]);
    expect(streamer.get(0, 0, 0)).toBe('0:0,0,0');
    await finish('0:0,0,0');
    streamer.update([at(16, 16, 16)]);
    expect(log.events).toEqual(['+0:0,0,0<']);
  });

  it('unloads the old nodes at once when the nodes that replace them already have values', () => {
    const { log, streamer } = setup({ bounds: { max: { x: 1, y: 0, z: 0 }, min: { x: 0, y: 0, z: 0 } } });
    streamer.update([at(8)]);
    expect([...streamer.entries()].map(([, , level]) => level)).toEqual([0, 0]);
    log.events.length = 0;
    streamer.update([at(-100)]);
    expect(log.events).toEqual(['+1:0,0,0', '-0:0,0,0', '-0:1,0,0']);
  });
});

/** A small seeded generator, so a failure reproduces. */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('random walk', () => {
  it.each([1, 2, 3])('keeps the shown nodes disjoint and covering with seed %i', async (seed) => {
    const random = mulberry32(seed);
    const unloadRadius = 232;
    const pending = new Map<string, { job: Deferred; level: number; x: number }>();
    const failed = new Set<string>();
    let failures = true;
    const streamer = new ChunkStreamer<string>({
      bounds: { max: { x: 63, y: 0, z: 0 }, min: { x: -64, y: 0, z: 0 } },
      chunkSize: SIZE,
      loadRadius: 200,
      lodMargin: 16,
      lodRadii: [40, 90, 140],
      maxAppliedPerUpdate: 6,
      maxInFlight: 3,
      unloadRadius,
      onError: (coord, _error, level) => failed.add(`${level}:${coord.x}`),
      load: (coord, level) => {
        const job = deferred();
        pending.set(`${level}:${coord.x}`, { job, level, x: coord.x });
        return job.promise;
      },
    });
    const covered = (): Map<number, number> => {
      const chunks = new Map<number, number>();
      for (const [coord, , level] of streamer.entries()) {
        for (let x = coord.x * 2 ** level; x < (coord.x + 1) * 2 ** level; x++) {
          expect(chunks.has(x)).toBe(false);
          chunks.set(x, level);
        }
      }
      return chunks;
    };
    let source = 0;
    let before = new Map<number, number>();
    const step = async (): Promise<void> => {
      for (const [id, entry] of pending) {
        if (random() < 0.5) {
          pending.delete(id);
          if (failures && random() < 0.05)
            entry.job.reject(new Error('boom'));
          else
            entry.job.resolve(id);
        }
      }
      await flush();
      streamer.update([at(source)]);
      for (const id of failed) {
        failed.delete(id);
        if (random() < 0.7) {
          const [level, x] = id.split(':').map(Number) as [number, number];
          streamer.reload(x, 0, 0, level);
        }
      }
      const after = covered();
      for (const x of before.keys()) {
        const distance = Math.max(x * 16 - source, 0, source - (x * 16 + 16));
        if (distance <= unloadRadius)
          expect(after.has(x), `chunk ${x} lost at source ${source}`).toBe(true);
      }
      before = after;
    };
    for (let i = 0; i < 300; i++) {
      source = random() < 0.05 ? random() * 2048 - 1024 : Math.max(-1024, Math.min(1023, source + (random() - 0.5) * 160));
      await step();
    }
    // Settled: with no failures and a still source, the shown nodes become the wanted layout.
    failures = false;
    for (let i = 0; i < 80; i++)
      await step();
    const shown = covered();
    for (let x = -64; x < 64; x++)
      expect(shown.get(x), `chunk ${x}`).toBe(streamer.levelOf(x, 0, 0));
  });
});
