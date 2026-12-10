# `@pierre/ecs/modules/tween`

The `Tween` value primitive — interpolates a number, a `Vec2` or a `Vec3`
`from → to` over a duration along an easing curve, with an optional start delay,
repeat count and yoyo. A `TweenSequence` plays tweens one after another.

It **composes** existing primitives rather than reinventing them: a
[`Timer`](../timer/README.md) tracks each leg's time, an
[`Easing`](../easing/README.md) curve reshapes progress, and `lerp` from
[`modules/math`](../math/README.md) does the value interpolation.

Plain data plus functions that mutate it in place, like `Timer` — **not** an ECS
component. Read the current value each tick wherever you animate (render code, a
system, a callback). A `Vec2` / `Vec3` tween moves every component along the one
curve; for channels that need different curves, run one tween per channel.

## API

```ts
type TweenValue = number | Vec2 | Vec3;

interface Tween<V extends TweenValue = number> {
  from: V;
  to: V;
  easing: Easing;
  readonly timer: Timer; // the current leg's progress
  cycle: number;         // index of the current leg, 0 for the first
  delayMs: number;       // wait before the first leg
  repeat: number;        // legs after the first; Infinity repeats forever
  repeatDelayMs: number; // wait between legs
  yoyo: boolean;         // odd legs play backward
  // plus delayLeftMs, holdLeftMs: the waits still to run
}

interface TweenOptions { delayMs?; repeat?; repeatDelayMs?; yoyo? }   // all default off

makeTween(durationMs, from, to, easing?, options?): Tween<V>   // default easing linear, one leg
tickTween(tw, dtMs, out?): V      // advance + return current eased value
tweenValue(tw, out?): V           // current eased value without advancing
tweenDone(tw): boolean            // every leg played; never true when repeating forever
tweenDuration(tw): number         // the whole run; Infinity when repeating forever
seekTween(tw, ms, out?): V        // jump to ms after the start, return the value there
resetTween(tw, { from?, to?, durationMs? }?): void   // restart, optionally retarget

interface TweenSequence<V> { steps: Tween<V>[]; index: number }

makeTweenSequence(first, ...rest): TweenSequence<V>
tickTweenSequence(seq, dtMs, out?): V   // advance + return the playing step's value
tweenSequenceValue(seq, out?): V
tweenSequenceDone(seq): boolean         // the last step is done
tweenSequenceDuration(seq): number      // the steps' runs added up
seekTweenSequence(seq, ms, out?): V     // jump to ms after the start, return the value there
resetTweenSequence(seq): void
```

`durationMs` is the length of **one leg**. The whole run takes
`delayMs + (repeat + 1) × durationMs + repeat × repeatDelayMs`, which
`tweenDuration` returns. Pass `out` for a `Vec2` / `Vec3` tween to fill an
existing object instead of allocating one.

- **Delay** holds `from` until it has passed; a tick that crosses it spends the
  rest on the first leg.
- **Repeat** replays `from → to`, jumping back to `from` at each new leg. A leg
  that ends mid-tick starts the next one with the time left over. With
  `repeatDelayMs`, the value holds where the leg ended during the wait.
- **Yoyo** plays every odd leg as the previous one run backward, easing
  included, so a tween with `repeat: 1, yoyo: true` swings `from → to → from`.
  After an odd number of legs it rests on `to`.
- **Sequence** steps keep their own delay, repeat and yoyo, and a step's delay
  makes a pause between two steps. The next step takes the time the previous
  one left over. A step that repeats forever never ends, so it holds the
  sequence.
- **Seek** puts a tween or sequence at a time after its start, forward or back,
  and returns the value there: the same value as ticking that long from the
  start. A negative time counts as `0`, a time past the end rests on the end,
  and a time that is not finite throws a `RangeError`. The tween keeps playing
  from there on the next tick.

## Usage

```ts
import { easeOutBack, easeOutQuad } from '@pierre/ecs/modules/easing';
import {
  makeTween,
  makeTweenSequence,
  resetTween,
  seekTween,
  tickTween,
  tickTweenSequence,
  tweenDone,
  tweenSequenceDuration,
} from '@pierre/ecs/modules/tween';

// Pop a pickup in with a little overshoot:
const pop = makeTween(250, 0, 1, easeOutBack);
// each frame:
const scale = tickTween(pop, dtMs);
if (tweenDone(pop)) { /* settle */ }

// Re-aim a value mid-flight (e.g. chase a new target):
resetTween(pop, { from: scale, to: 1.2, durationMs: 120 });

// Bump a sprite 6 px out and back, after a 100 ms wait:
const bump = makeTween(70, { x: 0, y: 0 }, { x: 6, y: 0 }, easeOutQuad, {
  delayMs: 100, repeat: 1, yoyo: true,
});
const offset = { x: 0, y: 0 };
tickTween(bump, dtMs, offset);   // offset is filled in place

// Slide in, then wiggle forever:
const intro = makeTweenSequence(
  makeTween(300, -200, 0, easeOutQuad),
  makeTween(400, -10, 10, undefined, { repeat: Infinity, yoyo: true }),
);
const x = tickTweenSequence(intro, dtMs);

// Scrub: show the value 120 ms into the animation, then play on from there:
const scrubbed = seekTween(pop, 120);
tickTween(pop, dtMs);

// How long a run lasts (Infinity when it repeats forever):
const lengthMs = tweenSequenceDuration(intro);
```

## Not included

- **`TweenDef` ECS component + system** — deferred. No current consumer animates
  via a component (they read `tweenValue` inline). Add when a consumer needs
  declarative per-entity tweens.
- **Parallel tracks** — tweens that start together or overlap. Run one tween per
  track, each ticked with the same `dtMs`, or lay them on a [`modules/timeline`](../timeline/README.md).

Import via `@pierre/ecs/modules/tween`. Depends on `modules/timer`,
`modules/easing`, and `modules/math`.
