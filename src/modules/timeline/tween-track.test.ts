import type { Easing } from '../easing';
import type { Vec2 } from '../math';
import type { TweenValue } from '../tween';
import type { TweenClip } from './tween-track';

import { describe, expect, it } from 'vitest';

import { easeInQuad, linear } from '../easing';
import { makeSeededRng } from '../rng';
import { makeTween, makeTweenSequence, seekTweenSequence, tweenSequenceDuration } from '../tween';
import { makeTimeline, pauseTimeline, seekTimeline, tickTimeline } from './timeline';
import { makeTweenTrack } from './tween-track';

/** One clip as plain data, so the same clip can be built twice: once for the track, once as the reference. */
interface ClipSpec {
  durationMs?: number;
  startMs: number;
  steps: { delayMs: number; durationMs: number; easing: Easing; from: number; repeat: number; repeatDelayMs: number; to: number; yoyo: boolean }[];
}

function build(spec: ClipSpec): TweenClip<number> {
  const [first, ...rest] = spec.steps.map(step =>
    makeTween(step.durationMs, step.from, step.to, step.easing, {
      delayMs: step.delayMs,
      repeat: step.repeat,
      repeatDelayMs: step.repeatDelayMs,
      yoyo: step.yoyo,
    }));
  return { durationMs: spec.durationMs, sequence: makeTweenSequence(first!, ...rest), startMs: spec.startMs };
}

function randomSpecs(seed: number): ClipSpec[] {
  const rng = makeSeededRng(seed);
  const int = (min: number, max: number): number => min + Math.floor(rng() * (max - min + 1));
  return Array.from({ length: int(1, 4) }, () => ({
    durationMs: rng() < 0.3 ? int(1, 120) : undefined,
    startMs: int(0, 300),
    steps: Array.from({ length: int(1, 3) }, () => ({
      delayMs: int(0, 10),
      durationMs: int(1, 40),
      easing: rng() < 0.5 ? linear : easeInQuad,
      from: int(-50, 50),
      repeat: int(0, 2),
      repeatDelayMs: int(0, 6),
      to: int(-50, 50),
      yoyo: rng() < 0.5,
    })),
  }));
}

/** The value the plan promises at `timeMs`, computed with `seekTweenSequence` on its own copy of the clips. */
function reference(specs: ClipSpec[]): (timeMs: number) => number {
  const clips = specs.map(build);
  // Start order, array order on a tie: the last clip begun wins, the first one when none has begun.
  const order = clips.map((_, i) => i).sort((a, b) => clips[a]!.startMs - clips[b]!.startMs || a - b);
  return (timeMs) => {
    const begun = order.filter(i => clips[i]!.startMs <= timeMs);
    const clip = clips[begun.at(-1) ?? order[0]!]!;
    const duration = clip.durationMs ?? tweenSequenceDuration(clip.sequence);
    return seekTweenSequence(clip.sequence, Math.min(Math.max(timeMs - clip.startMs, 0), duration));
  };
}

/** A clip of one linear 128 ms tween from `from` to `to`; 128 keeps the values exact. */
function linearClip(startMs: number, from: number, to: number, extra: Partial<TweenClip<number>> = {}): TweenClip<number> {
  return { sequence: makeTweenSequence(makeTween(128, from, to)), startMs, ...extra };
}

describe('makeTweenTrack', () => {
  it('ends at its latest clip, and at 0 with none', () => {
    expect(makeTweenTrack(() => {}, [linearClip(50, 0, 1), linearClip(0, 0, 1, { durationMs: 20 })]).endMs()).toBe(178);
    expect(makeTweenTrack(() => {}, []).endMs()).toBe(0);
  });

  it('starts unmuted and writes nothing with no clips', () => {
    const track = makeTweenTrack(() => {
      throw new Error('apply called');
    }, []);
    expect(track.muted).toBe(false);
    track.play(0, 10, true, 1);
    track.seek(5);
  });

  it('writes the value at the playhead, holds the end value and the first value outside the clip', () => {
    const writes: number[] = [];
    const track = makeTweenTrack(value => writes.push(value), [linearClip(100, 0, 128)]);
    track.seek(0);
    track.play(0, 100, true, 1);
    track.play(100, 150, false, 1);
    track.play(150, 200, false, 1);
    track.play(200, 500, false, 1);
    expect(writes).toEqual([0, 0, 50, 100, 128]);
  });

  it('writes the value for the time it moves to, backward too', () => {
    const writes: number[] = [];
    const track = makeTweenTrack(value => writes.push(value), [linearClip(0, 0, 128)]);
    track.seek(80);
    track.play(80, 30, true, -1);
    track.play(30, 0, false, -1);
    expect(writes).toEqual([80, 30, 0]);
  });

  it('plays the latest-starting clip that has begun, the later in the array on a tie', () => {
    const writes: number[] = [];
    const track = makeTweenTrack(value => writes.push(value), [
      linearClip(0, 100, 100),
      linearClip(50, 200, 200),
      linearClip(50, 300, 300),
    ]);
    for (const time of [0, 49, 50, 500, 20])
      track.seek(time);
    expect(writes).toEqual([100, 100, 300, 300, 100]);
  });

  it('cuts a sequence at its clip duration, and holds the end of a short one', () => {
    const writes: number[] = [];
    const track = makeTweenTrack(value => writes.push(value), [
      linearClip(0, 0, 128, { durationMs: 64 }),
      linearClip(200, 0, 128, { durationMs: 400 }),
    ]);
    expect(track.endMs()).toBe(600);
    for (const time of [25, 90, 150, 250, 590])
      track.seek(time);
    expect(writes).toEqual([25, 64, 64, 50, 128]);
  });

  it('calls apply once per call', () => {
    let calls = 0;
    const track = makeTweenTrack(() => calls++, [linearClip(0, 0, 1), linearClip(40, 0, 1)]);
    track.play(0, 500, true, 1);
    expect(calls).toBe(1);
    track.seek(10);
    expect(calls).toBe(2);
  });

  it('fills the same out object for a Vec2 track on every call', () => {
    const out: Vec2 = { x: 0, y: 0 };
    const seen: Vec2[] = [];
    const sequence = makeTweenSequence(makeTween(100, { x: 0, y: 0 }, { x: 10, y: -10 }));
    const track = makeTweenTrack<Vec2>(value => seen.push(value), [{ sequence, startMs: 0 }], out);
    track.seek(50);
    track.play(50, 100, false, 1);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(out);
    expect(seen[1]).toBe(out);
    expect(out).toEqual({ x: 10, y: -10 });
  });

  it('copies and sorts its clips, so a clip handed in late-first still plays in time order', () => {
    const writes: number[] = [];
    const clips = [linearClip(100, 5, 5), linearClip(0, 1, 1)];
    const track = makeTweenTrack(value => writes.push(value), clips);
    clips.length = 0;
    track.seek(10);
    track.seek(150);
    expect(writes).toEqual([1, 5]);
  });

  it('throws, naming the value, for a bad start or duration', () => {
    const sequence = () => makeTweenSequence(makeTween(10, 0, 1));
    expect(() => makeTweenTrack(() => {}, [{ sequence: sequence(), startMs: -1 }])).toThrow('-1');
    expect(() => makeTweenTrack(() => {}, [{ sequence: sequence(), startMs: Number.NaN }])).toThrow('NaN');
    expect(() => makeTweenTrack(() => {}, [{ durationMs: -5, sequence: sequence(), startMs: 0 }])).toThrow('-5');
    expect(() => makeTweenTrack(() => {}, [{ durationMs: Infinity, sequence: sequence(), startMs: 0 }])).toThrow('Infinity');
  });

  it('throws for a sequence that repeats forever without a durationMs, and takes one with it', () => {
    const forever = () => makeTweenSequence(makeTween(10, 0, 1, linear, { repeat: Infinity, yoyo: true }));
    expect(() => makeTweenTrack(() => {}, [{ sequence: forever(), startMs: 0 }])).toThrow('durationMs');
    const writes: number[] = [];
    const track = makeTweenTrack(value => writes.push(value), [{ durationMs: 100, sequence: forever(), startMs: 0 }]);
    expect(track.endMs()).toBe(100);
    track.seek(15);
    expect(writes).toEqual([0.5]);
  });

  it('matches seekTweenSequence on 200 seeded seeks, forward and backward', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const specs = randomSpecs(seed);
      const expected = reference(specs);
      let written: number | undefined;
      const track = makeTweenTrack<number>(value => (written = value), specs.map(build));
      const rng = makeSeededRng(seed + 1000);
      for (let i = 0; i < 12; i++) {
        const time = Math.floor(rng() * 500);
        track.seek(time);
        expect(written, `seed ${seed} seek ${time}`).toBe(expected(time));
      }
    }
  });

  it('matches seekTweenSequence while the timeline plays forward and backward in ticks', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const specs = randomSpecs(seed);
      const expected = reference(specs);
      let written: number | undefined;
      const track = makeTweenTrack<number>(value => (written = value), specs.map(build));
      const timeline = makeTimeline([track], { durationMs: 600, paused: true });
      const rng = makeSeededRng(seed + 5000);
      for (const speed of [1, -1]) {
        timeline.speed = speed;
        seekTimeline(timeline, speed > 0 ? 0 : 600);
        timeline.playing = true;
        while (timeline.playing) {
          tickTimeline(timeline, 1 + Math.floor(rng() * 40));
          expect(written, `seed ${seed} speed ${speed} time ${timeline.timeMs}`).toBe(expected(timeline.timeMs));
        }
      }
    }
  });

  it('writes the playhead value on a one-millisecond tick run, and after a pause and a seek', () => {
    const writes: TweenValue[] = [];
    const track = makeTweenTrack(value => writes.push(value), [linearClip(0, 0, 128)]);
    const timeline = makeTimeline([track], { durationMs: 128 });
    for (let i = 0; i < 40; i++)
      tickTimeline(timeline, 1);
    pauseTimeline(timeline);
    seekTimeline(timeline, 10);
    expect(writes.slice(0, 40)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    expect(writes.at(-1)).toBe(10);
  });

  it('writes once per call: three times for a tick that crosses a loop restart', () => {
    const writes: number[] = [];
    const track = makeTweenTrack(value => writes.push(value), [linearClip(0, 0, 128)]);
    const timeline = makeTimeline([track], { durationMs: 100, repeat: 1 });
    tickTimeline(timeline, 150);
    // The rest of the first pass, the silent jump back to the start, the second pass.
    expect(writes).toEqual([100, 0, 50]);
  });

  it('gets no calls while muted, and a seek to the playhead on unmute', () => {
    const writes: number[] = [];
    const track = makeTweenTrack(value => writes.push(value), [linearClip(0, 0, 128)]);
    const timeline = makeTimeline([track], { durationMs: 128 });
    tickTimeline(timeline, 10);
    track.muted = true;
    tickTimeline(timeline, 30);
    expect(writes).toEqual([10]);
    track.muted = false;
    tickTimeline(timeline, 10);
    // The seek to the playhead (40), then the tick's own call.
    expect(writes).toEqual([10, 40, 50]);
  });
});
