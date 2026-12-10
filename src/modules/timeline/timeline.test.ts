import type { Timeline, TimelineTrack } from './index';

import { describe, expect, it } from 'vitest';

import { makeSeededRng, randomInt } from '../rng';
import {
  makeCueTrack,
  makeTimeline,
  pauseTimeline,
  playTimeline,
  seekTimeline,
  stopTimeline,
  tickTimeline,
  timelineDone,
  timelineDuration,
  timelineProgress,
  timelineTotalDuration,
} from './index';

/** A track that logs every call, so a test can read exactly what the timeline sent. */
function probe(endMs = 0): { log: string[]; track: TimelineTrack } {
  const log: string[] = [];
  const track: TimelineTrack = {
    muted: false,
    endMs: () => endMs,
    seek: to => log.push(`seek ${to}`),
    play: (from, to, fresh, direction) =>
      log.push(`play ${from}..${to}${fresh ? ' fresh' : ''} ${direction > 0 ? 'fwd' : 'back'}`),
  };
  return { log, track };
}

/** A cue track that logs `<time><arrow>` for each cue fired. */
function cues(times: number[]): { log: string[]; track: TimelineTrack } {
  const log: string[] = [];
  const track = makeCueTrack(times.map(atMs => ({
    atMs,
    fire: direction => log.push(`${atMs}${direction > 0 ? '>' : '<'}`),
  })));
  return { log, track };
}

describe('makeTimeline', () => {
  it('plays from creation with the defaults', () => {
    const tl = makeTimeline([]);
    expect(tl).toMatchObject({
      cycle: 0,
      fresh: true,
      holdLeftMs: 0,
      justFinished: false,
      playing: true,
      repeat: 0,
      repeatDelayMs: 0,
      speed: 1,
      timeMs: 0,
      yoyo: false,
    });
    expect(tl.durationMs).toBeUndefined();
    expect(tl.labels.size).toBe(0);
  });

  it('takes its options, flooring the repeat count and copying tracks and labels', () => {
    const { track } = probe();
    const tracks = [track];
    const labels = { mid: 50 };
    const tl = makeTimeline(tracks, {
      durationMs: 100,
      labels,
      paused: true,
      repeat: 2.9,
      repeatDelayMs: 7,
      speed: 2,
      yoyo: true,
    });
    expect(tl).toMatchObject({ durationMs: 100, playing: false, repeat: 2, repeatDelayMs: 7, speed: 2, yoyo: true });
    expect(tl.labels.get('mid')).toBe(50);
    expect(tl.tracks).toEqual([track]);
    expect(tl.tracks).not.toBe(tracks);
  });

  it('throws on a negative or non-finite durationMs, naming it', () => {
    expect(() => makeTimeline([], { durationMs: -5 })).toThrow('-5');
    expect(() => makeTimeline([], { durationMs: Number.NaN })).toThrow('NaN');
    expect(() => makeTimeline([], { durationMs: Infinity })).toThrow('Infinity');
  });
});

describe('length and progress', () => {
  it('uses durationMs when set, else the latest track end, muted tracks included', () => {
    const a = probe(40);
    const b = probe(90);
    b.track.muted = true;
    const tl = makeTimeline([a.track, b.track]);
    expect(timelineDuration(tl)).toBe(90);
    tl.durationMs = 20;
    expect(timelineDuration(tl)).toBe(20);
  });

  it('follows tracks added later', () => {
    const tl = makeTimeline([probe(10).track]);
    expect(timelineDuration(tl)).toBe(10);
    tl.tracks.push(probe(30).track);
    expect(timelineDuration(tl)).toBe(30);
  });

  it('throws when a track end is not finite', () => {
    const tl = makeTimeline([probe(Infinity).track]);
    expect(() => timelineDuration(tl)).toThrow('Infinity');
    tl.durationMs = 10;
    expect(timelineDuration(tl)).toBe(10);
  });

  it('adds up passes and waits for the total, Infinity when repeating forever', () => {
    const tl = makeTimeline([], { durationMs: 10, repeat: 2, repeatDelayMs: 5 });
    expect(timelineTotalDuration(tl)).toBe(40);
    tl.repeat = Infinity;
    expect(timelineTotalDuration(tl)).toBe(Infinity);
  });

  it('reports the playhead as a fraction of one pass, 0 for no length', () => {
    const tl = makeTimeline([], { durationMs: 80 });
    tickTimeline(tl, 20);
    expect(timelineProgress(tl)).toBe(0.25);
    expect(timelineProgress(makeTimeline([]))).toBe(0);
  });
});

describe('tickTimeline', () => {
  it('plays each tick as one segment, scaled by speed', () => {
    const { log, track } = probe(100);
    const tl = makeTimeline([track]);
    tickTimeline(tl, 30);
    tickTimeline(tl, 20);
    expect(log).toEqual(['play 0..30 fresh fwd', 'play 30..50 fwd']);
    expect(tl.timeMs).toBe(50);
    tl.speed = 2;
    tickTimeline(tl, 10);
    expect(log.at(-1)).toBe('play 50..70 fwd');
  });

  it('plays backward on a negative speed', () => {
    const { log, track } = probe(100);
    const tl = makeTimeline([track], { speed: -1 });
    seekTimeline(tl, 100);
    tickTimeline(tl, 30);
    expect(log).toEqual(['seek 100', 'play 100..70 fresh back']);
    expect(tl.timeMs).toBe(70);
  });

  it('calls nothing while paused or at speed 0', () => {
    const { log, track } = probe(100);
    const tl = makeTimeline([track], { paused: true });
    tickTimeline(tl, 30);
    playTimeline(tl);
    tl.speed = 0;
    tickTimeline(tl, 30);
    expect(log).toEqual([]);
    expect(tl.timeMs).toBe(0);
  });

  it('plays the first frame on a zero tick once, then nothing', () => {
    const { log, track } = probe(100);
    const tl = makeTimeline([track]);
    tickTimeline(tl, 0);
    tickTimeline(tl, 0);
    expect(log).toEqual(['play 0..0 fresh fwd']);
  });

  it('clamps at the end, stops, drops the leftover time and flags justFinished for one tick', () => {
    const { log, track } = probe(100);
    const tl = makeTimeline([track]);
    tickTimeline(tl, 150);
    expect(log).toEqual(['play 0..100 fresh fwd']);
    expect(tl).toMatchObject({ justFinished: true, playing: false, timeMs: 100 });
    expect(timelineDone(tl)).toBe(true);
    tickTimeline(tl, 10);
    expect(tl.justFinished).toBe(false);
    expect(timelineDone(tl)).toBe(true);
    expect(log).toHaveLength(1);
  });

  it('never finishes when repeating forever, however long the tick', () => {
    const tl = makeTimeline([probe(10).track], { repeat: Infinity });
    tickTimeline(tl, 1_000_005);
    expect(tl).toMatchObject({ justFinished: false, playing: true, timeMs: 5 });
    expect(timelineDone(tl)).toBe(false);
  });

  it('throws on a negative or non-finite dtMs, naming it', () => {
    const tl = makeTimeline([]);
    expect(() => tickTimeline(tl, -1)).toThrow('-1');
    expect(() => tickTimeline(tl, Number.NaN)).toThrow('NaN');
    expect(() => tickTimeline(tl, Infinity)).toThrow('Infinity');
  });

  it('follows the playhead past a shortened timeline without running backward', () => {
    const { log, track } = probe(100);
    const tl = makeTimeline([track]);
    tickTimeline(tl, 80);
    tl.durationMs = 50;
    tickTimeline(tl, 1);
    expect(log).toEqual(['play 0..80 fresh fwd']);
    expect(tl).toMatchObject({ justFinished: true, timeMs: 50 });
  });
});

describe('fresh playheads and cues (AC2)', () => {
  it('fires a cue at 0 on the first tick, once', () => {
    const { log, track } = cues([0, 50, 100]);
    const tl = makeTimeline([track]);
    tickTimeline(tl, 10);
    tickTimeline(tl, 10);
    expect(log).toEqual(['0>']);
  });

  it('fires the same cues in the same order whether a pass is 1 tick or 100', () => {
    const times = [0, 37, 50, 100];
    const whole = cues(times);
    tickTimeline(makeTimeline([whole.track]), 100);
    const split = cues(times);
    const tl = makeTimeline([split.track]);
    for (let i = 0; i < 100; i++)
      tickTimeline(tl, 1);
    expect(whole.log).toEqual(['0>', '37>', '50>', '100>']);
    expect(split.log).toEqual(whole.log);
  });

  it('fires the same cues whatever the tick sizes, over loops, waits and yoyo', () => {
    const times = [0, 7, 25, 50];
    const configs = [
      { repeat: 3 },
      { repeat: 3, yoyo: true },
      { repeat: 2, repeatDelayMs: 7 },
      { repeat: 2, speed: 2, yoyo: true },
    ];
    for (const config of configs) {
      const reference = cues(times);
      const ref = makeTimeline([reference.track], { durationMs: 50, ...config });
      for (let i = 0; i < 1000 && ref.playing; i++)
        tickTimeline(ref, 1);
      expect(ref.justFinished || !ref.playing).toBe(true);
      const rand = makeSeededRng(7);
      const random = cues(times);
      const tl = makeTimeline([random.track], { durationMs: 50, ...config });
      while (tl.playing)
        tickTimeline(tl, 1 + randomInt(13, rand));
      expect(random.log).toEqual(reference.log);
      expect(reference.log.length).toBeGreaterThan(4);
    }
  });

  it('fires the same cues whatever the tick sizes, playing backward', () => {
    const times = [0, 7, 25, 50];
    const configs = [
      { repeat: 0, speed: -1 },
      { repeat: 2, speed: -1 },
      { repeat: 2, speed: -1, yoyo: true },
      { repeat: 2, repeatDelayMs: 7, speed: -2 },
    ];
    for (const config of configs) {
      const reference = cues(times);
      const ref = makeTimeline([reference.track], { durationMs: 50, paused: true, ...config });
      seekTimeline(ref, 50);
      playTimeline(ref);
      for (let i = 0; i < 1000 && ref.playing; i++)
        tickTimeline(ref, 1);
      const rand = makeSeededRng(11);
      const random = cues(times);
      const tl = makeTimeline([random.track], { durationMs: 50, paused: true, ...config });
      seekTimeline(tl, 50);
      playTimeline(tl);
      while (tl.playing)
        tickTimeline(tl, 1 + randomInt(13, rand));
      expect(random.log).toEqual(reference.log);
      expect(reference.log.length).toBeGreaterThan(3);
      expect(reference.log[0]).toMatch(/<$/);
    }
  });

  it('fires backward cues on [to, from), with the direction', () => {
    const { log, track } = cues([0, 40, 100]);
    const tl = makeTimeline([track], { speed: -1 });
    seekTimeline(tl, 100);
    tickTimeline(tl, 100);
    expect(log).toEqual(['100<', '40<', '0<']);
  });

  it('does not refire the cue under the playhead on resume, but does after playTimeline(from)', () => {
    const { log, track } = cues([0, 50, 100]);
    const tl = makeTimeline([track]);
    tickTimeline(tl, 50);
    pauseTimeline(tl);
    playTimeline(tl);
    tickTimeline(tl, 10);
    expect(log).toEqual(['0>', '50>']);
    playTimeline(tl, 50);
    tickTimeline(tl, 10);
    expect(log).toEqual(['0>', '50>', '50>']);
  });

  it('is fresh after stopping, after a silent seek, and after finishing then playing again', () => {
    const { log, track } = cues([0, 100]);
    const tl = makeTimeline([track]);
    tickTimeline(tl, 100);
    expect(log).toEqual(['0>', '100>']);
    playTimeline(tl);
    tickTimeline(tl, 0);
    expect(log).toEqual(['0>', '100>', '0>']);
    seekTimeline(tl, 100);
    tickTimeline(tl, 0);
    expect(log.at(-1)).toBe('100>');
    stopTimeline(tl);
    playTimeline(tl);
    tickTimeline(tl, 0);
    expect(log.at(-1)).toBe('0>');
  });

  it('fires a loop restart fresh, so a cue at 0 fires once per pass', () => {
    const { log, track } = cues([0, 100]);
    const tl = makeTimeline([track], { repeat: 1 });
    tickTimeline(tl, 100);
    expect(log).toEqual(['0>', '100>', '0>']);
    tickTimeline(tl, 100);
    expect(log).toEqual(['0>', '100>', '0>', '100>']);
  });

  it('fires a yoyo turnaround without refiring the cue at the end', () => {
    const { log, track } = cues([0, 100]);
    const tl = makeTimeline([track], { repeat: 1, yoyo: true });
    tickTimeline(tl, 200);
    expect(log).toEqual(['0>', '100>', '0<']);
  });

  it('fires a cue at an end once per arrival for yoyo playing in 1 ms ticks', () => {
    const { log, track } = cues([0, 100]);
    const tl = makeTimeline([track], { durationMs: 100, repeat: 3, yoyo: true });
    for (let i = 0; i < 400; i++)
      tickTimeline(tl, 1);
    expect(log).toEqual(['0>', '100>', '0<', '100>', '0<']);
  });
});

describe('seekTimeline (AC3)', () => {
  it('is silent by default: tracks get a seek, no cue fires, the playhead is fresh', () => {
    const c = cues([30]);
    const p = probe();
    const tl = makeTimeline([c.track, p.track], { durationMs: 100 });
    tickTimeline(tl, 10);
    seekTimeline(tl, 60);
    expect(c.log).toEqual([]);
    expect(p.log.at(-1)).toBe('seek 60');
    expect(tl).toMatchObject({ fresh: true, timeMs: 60 });
  });

  it('fires the crossed cues with fireCues, as playback would, and leaves the timeline not fresh', () => {
    const { log, track } = cues([0, 30, 60, 90]);
    const tl = makeTimeline([track], { durationMs: 100 });
    tickTimeline(tl, 10);
    seekTimeline(tl, 60, { fireCues: true });
    expect(log).toEqual(['0>', '30>', '60>']);
    expect(tl.fresh).toBe(false);
    seekTimeline(tl, 30, { fireCues: true });
    expect(log.slice(3)).toEqual(['30<']);
  });

  it('fires the cue at a fresh playhead on a fireCues seek from it', () => {
    const { log, track } = cues([0]);
    const tl = makeTimeline([track], { durationMs: 100 });
    seekTimeline(tl, 0, { fireCues: true });
    expect(log).toEqual(['0>']);
  });

  it('clamps to the pass, keeps cycle and playing, clears the wait and justFinished', () => {
    const tl = makeTimeline([probe(100).track], { repeat: 2, repeatDelayMs: 10 });
    tickTimeline(tl, 105);
    expect(tl.holdLeftMs).toBe(5);
    seekTimeline(tl, 500);
    expect(tl).toMatchObject({ cycle: 0, holdLeftMs: 0, playing: true, timeMs: 100 });
    seekTimeline(tl, -20);
    expect(tl.timeMs).toBe(0);
    const done = makeTimeline([probe(10).track]);
    tickTimeline(done, 10);
    expect(done.justFinished).toBe(true);
    seekTimeline(done, 5);
    expect(done).toMatchObject({ justFinished: false, playing: false });
  });

  it('seeks to a label', () => {
    const tl = makeTimeline([], { durationMs: 100, labels: { mid: 40 } });
    seekTimeline(tl, 'mid');
    expect(tl.timeMs).toBe(40);
  });

  it('throws on an unknown label or a time that is not finite, changing nothing', () => {
    const { log, track } = probe(100);
    const tl = makeTimeline([track]);
    tickTimeline(tl, 10);
    log.length = 0;
    expect(() => seekTimeline(tl, 'nowhere')).toThrow('nowhere');
    expect(() => seekTimeline(tl, Number.NaN)).toThrow('NaN');
    expect(() => seekTimeline(tl, Infinity)).toThrow('Infinity');
    expect(() => playTimeline(tl, 'nowhere')).toThrow('nowhere');
    tl.labels.set('bad', Infinity);
    expect(() => seekTimeline(tl, 'bad')).toThrow('bad');
    expect(log).toEqual([]);
    expect(tl.timeMs).toBe(10);
  });
});

describe('play, pause and stop', () => {
  it('stop pauses, rewinds to 0 and cycle 0, and seeks the tracks', () => {
    const { log, track } = probe(10);
    const tl = makeTimeline([track], { repeat: 2 });
    tickTimeline(tl, 25);
    log.length = 0;
    stopTimeline(tl);
    expect(tl).toMatchObject({ cycle: 0, fresh: true, holdLeftMs: 0, playing: false, timeMs: 0 });
    expect(log).toEqual(['seek 0']);
  });

  it('plays a finished timeline again from its first frame, cycle included', () => {
    const { log, track } = probe(10);
    const tl = makeTimeline([track], { repeat: 1 });
    tickTimeline(tl, 100);
    expect(tl.cycle).toBe(1);
    log.length = 0;
    playTimeline(tl);
    expect(tl).toMatchObject({ cycle: 0, fresh: true, justFinished: false, playing: true, timeMs: 0 });
    expect(log).toEqual(['seek 0']);
  });

  it('plays a finished timeline backward from its end at a negative speed', () => {
    const tl = makeTimeline([probe(10).track]);
    tickTimeline(tl, 10);
    tl.speed = -1;
    playTimeline(tl);
    tickTimeline(tl, 4);
    expect(tl.timeMs).toBe(6);
  });

  it('plays from a time or a label with a silent jump', () => {
    const { log, track } = probe(100);
    const tl = makeTimeline([track], { labels: { act2: 60 }, paused: true });
    playTimeline(tl, 'act2');
    expect(log).toEqual(['seek 60']);
    expect(tl).toMatchObject({ fresh: true, playing: true, timeMs: 60 });
    playTimeline(tl, 20);
    expect(tl.timeMs).toBe(20);
  });
});

describe('passes, waits and direction (AC5)', () => {
  it('restarts a loop with a seek and carries the leftover time', () => {
    const { log, track } = probe(10);
    const tl = makeTimeline([track], { repeat: 1 });
    tickTimeline(tl, 15);
    expect(log).toEqual(['play 0..10 fresh fwd', 'seek 0', 'play 0..5 fresh fwd']);
    expect(tl).toMatchObject({ cycle: 1, timeMs: 5 });
    tickTimeline(tl, 20);
    expect(log.at(-1)).toBe('play 5..10 fwd');
    expect(tl).toMatchObject({ justFinished: true, playing: false, timeMs: 10 });
  });

  it('holds the playhead during the repeat wait, then restarts', () => {
    const { log, track } = probe(10);
    const tl = makeTimeline([track], { repeat: 1, repeatDelayMs: 5 });
    tickTimeline(tl, 12);
    expect(tl).toMatchObject({ cycle: 0, holdLeftMs: 3, timeMs: 10 });
    tickTimeline(tl, 2);
    expect(tl.holdLeftMs).toBe(1);
    tickTimeline(tl, 4);
    expect(tl).toMatchObject({ cycle: 1, holdLeftMs: 0, timeMs: 3 });
    expect(log.slice(-2)).toEqual(['seek 0', 'play 0..3 fresh fwd']);
  });

  it('swings back and forth with yoyo, without a seek, ending at the start', () => {
    const { log, track } = probe(10);
    const tl = makeTimeline([track], { repeat: 1, yoyo: true });
    tickTimeline(tl, 15);
    expect(log).toEqual(['play 0..10 fresh fwd', 'play 10..5 back']);
    tickTimeline(tl, 5);
    expect(log.at(-1)).toBe('play 5..0 back');
    expect(tl).toMatchObject({ justFinished: true, playing: false, timeMs: 0 });
    expect(timelineDone(tl)).toBe(true);
  });

  it('flips the direction of a yoyo whose speed is negative', () => {
    const { log, track } = probe(10);
    const tl = makeTimeline([track], { repeat: 1, speed: -1, yoyo: true });
    seekTimeline(tl, 10);
    tickTimeline(tl, 15);
    expect(log).toEqual(['seek 10', 'play 10..0 fresh back', 'play 0..5 fwd']);
  });

  it('finishes a negative speed at 0 with no repeat on its first tick', () => {
    const { log, track } = cues([0]);
    const tl = makeTimeline([track], { durationMs: 10, speed: -1 });
    tickTimeline(tl, 1);
    expect(tl).toMatchObject({ justFinished: true, playing: false, timeMs: 0 });
    expect(log).toEqual(['0<']);
  });

  it('holds still at speed 0 and clears justFinished', () => {
    const { log, track } = probe(10);
    const tl = makeTimeline([track]);
    tl.justFinished = true;
    tl.speed = 0;
    tickTimeline(tl, 50);
    expect(tl.justFinished).toBe(false);
    expect(tl.timeMs).toBe(0);
    expect(log).toEqual([]);
  });

  it('skips whole passes, playing only the partial passes at both ends', () => {
    const { log, track } = probe(10);
    const tl = makeTimeline([track], { repeat: 9 });
    tickTimeline(tl, 7);
    log.length = 0;
    tickTimeline(tl, 36);
    expect(log).toEqual([
      'play 7..10 fwd',
      'seek 0',
      'play 0..3 fresh fwd',
    ]);
    expect(tl).toMatchObject({ cycle: 4, timeMs: 3 });
  });

  it('fires no cue of a skipped pass', () => {
    const { log, track } = cues([5]);
    const tl = makeTimeline([track], { durationMs: 10, repeat: 5 });
    tickTimeline(tl, 35);
    expect(log).toEqual(['5>', '5>']);
    expect(tl.cycle).toBe(3);
  });

  it('plays a tick of exactly one pass whole, whatever the repeat', () => {
    const { log, track } = cues([0, 5, 10]);
    const tl = makeTimeline([track], { durationMs: 10, repeat: 3 });
    tickTimeline(tl, 10);
    expect(log).toEqual(['0>', '5>', '10>', '0>']);
  });

  it('skips whole passes and waits together, never skipping the last pass', () => {
    const tl = makeTimeline([probe(10).track], { repeat: 2, repeatDelayMs: 10 });
    tickTimeline(tl, 1000);
    expect(tl).toMatchObject({ cycle: 2, justFinished: true, playing: false, timeMs: 10 });
  });

  it('skips yoyo passes, jumping to the other end when the count is odd', () => {
    const even = probe(10);
    const a = makeTimeline([even.track], { repeat: 9, yoyo: true });
    tickTimeline(a, 33);
    expect(even.log).toEqual(['play 0..10 fresh fwd', 'play 10..7 back']);
    expect(a).toMatchObject({ cycle: 3, timeMs: 7 });

    const odd = probe(10);
    const b = makeTimeline([odd.track], { repeat: 9, yoyo: true });
    tickTimeline(b, 43);
    expect(odd.log).toEqual(['play 0..10 fresh fwd', 'seek 0', 'play 0..3 fwd']);
    expect(b).toMatchObject({ cycle: 4, timeMs: 3 });
  });

  it('plays a zero-length timeline\'s cues once, then holds, done when the repeat is finite', () => {
    const finite = cues([0]);
    const tl = makeTimeline([finite.track], { repeat: 3 });
    tickTimeline(tl, 5);
    tickTimeline(tl, 5);
    expect(finite.log).toEqual(['0>']);
    expect(tl).toMatchObject({ justFinished: false, playing: false });
    expect(timelineDone(tl)).toBe(true);

    const forever = cues([0]);
    const loop = makeTimeline([forever.track], { repeat: Infinity });
    tickTimeline(loop, 5);
    tickTimeline(loop, 5);
    expect(forever.log).toEqual(['0>']);
    expect(loop.playing).toBe(true);
    expect(timelineDone(loop)).toBe(false);
  });

  it('flags justFinished on the tick a zero-length timeline completes', () => {
    const tl = makeTimeline([cues([0]).track]);
    tickTimeline(tl, 5);
    expect(tl.justFinished).toBe(true);
    tickTimeline(tl, 5);
    expect(tl.justFinished).toBe(false);
  });

  it('reverses mid-pass when the speed changes sign', () => {
    const tl = makeTimeline([probe(100).track]);
    tickTimeline(tl, 40);
    tl.speed = -1;
    tickTimeline(tl, 10);
    expect(tl.timeMs).toBe(30);
    tickTimeline(tl, 50);
    expect(tl).toMatchObject({ justFinished: true, timeMs: 0 });
  });

  it('is not done while fresh, mid-pass or waiting', () => {
    const tl = makeTimeline([probe(10).track], { repeat: 1, repeatDelayMs: 5 });
    expect(timelineDone(tl)).toBe(false);
    tickTimeline(tl, 10);
    expect(timelineDone(tl)).toBe(false);
    seekTimeline(tl, 10);
    expect(timelineDone(tl)).toBe(false);
  });
});

describe('control calls inside a callback (AC6)', () => {
  it('ends the tick when a callback pauses, leaving later segments and tracks uncalled', () => {
    const later = probe();
    let tl!: Timeline;
    const first = makeCueTrack([{ atMs: 10, fire: () => pauseTimeline(tl) }]);
    tl = makeTimeline([first, later.track], { durationMs: 10, repeat: 1 });
    tickTimeline(tl, 15);
    expect(later.log).toEqual([]);
    expect(tl).toMatchObject({ cycle: 0, playing: false, timeMs: 10 });
  });

  it('catches an uncalled track up with a seek on the next call', () => {
    const later = probe();
    let tl!: Timeline;
    const first = makeCueTrack([{ atMs: 10, fire: () => pauseTimeline(tl) }]);
    tl = makeTimeline([first, later.track], { durationMs: 100 });
    tickTimeline(tl, 50);
    expect(later.log).toEqual([]);
    playTimeline(tl);
    tickTimeline(tl, 10);
    expect(later.log).toEqual(['seek 50', 'play 50..60 fwd']);
  });

  it('lets a seek made by a callback stand', () => {
    const later = probe();
    let tl!: Timeline;
    const first = makeCueTrack([{ atMs: 5, fire: () => seekTimeline(tl, 2) }]);
    tl = makeTimeline([first, later.track], { durationMs: 10 });
    tickTimeline(tl, 10);
    expect(tl).toMatchObject({ fresh: true, playing: true, timeMs: 2 });
    expect(later.log).toEqual(['seek 2']);
    expect(tl.needsSeek.size).toBe(0);
  });

  it('lets a stop or a play made by a callback stand', () => {
    let tl!: Timeline;
    const stopper = makeCueTrack([{ atMs: 5, fire: () => stopTimeline(tl) }]);
    tl = makeTimeline([stopper, probe().track], { durationMs: 10, repeat: 1 });
    tickTimeline(tl, 15);
    expect(tl).toMatchObject({ cycle: 0, playing: false, timeMs: 0 });

    const later = probe();
    const player = makeCueTrack([{ atMs: 5, fire: () => playTimeline(tl, 1) }]);
    tl = makeTimeline([player, later.track], { durationMs: 10 });
    tickTimeline(tl, 10);
    expect(tl).toMatchObject({ playing: true, timeMs: 1 });
    expect(later.log).toEqual(['seek 1']);
  });

  it('ends the tick when a callback pauses during a loop restart', () => {
    let tl!: Timeline;
    const log: string[] = [];
    const watcher: TimelineTrack = {
      muted: false,
      endMs: () => 10,
      play: (from, to) => log.push(`play ${from}..${to}`),
      seek: (to) => {
        log.push(`seek ${to}`);
        pauseTimeline(tl);
      },
    };
    tl = makeTimeline([watcher], { repeat: 2 });
    tickTimeline(tl, 25);
    expect(log).toEqual(['play 0..10', 'seek 0']);
    expect(tl).toMatchObject({ cycle: 1, playing: false, timeMs: 0 });
  });

  it('still lets the rest of one track call run', () => {
    let tl!: Timeline;
    const log: string[] = [];
    const track = makeCueTrack([
      {
        atMs: 1,
        fire: () => {
          pauseTimeline(tl);
          log.push('a');
        },
      },
      { atMs: 2, fire: () => log.push('b') },
    ]);
    tl = makeTimeline([track]);
    tickTimeline(tl, 5);
    expect(log).toEqual(['a', 'b']);
  });
});

describe('muting (AC9)', () => {
  it('gives a muted track no calls, and a seek to the playhead first once it is unmuted', () => {
    const { log, track } = probe(100);
    const tl = makeTimeline([track]);
    track.muted = true;
    tickTimeline(tl, 10);
    tickTimeline(tl, 10);
    expect(log).toEqual([]);
    track.muted = false;
    tickTimeline(tl, 10);
    expect(log).toEqual(['seek 20', 'play 20..30 fwd']);
    tickTimeline(tl, 10);
    expect(log.at(-1)).toBe('play 30..40 fwd');
  });

  it('seeks a track that was muted across a jump, not twice', () => {
    const { log, track } = probe(100);
    const tl = makeTimeline([track]);
    track.muted = true;
    seekTimeline(tl, 50);
    track.muted = false;
    seekTimeline(tl, 60);
    expect(log).toEqual(['seek 60']);
  });

  it('forgets a muted track once it is removed from the timeline', () => {
    const muted = probe(100);
    const other = probe(100);
    const tl = makeTimeline([muted.track, other.track]);
    muted.track.muted = true;
    tickTimeline(tl, 10);
    expect(tl.needsSeek.has(muted.track)).toBe(true);
    tl.tracks.splice(0, 1);
    tickTimeline(tl, 10);
    expect(tl.needsSeek.size).toBe(0);
  });

  it('keeps a muted track in the timeline length', () => {
    const { track } = probe(100);
    track.muted = true;
    expect(timelineDuration(makeTimeline([track]))).toBe(100);
  });
});
