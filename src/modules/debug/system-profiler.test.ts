import { afterEach, describe, expect, it, vi } from 'vitest';

import { Scheduler } from '#scheduler';

import { SystemProfiler } from './system-profiler';

/** A clock the test steps by hand. */
function clock(): { now: () => number; tick: (ms: number) => void } {
  let t = 0;
  return {
    now: () => t,
    tick: (ms) => {
      t += ms;
    },
  };
}

function time(profiler: SystemProfiler, c: ReturnType<typeof clock>, name: string, ms: number): void {
  profiler.begin(name);
  c.tick(ms);
  profiler.end(name);
}

afterEach(() => vi.restoreAllMocks());

describe('systemProfiler', () => {
  it('reports the last, average and maximum duration of a system', () => {
    const c = clock();
    const profiler = new SystemProfiler({ now: c.now });
    time(profiler, c, 'move', 1);
    time(profiler, c, 'move', 4);
    time(profiler, c, 'move', 1);
    expect(profiler.systems()).toEqual([{ name: 'move', avgMs: 2, lastMs: 1, maxMs: 4 }]);
  });

  it('keeps only the last historySize runs', () => {
    const c = clock();
    const profiler = new SystemProfiler({ historySize: 2, now: c.now });
    time(profiler, c, 'a', 10);
    time(profiler, c, 'a', 1);
    time(profiler, c, 'a', 3);
    expect(profiler.systems()).toEqual([{ name: 'a', avgMs: 2, lastMs: 3, maxMs: 3 }]);
  });

  it('lists systems in the order they first ran, and the tick total is the sum of their last durations', () => {
    const c = clock();
    const profiler = new SystemProfiler({ now: c.now });
    time(profiler, c, 'input', 1);
    time(profiler, c, 'move', 2);
    time(profiler, c, 'input', 0.5);
    expect(profiler.systems().map(s => s.name)).toEqual(['input', 'move']);
    expect(profiler.tickMs).toBe(2.5);
  });

  it('keeps the figures of a system that stops running', () => {
    const c = clock();
    const profiler = new SystemProfiler({ now: c.now });
    time(profiler, c, 'a', 2);
    time(profiler, c, 'b', 3);
    time(profiler, c, 'b', 5);
    expect(profiler.systems().find(s => s.name === 'a')).toEqual({ name: 'a', avgMs: 2, lastMs: 2, maxMs: 2 });
    expect(profiler.tickMs).toBe(7);
  });

  it('keeps at least one run, and falls back to the default for a size that is not a number', () => {
    for (const historySize of [0, -3, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const c = clock();
      const profiler = new SystemProfiler({ historySize, now: c.now });
      time(profiler, c, 'a', 2);
      time(profiler, c, 'a', 4);
      const [timing] = profiler.systems();
      expect(Number.isFinite(timing!.avgMs)).toBe(true);
      expect(timing!.lastMs).toBe(4);
    }
  });

  it('ignores an end without a begin', () => {
    const profiler = new SystemProfiler({ now: clock().now });
    profiler.end('ghost');
    expect(profiler.systems()).toEqual([]);
  });

  it('reset clears every figure', () => {
    const c = clock();
    const profiler = new SystemProfiler({ now: c.now });
    time(profiler, c, 'a', 2);
    profiler.reset();
    expect(profiler.systems()).toEqual([]);
    expect(profiler.tickMs).toBe(0);
  });

  it('adds a performance.measure per run with userTiming', () => {
    const measure = vi.spyOn(performance, 'measure').mockImplementation(() => ({}) as PerformanceMeasure);
    const c = clock();
    const profiler = new SystemProfiler({ now: c.now, userTiming: true });
    c.tick(5);
    time(profiler, c, 'move', 2);
    expect(measure).toHaveBeenCalledWith('system move', { end: 7, start: 5 });
  });

  it('adds no measure without userTiming', () => {
    const measure = vi.spyOn(performance, 'measure');
    const c = clock();
    time(new SystemProfiler({ now: c.now }), c, 'move', 2);
    expect(measure).not.toHaveBeenCalled();
  });

  it('times the systems of a scheduler', () => {
    const c = clock();
    const profiler = new SystemProfiler({ now: c.now });
    const scheduler = new Scheduler<null>()
      .add({ name: 'a', run: () => c.tick(2) })
      .add({ name: 'b', runAfter: ['a'], run: () => c.tick(3) })
      .setProfiler(profiler);
    scheduler.run(null);
    expect(profiler.systems()).toEqual([
      { name: 'a', avgMs: 2, lastMs: 2, maxMs: 2 },
      { name: 'b', avgMs: 3, lastMs: 3, maxMs: 3 },
    ]);
    expect(profiler.tickMs).toBe(5);
  });
});
