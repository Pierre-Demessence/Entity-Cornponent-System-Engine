import type { Cue, SpanClip, TimelineDirection, TimelineTrack } from './tracks';

import { describe, expect, it } from 'vitest';

import { makeTween, makeTweenSequence } from '../tween';
import { makeTimeline, pauseTimeline, playTimeline, seekTimeline, tickTimeline } from './timeline';
import { makeCueTrack, makeSpanTrack, makeTimelineClip } from './tracks';
import { makeTweenTrack } from './tween-track';

function cues(times: number[]): { log: string[]; track: ReturnType<typeof makeCueTrack> } {
  const log: string[] = [];
  const list: Cue[] = times.map(atMs => ({
    atMs,
    fire: (direction: TimelineDirection) => log.push(`${atMs}${direction > 0 ? '>' : '<'}`),
  }));
  return { log, track: makeCueTrack(list) };
}

describe('makeCueTrack', () => {
  it('starts unmuted and ends at its latest cue', () => {
    const { track } = cues([30, 10, 20]);
    expect(track.muted).toBe(false);
    expect(track.endMs()).toBe(30);
  });

  it('ends at 0 with no cues', () => {
    expect(makeCueTrack([]).endMs()).toBe(0);
  });

  it('fires forward on (from, to]', () => {
    const { log, track } = cues([10, 20, 30]);
    track.play(10, 30, false, 1);
    expect(log).toEqual(['20>', '30>']);
  });

  it('fires backward on [to, from)', () => {
    const { log, track } = cues([10, 20, 30]);
    track.play(30, 10, false, -1);
    expect(log).toEqual(['20<', '10<']);
  });

  it('includes the cue at from when fresh, in both directions', () => {
    const forward = cues([10, 20]);
    forward.track.play(10, 15, true, 1);
    expect(forward.log).toEqual(['10>']);
    const backward = cues([10, 20]);
    backward.track.play(20, 15, true, -1);
    expect(backward.log).toEqual(['20<']);
  });

  it('fires a zero-length move only when fresh, with the given direction', () => {
    const { log, track } = cues([10]);
    track.play(10, 10, false, 1);
    expect(log).toEqual([]);
    track.play(10, 10, true, -1);
    expect(log).toEqual(['10<']);
  });

  it('fires in the order the playhead meets cues, whatever the order given', () => {
    const forward = cues([30, 10, 20]);
    forward.track.play(0, 30, false, 1);
    expect(forward.log).toEqual(['10>', '20>', '30>']);
    const backward = cues([30, 10, 20]);
    backward.track.play(30, 0, false, -1);
    expect(backward.log).toEqual(['20<', '10<']);
  });

  it('keeps array order for cues at the same time going forward, and mirrors it going back', () => {
    const log: string[] = [];
    const track = makeCueTrack([
      { atMs: 5, fire: () => log.push('a') },
      { atMs: 5, fire: () => log.push('b') },
    ]);
    track.play(0, 5, false, 1);
    expect(log).toEqual(['a', 'b']);
    track.play(10, 0, false, -1);
    expect(log).toEqual(['a', 'b', 'b', 'a']);
  });

  it('does not reorder the array it was given', () => {
    const list: Cue[] = [{ atMs: 2, fire: () => {} }, { atMs: 1, fire: () => {} }];
    makeCueTrack(list);
    expect(list.map(c => c.atMs)).toEqual([2, 1]);
  });

  it('throws on a negative or non-finite cue time, naming it', () => {
    expect(() => makeCueTrack([{ atMs: -1, fire: () => {} }])).toThrow(RangeError);
    expect(() => makeCueTrack([{ atMs: -1, fire: () => {} }])).toThrow('-1');
    expect(() => makeCueTrack([{ atMs: Number.NaN, fire: () => {} }])).toThrow('NaN');
    expect(() => makeCueTrack([{ atMs: Infinity, fire: () => {} }])).toThrow('Infinity');
  });

  it('ignores seeks', () => {
    const { log, track } = cues([10]);
    track.seek(50);
    expect(log).toEqual([]);
  });
});

/** Clips that log `A:enter>`, `A:u5>`, `A:exit<`; a `~` ends the entry when the call was a seek. */
function spans(defs: Array<[name: string, startMs: number, durationMs: number]>): {
  clips: SpanClip[];
  log: string[];
  track: ReturnType<typeof makeSpanTrack>;
} {
  const log: string[] = [];
  const mark = (direction: TimelineDirection, seeking: boolean): string => `${direction > 0 ? '>' : '<'}${seeking ? '~' : ''}`;
  const clips: SpanClip[] = defs.map(([name, startMs, durationMs]) => ({
    durationMs,
    startMs,
    enter: (direction, seeking) => log.push(`${name}:enter${mark(direction, seeking)}`),
    exit: (direction, seeking) => log.push(`${name}:exit${mark(direction, seeking)}`),
    update: (localMs, direction, seeking) => log.push(`${name}:u${localMs}${mark(direction, seeking)}`),
  }));
  return { clips, log, track: makeSpanTrack(clips) };
}

describe('makeSpanTrack', () => {
  it('starts unmuted and ends at its latest clip end', () => {
    const { track } = spans([['A', 10, 5], ['B', 0, 40], ['C', 20, 10]]);
    expect(track.muted).toBe(false);
    expect(track.endMs()).toBe(40);
    expect(makeSpanTrack([]).endMs()).toBe(0);
  });

  it('throws on a bad start or duration, naming it', () => {
    expect(() => makeSpanTrack([{ durationMs: 5, startMs: -1 }])).toThrow(RangeError);
    expect(() => makeSpanTrack([{ durationMs: 5, startMs: -1 }])).toThrow('-1');
    expect(() => makeSpanTrack([{ durationMs: 5, startMs: Number.NaN }])).toThrow('NaN');
    expect(() => makeSpanTrack([{ durationMs: -2, startMs: 0 }])).toThrow('-2');
    expect(() => makeSpanTrack([{ durationMs: Infinity, startMs: 0 }])).toThrow('Infinity');
  });

  it('enters then updates when the start is crossed, and updates while inside', () => {
    const { log, track } = spans([['A', 10, 20]]);
    track.play(0, 15, true, 1);
    expect(log).toEqual(['A:enter>', 'A:u5>']);
    log.length = 0;
    track.play(15, 25, false, 1);
    expect(log).toEqual(['A:u15>']);
  });

  it('updates the end then exits when the end is crossed', () => {
    const { log, track } = spans([['A', 10, 20]]);
    track.play(0, 15, true, 1);
    log.length = 0;
    track.play(15, 45, false, 1);
    expect(log).toEqual(['A:u20>', 'A:exit>']);
    log.length = 0;
    track.play(45, 50, false, 1);
    expect(log).toEqual([]);
  });

  it('is active on [start, end): enters at start, exits at end', () => {
    const { log, track } = spans([['A', 10, 20]]);
    track.play(0, 10, true, 1);
    expect(log).toEqual(['A:enter>', 'A:u0>']);
    log.length = 0;
    track.play(10, 30, false, 1);
    expect(log).toEqual(['A:u20>', 'A:exit>']);
  });

  it('calls enter, update and exit for a clip a move skips whole', () => {
    const { log, track } = spans([['A', 10, 5]]);
    track.play(0, 100, true, 1);
    expect(log).toEqual(['A:enter>', 'A:u5>', 'A:exit>']);
  });

  it('enters a clip that starts at the playhead when the playhead is fresh', () => {
    const { log, track } = spans([['A', 0, 10]]);
    track.play(0, 4, true, 1);
    expect(log).toEqual(['A:enter>', 'A:u4>']);
  });

  it('mirrors all of it going backward: enters at the end, updates 0 then exits at the start', () => {
    const { log, track } = spans([['A', 10, 20]]);
    track.play(50, 25, true, -1);
    expect(log).toEqual(['A:enter<', 'A:u15<']);
    log.length = 0;
    track.play(25, 5, false, -1);
    expect(log).toEqual(['A:u0<', 'A:exit<']);
  });

  it('exits a backward move that ends exactly on the start', () => {
    const { log, track } = spans([['A', 0, 10]]);
    track.play(10, 0, true, -1);
    expect(log).toEqual(['A:enter<', 'A:u0<', 'A:exit<']);
  });

  it('calls all three for a clip skipped whole backward', () => {
    const { log, track } = spans([['A', 10, 5]]);
    track.play(100, 0, true, -1);
    expect(log).toEqual(['A:enter<', 'A:u0<', 'A:exit<']);
  });

  it('gives a zero-length clip all three on a crossing only', () => {
    const { log, track } = spans([['Z', 10, 0]]);
    track.play(0, 5, true, 1);
    expect(log).toEqual([]);
    track.play(5, 10, false, 1);
    expect(log).toEqual(['Z:enter>', 'Z:u0>', 'Z:exit>']);
    log.length = 0;
    track.play(10, 20, false, 1);
    track.play(20, 10, false, -1);
    expect(log).toEqual(['Z:enter<', 'Z:u0<', 'Z:exit<']);
  });

  it('fires a zero-length clip at the playhead only when fresh', () => {
    const { log, track } = spans([['Z', 0, 0]]);
    track.play(0, 0, false, 1);
    expect(log).toEqual([]);
    track.play(0, 0, true, 1);
    expect(log).toEqual(['Z:enter>', 'Z:u0>', 'Z:exit>']);
  });

  it('exits adjacent clips before the next enters, in both directions', () => {
    const forward = spans([['B', 10, 10], ['A', 0, 10]]);
    forward.track.play(0, 25, true, 1);
    expect(forward.log).toEqual(['A:enter>', 'A:u10>', 'A:exit>', 'B:enter>', 'B:u10>', 'B:exit>']);
    const backward = spans([['A', 0, 10], ['B', 10, 10]]);
    backward.track.play(25, 0, true, -1);
    expect(backward.log).toEqual(['B:enter<', 'B:u0<', 'B:exit<', 'A:enter<', 'A:u0<', 'A:exit<']);
  });

  it('runs clips at the same time in array order forward, reversed backward', () => {
    const { log, track } = spans([['A', 0, 10], ['B', 0, 10]]);
    track.play(15, 0, false, -1);
    expect(log).toEqual(['B:enter<', 'A:enter<', 'B:u0<', 'B:exit<', 'A:u0<', 'A:exit<']);
    log.length = 0;
    track.play(0, 15, false, 1);
    expect(log).toEqual(['A:enter>', 'B:enter>', 'A:u10>', 'A:exit>', 'B:u10>', 'B:exit>']);
  });

  it('orders events by time, not by the order the clips were given', () => {
    const { log, track } = spans([['late', 20, 5], ['early', 5, 5]]);
    track.play(0, 30, true, 1);
    expect(log).toEqual(['early:enter>', 'early:u5>', 'early:exit>', 'late:enter>', 'late:u5>', 'late:exit>']);
  });

  it('handles overlapping clips independently', () => {
    const { log, track } = spans([['A', 0, 20], ['B', 10, 20]]);
    track.play(0, 15, true, 1);
    expect(log).toEqual(['A:enter>', 'B:enter>', 'A:u15>', 'B:u5>']);
  });

  it('turns around at a clip edge: exit on arrival, enter on the way back', () => {
    const { log, track } = spans([['A', 0, 10]]);
    track.play(0, 10, true, 1);
    log.length = 0;
    track.play(10, 4, false, -1);
    expect(log).toEqual(['A:enter<', 'A:u4<']);
  });

  it('settles a direction change in the middle of a clip without a second enter', () => {
    const { log, track } = spans([['A', 0, 10]]);
    track.play(0, 5, true, 1);
    log.length = 0;
    track.play(5, 2, false, -1);
    expect(log).toEqual(['A:u2<']);
  });

  it('seek enters and exits only where the active state changes, with seeking true', () => {
    const { log, track } = spans([['A', 0, 10], ['B', 10, 10]]);
    track.seek(5);
    expect(log).toEqual(['A:enter>~', 'A:u5>~']);
    log.length = 0;
    track.seek(7);
    expect(log).toEqual(['A:u7>~']);
    log.length = 0;
    track.seek(12);
    expect(log).toEqual(['A:exit>~', 'B:enter>~', 'B:u2>~']);
    log.length = 0;
    track.seek(50);
    expect(log).toEqual(['B:exit>~']);
  });

  it('seek treats a clip as active on [start, end)', () => {
    const { log, track } = spans([['A', 10, 10]]);
    track.seek(10);
    expect(log).toEqual(['A:enter>~', 'A:u0>~']);
    log.length = 0;
    track.seek(20);
    expect(log).toEqual(['A:exit>~']);
  });

  it('seek uses the direction of the last play', () => {
    const { log, track } = spans([['A', 0, 10]]);
    track.play(20, 15, true, -1);
    track.seek(5);
    expect(log).toEqual(['A:enter<~', 'A:u5<~']);
  });

  it('does not enter again when playback follows a seek into the clip', () => {
    const { log, track } = spans([['A', 0, 10]]);
    track.seek(0);
    log.length = 0;
    track.play(0, 3, true, 1);
    expect(log).toEqual(['A:u3>']);
  });

  it('leaves a zero-length clip out of a seek', () => {
    const { log, track } = spans([['Z', 5, 0]]);
    track.seek(5);
    expect(log).toEqual([]);
  });

  it('stops the rest of a call when a callback seeks the timeline, leaving each clip entered once', () => {
    const log: string[] = [];
    const track = makeSpanTrack([
      { durationMs: 10, startMs: 0, enter: () => log.push('A:enter'), exit: () => log.push('A:exit') },
      {
        durationMs: 10,
        startMs: 10,
        exit: () => log.push('B:exit'),
        enter: () => {
          log.push('B:enter');
          track.seek(0);
        },
      },
      { durationMs: 10, startMs: 20, enter: () => log.push('C:enter') },
    ]);
    track.play(0, 30, true, 1);
    // B's enter jumped the clips to 0: A entered again, B left, C never entered.
    expect(log).toEqual(['A:enter', 'A:exit', 'B:enter', 'B:exit', 'A:enter']);
  });
});

describe('makeSpanTrack on a timeline', () => {
  /** The enter and exit entries only: how many updates a tick makes depends on its size. */
  const edges = (log: string[]): string[] => log.filter(entry => !entry.includes(':u'));

  function scene(options: { repeat?: number; speed?: number; yoyo?: boolean } = {}): ReturnType<typeof spans> & { timeline: ReturnType<typeof makeTimeline> } {
    const made = spans([['A', 0, 300], ['B', 300, 400], ['Z', 500, 0], ['C', 650, 350], ['whole', 0, 1000]]);
    return { ...made, timeline: makeTimeline([made.track], { durationMs: 1000, ...options }) };
  }

  it('fires the same enters and exits whatever the tick size, forward and backward', () => {
    const run = (dtMs: number, speed: number): string[] => {
      const { log, timeline } = scene({ speed });
      if (speed < 0)
        seekTimeline(timeline, 1000);
      log.length = 0;
      for (let t = 0; t < 1000; t += dtMs)
        tickTimeline(timeline, Math.min(dtMs, 1000 - t));
      return edges(log);
    };
    for (const speed of [1, -1]) {
      const whole = run(1000, speed);
      expect(whole.length).toBeGreaterThan(8);
      expect(run(1, speed)).toEqual(whole);
      expect(run(7, speed)).toEqual(whole);
      expect(run(100, speed)).toEqual(whole);
    }
  });

  it('exits the whole-timeline clip at the end and enters it again after a loop restart', () => {
    const { log, timeline } = scene({ repeat: 1 });
    tickTimeline(timeline, 999);
    log.length = 0;
    // One tick ends the pass, the loop restart jumps the clips to 0, and the rest plays on.
    tickTimeline(timeline, 2);
    expect(edges(log)).toEqual(['C:exit>', 'whole:exit>', 'A:enter>~', 'whole:enter>~']);
    expect(log.slice(-2)).toEqual(['A:u1>', 'whole:u1>']);
  });

  it('turns a yoyo around at the end: exit on arrival, enter going back', () => {
    const { log, timeline } = scene({ repeat: 1, yoyo: true });
    tickTimeline(timeline, 1000);
    expect(edges(log).filter(entry => entry.startsWith('whole'))).toEqual(['whole:enter>', 'whole:exit>']);
    log.length = 0;
    tickTimeline(timeline, 10);
    expect(edges(log)).toEqual(['C:enter<', 'whole:enter<']);
  });

  it('replays a seek with fireCues as playback, and a silent seek with seeking true', () => {
    const silent = scene();
    seekTimeline(silent.timeline, 400);
    expect(silent.log).toEqual(['B:enter>~', 'B:u100>~', 'whole:enter>~', 'whole:u400>~']);
    const replayed = scene();
    seekTimeline(replayed.timeline, 400, { fireCues: true });
    expect(edges(replayed.log)).toEqual(['A:enter>', 'whole:enter>', 'A:exit>', 'B:enter>']);
  });

  /** A track after the span track that logs every call it gets. */
  function recorder(): { log: string[]; track: TimelineTrack } {
    const log: string[] = [];
    return {
      log,
      track: {
        muted: false,
        endMs: () => 30,
        play: (fromMs, toMs, fresh, direction) => log.push(`play ${fromMs} ${toMs} ${fresh} ${direction}`),
        seek: toMs => log.push(`seek ${toMs}`),
      },
    };
  }

  /** Clips A 0-10, B 10-20, C 20-30; `onEnterB` runs inside B's `enter`. */
  function controlled(onEnterB: (timeline: ReturnType<typeof makeTimeline>) => void): ReturnType<typeof spans> & {
    after: ReturnType<typeof recorder>;
    timeline: ReturnType<typeof makeTimeline>;
  } {
    const made = spans([['A', 0, 10], ['B', 10, 10], ['C', 20, 10]]);
    const after = recorder();
    const timeline = makeTimeline([made.track, after.track], { durationMs: 30 });
    const logEnter = made.clips[1]!.enter;
    let acted = false;
    made.clips[1]!.enter = (direction, seeking, fresh) => {
      logEnter?.(direction, seeking, fresh);
      // Only the first entry acts: a seek back over B would enter it again.
      if (!acted) {
        acted = true;
        onEnterB(timeline);
      }
    };
    return { ...made, after, timeline };
  }

  it('stops the tick when a clip seeks the timeline silently, later tracks only get the seek', () => {
    const { after, log, timeline } = controlled(tl => seekTimeline(tl, 0));
    tickTimeline(timeline, 30);
    // B's enter jumped the clips back to 0: B left, A is entered again, C never was.
    expect(log).toEqual([
      'A:enter>',
      'A:u10>',
      'A:exit>',
      'B:enter>',
      'B:exit>~',
      'A:enter>~',
      'A:u0>~',
    ]);
    expect(after.log).toEqual(['seek 0']);
    expect(timeline.timeMs).toBe(0);
    expect(timeline.playing).toBe(true);
  });

  it('stops the tick when a clip seeks with fireCues, the seek plays the stretch instead', () => {
    const { after, log, timeline } = controlled(tl => seekTimeline(tl, 0, { fireCues: true }));
    tickTimeline(timeline, 30);
    // The nested backward play from 30 to 0 runs to its end; the outer call stops after it.
    expect(log).toEqual([
      'A:enter>',
      'A:u10>',
      'A:exit>',
      'B:enter>',
      'B:u10<',
      'B:exit<',
      'C:enter<',
      'C:u0<',
      'C:exit<',
      'B:enter<',
      'B:u0<',
      'B:exit<',
      'A:enter<',
      'A:u0<',
      'A:exit<',
    ]);
    expect(after.log).toEqual(['play 30 0 false -1']);
    expect(timeline.timeMs).toBe(0);
  });

  it('keeps running the clip call after a pause, and catches the later track up on resume', () => {
    const { after, log, timeline } = controlled(pauseTimeline);
    tickTimeline(timeline, 15);
    // A pause does not move the clips: the call that paused plays on to the playhead.
    expect(log).toEqual(['A:enter>', 'A:u10>', 'A:exit>', 'B:enter>', 'B:u5>']);
    expect(timeline.playing).toBe(false);
    expect(after.log).toEqual([]);
    playTimeline(timeline);
    tickTimeline(timeline, 5);
    expect(after.log).toEqual(['seek 15', 'play 15 20 false 1']);
  });
});

describe('makeTimelineClip', () => {
  /** A 1000 ms child with a cue at 0, 500 and 1000 that logs `c<time><direction>`; extras ride in `tracks`. */
  function nested(options: { childTracks?: TimelineTrack[]; parent?: Parameters<typeof makeTimeline>[1] } = {}): {
    child: ReturnType<typeof makeTimeline>;
    log: string[];
    parent: ReturnType<typeof makeTimeline>;
  } {
    const log: string[] = [];
    const cue = (atMs: number): Cue => ({ atMs, fire: direction => log.push(`c${atMs}${direction > 0 ? '>' : '<'}`) });
    const child = makeTimeline([makeCueTrack([cue(0), cue(500), cue(1000)]), ...(options.childTracks ?? [])], { paused: true });
    const parent = makeTimeline([makeSpanTrack([makeTimelineClip(child, 2000)])], { durationMs: 4000, ...options.parent });
    return { child, log, parent };
  }

  it('lasts as long as the child and starts where it is told', () => {
    const { child } = nested();
    const clip = makeTimelineClip(child, 300);
    expect(clip.startMs).toBe(300);
    expect(clip.durationMs).toBe(1000);
    child.durationMs = 250;
    expect(makeTimelineClip(child, 0).durationMs).toBe(250);
  });

  it('fires the child cues in step with the parent, whatever the tick size', () => {
    const run = (dtMs: number): string[] => {
      const { log, parent } = nested();
      for (let t = 0; t < 4000; t += dtMs)
        tickTimeline(parent, Math.min(dtMs, 4000 - t));
      return log;
    };
    expect(run(4000)).toEqual(['c0>', 'c500>', 'c1000>']);
    expect(run(1)).toEqual(['c0>', 'c500>', 'c1000>']);
    expect(run(333)).toEqual(['c0>', 'c500>', 'c1000>']);
  });

  it('fires the cues backward with the parent moving backward', () => {
    const { log, parent } = nested({ parent: { speed: -1 } });
    seekTimeline(parent, 4000);
    tickTimeline(parent, 4000);
    expect(log).toEqual(['c1000<', 'c500<', 'c0<']);
  });

  it('ignores the child speed, paused state, repeat and yoyo, and mirrors its time', () => {
    const { child, log, parent } = nested();
    Object.assign(child, { playing: false, repeat: 3, speed: -4, yoyo: true });
    tickTimeline(parent, 2250);
    expect(log).toEqual(['c0>']);
    expect(child.timeMs).toBe(250);
    tickTimeline(parent, 1000);
    expect(log).toEqual(['c0>', 'c500>', 'c1000>']);
    expect(child.cycle).toBe(0);
  });

  it('stays silent on a silent parent seek, then fires the cue at the playhead once', () => {
    const { log, parent } = nested();
    seekTimeline(parent, 2500);
    expect(log).toEqual([]);
    tickTimeline(parent, 100);
    expect(log).toEqual(['c500>']);
    seekTimeline(parent, 2400);
    tickTimeline(parent, 200);
    expect(log).toEqual(['c500>', 'c500>']);
  });

  it('does not fire the cue under the playhead again when resumed from a pause', () => {
    const { log, parent } = nested();
    tickTimeline(parent, 2500);
    pauseTimeline(parent);
    playTimeline(parent);
    tickTimeline(parent, 100);
    expect(log).toEqual(['c0>', 'c500>']);
  });

  it('plays the stretch of a parent seek with fireCues', () => {
    const { log, parent } = nested();
    seekTimeline(parent, 2700, { fireCues: true });
    expect(log).toEqual(['c0>', 'c500>']);
    seekTimeline(parent, 2400, { fireCues: true });
    expect(log).toEqual(['c0>', 'c500>', 'c500<']);
  });

  it('plays the child again on the next pass after a loop restart', () => {
    const { log, parent } = nested({ parent: { durationMs: 3000, repeat: 1 } });
    tickTimeline(parent, 2999);
    tickTimeline(parent, 2);
    // The second pass restarts at 0, and the clip is reached again at 2000.
    expect(log).toEqual(['c0>', 'c500>', 'c1000>']);
    tickTimeline(parent, 2500);
    expect(log).toEqual(['c0>', 'c500>', 'c1000>', 'c0>', 'c500>']);
  });

  it('seeks the child to the end when entered backward, firing the cue there', () => {
    const { log, parent } = nested({ parent: { speed: -1 } });
    seekTimeline(parent, 3500);
    tickTimeline(parent, 600);
    expect(log).toEqual(['c1000<']);
    tickTimeline(parent, 500);
    expect(log).toEqual(['c1000<', 'c500<']);
    seekTimeline(parent, 3000);
    tickTimeline(parent, 1);
    expect(log).toEqual(['c1000<', 'c500<', 'c1000<']);
  });

  it('drives the child tween track to the clip time', () => {
    const writes: number[] = [];
    const sequence = makeTweenSequence(makeTween(1000, 0, 1000));
    const { parent } = nested({ childTracks: [makeTweenTrack(value => writes.push(value), [{ sequence, startMs: 0 }])] });
    seekTimeline(parent, 2250);
    expect(writes).toEqual([250]);
    tickTimeline(parent, 2500);
    expect(writes.at(-1)).toBe(1000);
    seekTimeline(parent, 1000);
    expect(writes.at(-1)).toBe(1000);
    seekTimeline(parent, 2600);
    expect(writes.at(-1)).toBe(600);
  });

  it('gives a muted child track no calls and a seek to the clip time once unmuted', () => {
    const log: string[] = [];
    const tracer: TimelineTrack = {
      muted: true,
      endMs: () => 0,
      play: (fromMs, toMs) => log.push(`play ${fromMs} ${toMs}`),
      seek: toMs => log.push(`seek ${toMs}`),
    };
    const { parent } = nested({ childTracks: [tracer] });
    tickTimeline(parent, 2100);
    expect(log).toEqual([]);
    tracer.muted = false;
    tickTimeline(parent, 100);
    expect(log).toEqual(['seek 100', 'play 100 200']);
  });

  it('fires the cue at a clip edge once at a yoyo turnaround', () => {
    const { log, parent } = nested({ parent: { durationMs: 3000, repeat: 1, yoyo: true } });
    tickTimeline(parent, 3000);
    expect(log).toEqual(['c0>', 'c500>', 'c1000>']);
    tickTimeline(parent, 1000);
    // The pass turned around at the clip's end: c1000 fired on arrival, not again.
    expect(log).toEqual(['c0>', 'c500>', 'c1000>', 'c500<', 'c0<']);
    tickTimeline(parent, 500);
    expect(log).toEqual(['c0>', 'c500>', 'c1000>', 'c500<', 'c0<']);
  });

  it('fires the cue at the clip start once when the backward pass turns around there', () => {
    const { child, log } = nested();
    const parent = makeTimeline([makeSpanTrack([makeTimelineClip(child, 0)])], { durationMs: 1000, repeat: 2, yoyo: true });
    tickTimeline(parent, 1000);
    tickTimeline(parent, 1000);
    expect(log).toEqual(['c0>', 'c500>', 'c1000>', 'c500<', 'c0<']);
    tickTimeline(parent, 1000);
    expect(log).toEqual(['c0>', 'c500>', 'c1000>', 'c500<', 'c0<', 'c500>', 'c1000>']);
  });

  it('fires the cue under the playhead again after a silent seek to the clip edge', () => {
    const { log, parent } = nested();
    tickTimeline(parent, 3500);
    expect(log).toEqual(['c0>', 'c500>', 'c1000>']);
    log.length = 0;
    parent.speed = -1;
    seekTimeline(parent, 3000);
    tickTimeline(parent, 1);
    expect(log).toEqual(['c1000<']);
  });

  it('forgets a child track taken out of the list while it waited', () => {
    const tracer: TimelineTrack = { muted: true, endMs: () => 0, play: () => {}, seek: () => {} };
    const { child, parent } = nested({ childTracks: [tracer] });
    tickTimeline(parent, 2100);
    expect(child.needsSeek.has(tracer)).toBe(true);
    child.tracks.splice(child.tracks.indexOf(tracer), 1);
    tickTimeline(parent, 100);
    expect(child.needsSeek.size).toBe(0);
  });

  it('stops the rest of the update when a child cue moves the parent', () => {
    const log: string[] = [];
    const after: TimelineTrack = {
      muted: false,
      endMs: () => 0,
      play: (fromMs, toMs) => log.push(`play ${fromMs} ${toMs}`),
      seek: toMs => log.push(`seek ${toMs}`),
    };
    let jump: (() => void) | undefined;
    const mover = makeCueTrack([{ atMs: 500, fire: () => jump?.() }]);
    const { parent } = nested({ childTracks: [mover, after] });
    jump = () => seekTimeline(parent, 0);
    tickTimeline(parent, 2600);
    // The seek left the clip, so the track after the mover never saw the stale stretch.
    expect(log).not.toContain('play 0 600');
    expect(parent.timeMs).toBe(0);
    expect(log.some(entry => entry.startsWith('play'))).toBe(false);
  });
});
