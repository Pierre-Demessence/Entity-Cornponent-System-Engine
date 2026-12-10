import type { Cue, TimelineDirection } from './tracks';

import { describe, expect, it } from 'vitest';

import { makeCueTrack } from './tracks';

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
