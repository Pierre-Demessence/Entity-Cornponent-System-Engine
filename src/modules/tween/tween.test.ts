import type { Vec2, Vec3 } from '../math';

import { describe, expect, it } from 'vitest';

import { easeInQuad, easeOutQuad } from '../easing';
import {
  makeTween,
  makeTweenSequence,
  resetTween,
  resetTweenSequence,
  seekTween,
  seekTweenSequence,
  tickTween,
  tickTweenSequence,
  tweenDone,
  tweenDuration,
  tweenSequenceDone,
  tweenSequenceDuration,
  tweenSequenceValue,
  tweenValue,
} from './tween';

describe('makeTween', () => {
  it('starts at `from` (fraction 0) with linear default', () => {
    const tw = makeTween(1000, 10, 20);
    expect(tweenValue(tw)).toBe(10);
    expect(tweenDone(tw)).toBe(false);
  });
});

describe('tickTween (linear)', () => {
  it('interpolates linearly across the duration', () => {
    const tw = makeTween(1000, 0, 100);
    expect(tickTween(tw, 250)).toBeCloseTo(25, 10);
    expect(tickTween(tw, 250)).toBeCloseTo(50, 10);
    expect(tickTween(tw, 500)).toBeCloseTo(100, 10);
    expect(tweenDone(tw)).toBe(true);
  });

  it('clamps at `to` once finished', () => {
    const tw = makeTween(100, 0, 5);
    tickTween(tw, 100);
    expect(tweenValue(tw)).toBe(5);
    expect(tickTween(tw, 50)).toBe(5); // no overshoot past `to`
    expect(tweenDone(tw)).toBe(true);
  });

  it('supports a descending range', () => {
    const tw = makeTween(100, 1, 0);
    expect(tickTween(tw, 50)).toBeCloseTo(0.5, 10);
    expect(tickTween(tw, 50)).toBeCloseTo(0, 10);
  });
});

describe('tickTween (eased)', () => {
  it('applies the easing curve to progress', () => {
    const tw = makeTween(100, 0, 100, easeInQuad);
    // easeInQuad(0.5) = 0.25 → value 25.
    expect(tickTween(tw, 50)).toBeCloseTo(25, 10);
  });

  it('eases out toward the end', () => {
    const tw = makeTween(100, 0, 100, easeOutQuad);
    // easeOutQuad(0.5) = 0.75 → value 75.
    expect(tickTween(tw, 50)).toBeCloseTo(75, 10);
  });
});

describe('delay', () => {
  it('holds `from` until the delay has passed', () => {
    const tw = makeTween(100, 0, 100, undefined, { delayMs: 50 });
    expect(tickTween(tw, 30)).toBe(0);
    expect(tickTween(tw, 20)).toBe(0);
    expect(tickTween(tw, 50)).toBeCloseTo(50, 10);
  });

  it('spends the tick\'s remainder on the first leg', () => {
    const tw = makeTween(100, 0, 100, undefined, { delayMs: 50 });
    expect(tickTween(tw, 80)).toBeCloseTo(30, 10);
  });

  it('is not done while the delay runs, even for a zero-length tween', () => {
    const tw = makeTween(0, 0, 10, undefined, { delayMs: 40 });
    expect(tweenDone(tw)).toBe(false);
    expect(tickTween(tw, 30)).toBe(0);
    expect(tweenDone(tw)).toBe(false);
    expect(tickTween(tw, 10)).toBe(10);
    expect(tweenDone(tw)).toBe(true);
  });
});

describe('repeat', () => {
  it('plays `repeat + 1` legs, each from `from` to `to`', () => {
    const tw = makeTween(100, 0, 100, undefined, { repeat: 2 });
    expect(tickTween(tw, 75)).toBeCloseTo(75, 10);
    expect(tickTween(tw, 25)).toBe(0); // the first leg ends and the second starts
    expect(tweenDone(tw)).toBe(false);
    expect(tickTween(tw, 25)).toBeCloseTo(25, 10);
    expect(tickTween(tw, 75)).toBe(0); // the third and last leg starts
    expect(tweenDone(tw)).toBe(false);
    expect(tickTween(tw, 100)).toBe(100);
    expect(tweenDone(tw)).toBe(true);
    expect(tickTween(tw, 100)).toBe(100);
  });

  it('carries a long tick across several legs', () => {
    const tw = makeTween(100, 0, 100, undefined, { repeat: Infinity });
    expect(tickTween(tw, 1250)).toBeCloseTo(50, 10);
    expect(tweenDone(tw)).toBe(false);
  });

  it('finishes on `to` when a long tick passes the last leg', () => {
    const tw = makeTween(100, 0, 100, undefined, { repeat: 2 });
    expect(tickTween(tw, 10_000)).toBe(100);
    expect(tweenDone(tw)).toBe(true);
  });

  it('never finishes when repeating forever', () => {
    const tw = makeTween(100, 0, 100, undefined, { repeat: Infinity });
    tickTween(tw, 100);
    expect(tweenDone(tw)).toBe(false);
    expect(tickTween(tw, 30)).toBeCloseTo(30, 10);
  });

  it('waits `repeatDelayMs` between legs, holding the value the leg ended on', () => {
    const tw = makeTween(100, 0, 100, undefined, { repeat: 1, repeatDelayMs: 50 });
    expect(tickTween(tw, 100)).toBe(100);
    expect(tickTween(tw, 40)).toBe(100);
    expect(tickTween(tw, 10)).toBe(0); // the wait is over, the second leg starts
    expect(tickTween(tw, 100)).toBe(100);
    expect(tweenDone(tw)).toBe(true);
  });

  it('does not wait after the last leg', () => {
    const tw = makeTween(100, 0, 100, undefined, { repeat: 1, repeatDelayMs: 50 });
    tickTween(tw, 250);
    expect(tweenDone(tw)).toBe(true);
  });

  it('terminates for zero-length legs', () => {
    const finite = makeTween(0, 0, 1, undefined, { repeat: 3 });
    expect(tickTween(finite, 10)).toBe(1);
    expect(tweenDone(finite)).toBe(true);
    const forever = makeTween(0, 0, 1, undefined, { repeat: Infinity });
    expect(tickTween(forever, 10)).toBe(1);
  });
});

describe('yoyo', () => {
  it('swings `from → to → from` over two legs', () => {
    const tw = makeTween(100, 0, 100, undefined, { repeat: 1, yoyo: true });
    expect(tickTween(tw, 50)).toBeCloseTo(50, 10);
    expect(tickTween(tw, 50)).toBeCloseTo(100, 10);
    expect(tickTween(tw, 25)).toBeCloseTo(75, 10);
    expect(tickTween(tw, 75)).toBeCloseTo(0, 10);
    expect(tweenDone(tw)).toBe(true);
  });

  it('ends on `to` after an odd number of legs', () => {
    const tw = makeTween(100, 0, 100, undefined, { repeat: 2, yoyo: true });
    tickTween(tw, 300);
    expect(tweenValue(tw)).toBe(100);
    expect(tweenDone(tw)).toBe(true);
  });

  it('plays the return leg as the outbound curve run backward', () => {
    const tw = makeTween(100, 0, 100, easeInQuad, { repeat: 1, yoyo: true });
    tickTween(tw, 100);
    // Backward at half time: the same value the outbound leg had at half time.
    expect(tickTween(tw, 50)).toBeCloseTo(25, 10);
  });

  it('keeps swinging when repeating forever', () => {
    const tw = makeTween(100, 0, 100, undefined, { repeat: Infinity, yoyo: true });
    expect(tickTween(tw, 150)).toBeCloseTo(50, 10); // back down
    expect(tickTween(tw, 100)).toBeCloseTo(50, 10); // and up again
  });

  it('holds the leg\'s end between legs', () => {
    const tw = makeTween(100, 0, 100, undefined, { repeat: 1, repeatDelayMs: 20, yoyo: true });
    expect(tickTween(tw, 110)).toBe(100);
    expect(tickTween(tw, 10)).toBe(100);
    expect(tickTween(tw, 50)).toBeCloseTo(50, 10);
  });
});

describe('chunked ticks', () => {
  it('reach the same state as one long tick', () => {
    const options = { delayMs: 35, repeat: 4, repeatDelayMs: 15, yoyo: true };
    for (const total of [0, 20, 35, 80, 135, 400, 612, 2000]) {
      const whole = makeTween(60, 0, 1, easeOutQuad, options);
      const pieces = makeTween(60, 0, 1, easeOutQuad, options);
      tickTween(whole, total);
      for (let spent = 0; spent < total; spent += 7)
        tickTween(pieces, Math.min(7, total - spent));
      expect(tweenValue(pieces)).toBeCloseTo(tweenValue(whole), 9);
      expect(tweenDone(pieces)).toBe(tweenDone(whole));
    }
  });

  it('agree when a tick skips several legs mid-run, with and without yoyo or forever', () => {
    const variants = [
      { repeat: 6, repeatDelayMs: 15 },
      { repeat: 6, repeatDelayMs: 15, yoyo: true },
      { repeat: Infinity, repeatDelayMs: 15 },
      { repeat: Infinity, repeatDelayMs: 15, yoyo: true },
    ];
    for (const options of variants) {
      const whole = makeTween(40, 0, 1, undefined, options);
      const pieces = makeTween(40, 0, 1, undefined, options);
      tickTween(whole, 200); // 200 / 55 per leg: three whole legs skipped, mid-fourth
      for (let spent = 0; spent < 200; spent += 5)
        tickTween(pieces, 5);
      expect(whole.cycle).toBe(3);
      expect(pieces.cycle).toBe(3);
      expect(tweenValue(pieces)).toBeCloseTo(tweenValue(whole), 9);
      expect(tweenDone(whole)).toBe(false);
    }
  });
});

describe('numeric type', () => {
  it('keeps a scalar tween assignable from any number', () => {
    const tw = makeTween(100, 0, 1);
    tw.from = 5;
    tw.to = 9;
    expect(tweenValue(tw)).toBe(5);
  });
});

describe('repeat count', () => {
  it('rounds a fractional count down', () => {
    const tw = makeTween(100, 0, 1, undefined, { repeat: 1.5, yoyo: true });
    expect(tw.repeat).toBe(1);
    tickTween(tw, 5000);
    expect(tweenDone(tw)).toBe(true);
    expect(tweenValue(tw)).toBe(0);
  });
});

describe('vector values', () => {
  it('interpolates a Vec2 component-wise', () => {
    const tw = makeTween<Vec2>(100, { x: 0, y: 10 }, { x: 100, y: 30 });
    expect(tickTween(tw, 50)).toEqual({ x: 50, y: 20 });
  });

  it('interpolates a Vec3 component-wise', () => {
    const tw = makeTween<Vec3>(100, { x: 0, y: 0, z: 4 }, { x: 10, y: 20, z: 8 });
    expect(tickTween(tw, 50)).toEqual({ x: 5, y: 10, z: 6 });
  });

  it('leaves `z` off a Vec2 result', () => {
    const tw = makeTween<Vec2>(100, { x: 0, y: 0 }, { x: 1, y: 1 });
    expect('z' in tickTween(tw, 50)).toBe(false);
  });

  it('fills the `out` object it is given', () => {
    const tw = makeTween<Vec2>(100, { x: 0, y: 0 }, { x: 10, y: 20 });
    const out = { x: -1, y: -1 };
    expect(tickTween(tw, 50, out)).toBe(out);
    expect(out).toEqual({ x: 5, y: 10 });
  });

  it('does not alias `from` or `to`', () => {
    const tw = makeTween<Vec2>(100, { x: 0, y: 0 }, { x: 10, y: 10 });
    const value = tweenValue(tw);
    value.x = 99;
    expect(tw.from).toEqual({ x: 0, y: 0 });
  });

  it('yoyos a vector back to its start', () => {
    const tw = makeTween<Vec2>(100, { x: 0, y: 0 }, { x: 10, y: 20 }, undefined, { repeat: 1, yoyo: true });
    expect(tickTween(tw, 200)).toEqual({ x: 0, y: 0 });
  });
});

describe('resetTween', () => {
  it('restarts from the beginning', () => {
    const tw = makeTween(100, 0, 100);
    tickTween(tw, 100);
    expect(tweenValue(tw)).toBe(100);
    resetTween(tw);
    expect(tweenValue(tw)).toBe(0);
  });

  it('retargets from/to and duration in one call', () => {
    const tw = makeTween(100, 0, 100);
    tickTween(tw, 100);
    resetTween(tw, { durationMs: 200, from: 50, to: 60 });
    expect(tweenValue(tw)).toBe(50);
    expect(tickTween(tw, 100)).toBeCloseTo(55, 10); // halfway of 200ms
    expect(tickTween(tw, 100)).toBeCloseTo(60, 10);
  });

  it('re-arms the delay and the repeat count', () => {
    const tw = makeTween(100, 0, 100, undefined, { delayMs: 20, repeat: 1, repeatDelayMs: 10 });
    tickTween(tw, 500);
    expect(tweenDone(tw)).toBe(true);
    resetTween(tw);
    expect(tweenDone(tw)).toBe(false);
    expect(tickTween(tw, 20)).toBe(0);
    expect(tickTween(tw, 100)).toBe(100);
    expect(tweenDone(tw)).toBe(false); // the second leg is still to come
  });

  it('retargets a vector tween', () => {
    const tw = makeTween<Vec2>(100, { x: 0, y: 0 }, { x: 10, y: 10 });
    resetTween(tw, { from: { x: 5, y: 5 }, to: { x: 15, y: 25 } });
    expect(tickTween(tw, 50)).toEqual({ x: 10, y: 15 });
  });
});

describe('tween sequence', () => {
  it('plays its steps one after another', () => {
    const seq = makeTweenSequence(makeTween(100, 0, 10), makeTween(100, 20, 30));
    expect(tickTweenSequence(seq, 50)).toBeCloseTo(5, 10);
    expect(tickTweenSequence(seq, 50)).toBe(20); // the second step starts where it says
    expect(tickTweenSequence(seq, 50)).toBeCloseTo(25, 10);
    expect(tweenSequenceDone(seq)).toBe(false);
    expect(tickTweenSequence(seq, 50)).toBe(30);
    expect(tweenSequenceDone(seq)).toBe(true);
  });

  it('hands the rest of a tick to the next step', () => {
    const seq = makeTweenSequence(makeTween(100, 0, 10), makeTween(100, 20, 30), makeTween(100, 40, 50));
    expect(tickTweenSequence(seq, 275)).toBeCloseTo(47.5, 10);
    expect(seq.index).toBe(2);
  });

  it('runs to the end on a tick longer than the whole sequence', () => {
    const seq = makeTweenSequence(makeTween(100, 0, 10), makeTween(100, 20, 30));
    expect(tickTweenSequence(seq, 5000)).toBe(30);
    expect(tweenSequenceDone(seq)).toBe(true);
  });

  it('leaves a pause between steps with a step delay', () => {
    const seq = makeTweenSequence(
      makeTween(100, 0, 10),
      makeTween(100, 10, 20, undefined, { delayMs: 50 }),
    );
    expect(tickTweenSequence(seq, 130)).toBe(10); // 20 ms of the second step's delay left
    expect(tickTweenSequence(seq, 70)).toBeCloseTo(15, 10);
  });

  it('plays each step with its own repeat and yoyo', () => {
    const seq = makeTweenSequence(
      makeTween(100, 0, 10, undefined, { repeat: 1, yoyo: true }),
      makeTween(100, 50, 60),
    );
    expect(tickTweenSequence(seq, 150)).toBeCloseTo(5, 10);
    expect(seq.index).toBe(0);
    expect(tickTweenSequence(seq, 100)).toBeCloseTo(55, 10);
    expect(seq.index).toBe(1);
  });

  it('stays on a step that repeats forever', () => {
    const seq = makeTweenSequence(
      makeTween(100, 0, 10, undefined, { repeat: Infinity }),
      makeTween(100, 20, 30),
    );
    tickTweenSequence(seq, 10_000);
    expect(seq.index).toBe(0);
    expect(tweenSequenceDone(seq)).toBe(false);
  });

  it('passes through zero-length steps', () => {
    const seq = makeTweenSequence(makeTween(0, 0, 1), makeTween(0, 2, 3), makeTween(100, 4, 8));
    expect(tickTweenSequence(seq, 50)).toBeCloseTo(6, 10);
  });

  it('chains vector steps and fills `out`', () => {
    const seq = makeTweenSequence<Vec2>(
      makeTween(100, { x: 0, y: 0 }, { x: 10, y: 0 }),
      makeTween(100, { x: 10, y: 0 }, { x: 10, y: 10 }),
    );
    const out = { x: 0, y: 0 };
    expect(tickTweenSequence(seq, 150, out)).toBe(out);
    expect(out).toEqual({ x: 10, y: 5 });
    expect(tweenSequenceValue(seq)).toEqual({ x: 10, y: 5 });
  });

  it('resets to its first step', () => {
    const seq = makeTweenSequence(makeTween(100, 0, 10), makeTween(100, 20, 30));
    tickTweenSequence(seq, 500);
    resetTweenSequence(seq);
    expect(seq.index).toBe(0);
    expect(tweenSequenceValue(seq)).toBe(0);
    expect(tweenSequenceDone(seq)).toBe(false);
    expect(tickTweenSequence(seq, 150)).toBeCloseTo(25, 10);
  });
});

describe('tweenDuration', () => {
  it('is one leg for a plain tween', () => {
    expect(tweenDuration(makeTween(300, 0, 1))).toBe(300);
  });

  it('adds the delay, every leg and the waits between legs', () => {
    const tw = makeTween(50, 0, 1, undefined, { delayMs: 100, repeat: 2, repeatDelayMs: 10 });
    expect(tweenDuration(tw)).toBe(100 + 3 * 50 + 2 * 10);
  });

  it('follows a retargeted leg duration', () => {
    const tw = makeTween(100, 0, 1);
    resetTween(tw, { durationMs: 40 });
    expect(tweenDuration(tw)).toBe(40);
  });

  it('is Infinity when the tween repeats forever, even with zero-length legs', () => {
    expect(tweenDuration(makeTween(100, 0, 1, undefined, { repeat: Infinity }))).toBe(Infinity);
    expect(tweenDuration(makeTween(0, 0, 1, undefined, { repeat: Infinity }))).toBe(Infinity);
  });

  it('is the time after which the tween is done', () => {
    const tw = makeTween(80, 0, 1, undefined, { delayMs: 20, repeat: 1, repeatDelayMs: 30, yoyo: true });
    tickTween(tw, tweenDuration(tw) - 1);
    expect(tweenDone(tw)).toBe(false);
    tickTween(tw, 1);
    expect(tweenDone(tw)).toBe(true);
  });
});

describe('tweenSequenceDuration', () => {
  it('sums the steps', () => {
    const seq = makeTweenSequence(
      makeTween(100, 0, 1),
      makeTween(50, 0, 1, undefined, { delayMs: 25, repeat: 1, repeatDelayMs: 10 }),
    );
    expect(tweenSequenceDuration(seq)).toBe(100 + 25 + 100 + 10);
  });

  it('is Infinity when a step repeats forever', () => {
    const seq = makeTweenSequence(makeTween(100, 0, 1), makeTween(10, 0, 1, undefined, { repeat: Infinity }));
    expect(tweenSequenceDuration(seq)).toBe(Infinity);
  });
});

describe('seekTween', () => {
  const make = () => makeTween(200, 0, 100, undefined, { delayMs: 100, repeat: 1, repeatDelayMs: 50, yoyo: true });

  it('returns the value at a time, wherever the tween is now', () => {
    const tw = make();
    tickTween(tw, 1000);
    const expected: [number, number][] = [
      [0, 0],
      [50, 0], // still in the delay
      [100, 0],
      [200, 50],
      [300, 100], // end of the first leg
      [325, 100], // holding through the repeat wait
      [350, 100], // the yoyo leg starts at `to`
      [450, 50],
      [550, 0],
      [9999, 0], // past the end rests on the end
    ];
    for (const [ms, value] of expected)
      expect(seekTween(tw, ms)).toBeCloseTo(value, 10);
  });

  it('counts a negative time as 0', () => {
    const tw = make();
    tickTween(tw, 250);
    expect(seekTween(tw, -40)).toBe(0);
    expect(tickTween(tw, 200)).toBeCloseTo(50, 10);
  });

  it('leaves the tween ready to tick on from the new time', () => {
    const tw = make();
    seekTween(tw, 200);
    expect(tickTween(tw, 100)).toBe(100);
    expect(tweenDone(tw)).toBe(false);
  });

  it('matches ticking 1 ms at a time, whatever the options', () => {
    const options = [
      {},
      { delayMs: 7 },
      { repeat: 3 },
      { repeat: 3, yoyo: true },
      { repeat: 2, repeatDelayMs: 4 },
      { delayMs: 3, repeat: 2, repeatDelayMs: 4, yoyo: true },
      { repeat: Infinity, yoyo: true },
    ];
    for (const opts of options) {
      const ticked = makeTween(10, 0, 100, easeInQuad, opts);
      const seeked = makeTween(10, 0, 100, easeInQuad, opts);
      for (let ms = 0; ms <= 80; ms++) {
        expect(seekTween(seeked, ms)).toBeCloseTo(tweenValue(ticked), 8);
        tickTween(ticked, 1);
      }
    }
  });

  it('seeks backward from the end as it would from a fresh tween', () => {
    const options = { delayMs: 3, repeat: 2, repeatDelayMs: 4, yoyo: true };
    const used = makeTween(10, 0, 100, easeInQuad, options);
    tickTween(used, 1000);
    for (const ms of [55, 20, 33, 0, 41]) {
      const fresh = makeTween(10, 0, 100, easeInQuad, options);
      expect(seekTween(used, ms)).toBeCloseTo(seekTween(fresh, ms), 10);
    }
  });

  it('seeks a zero-length tween to its end', () => {
    expect(seekTween(makeTween(0, 3, 9), 0)).toBe(9);
  });

  it('seeks a vector tween and fills `out`', () => {
    const tw = makeTween<Vec2>(100, { x: 0, y: 0 }, { x: 10, y: 20 });
    const out = { x: -1, y: -1 };
    expect(seekTween(tw, 50, out)).toBe(out);
    expect(out).toEqual({ x: 5, y: 10 });
  });

  it('throws on a time that is not finite', () => {
    const tw = makeTween(100, 0, 1);
    expect(() => seekTween(tw, Number.NaN)).toThrow(RangeError);
    expect(() => seekTween(tw, Infinity)).toThrow(/Infinity/);
    expect(() => seekTween(tw, -Infinity)).toThrow(RangeError);
  });
});

describe('seekTweenSequence', () => {
  const make = () => makeTweenSequence(
    makeTween(100, 0, 10),
    makeTween(50, 20, 30, undefined, { delayMs: 25, repeat: 1, yoyo: true }),
    makeTween(0, 5, 6),
  );

  it('returns the value at a time, in either direction', () => {
    const seq = make();
    expect(seekTweenSequence(seq, 50)).toBeCloseTo(5, 10);
    expect(seekTweenSequence(seq, 112)).toBe(20); // inside the second step's delay
    expect(seekTweenSequence(seq, 150)).toBeCloseTo(25, 10);
    expect(seekTweenSequence(seq, 275)).toBe(6); // past the last step
    expect(seekTweenSequence(seq, 20)).toBeCloseTo(2, 10); // back to the first step
    expect(seq.index).toBe(0);
    expect(seekTweenSequence(seq, -5)).toBe(0);
  });

  it('matches ticking 1 ms at a time', () => {
    const ticked = make();
    const seeked = make();
    for (let ms = 0; ms <= 300; ms++) {
      expect(seekTweenSequence(seeked, ms)).toBeCloseTo(tweenSequenceValue(ticked), 8);
      tickTweenSequence(ticked, 1);
    }
  });

  it('seeks a vector sequence into `out`', () => {
    const seq = makeTweenSequence(
      makeTween<Vec2>(100, { x: 0, y: 0 }, { x: 10, y: 0 }),
      makeTween<Vec2>(100, { x: 10, y: 0 }, { x: 10, y: 10 }),
    );
    const out = { x: 0, y: 0 };
    expect(seekTweenSequence(seq, 150, out)).toBe(out);
    expect(out).toEqual({ x: 10, y: 5 });
  });

  it('throws on a time that is not finite', () => {
    expect(() => seekTweenSequence(make(), Number.NaN)).toThrow(RangeError);
  });
});
