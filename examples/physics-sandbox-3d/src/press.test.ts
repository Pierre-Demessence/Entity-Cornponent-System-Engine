import { describe, expect, it } from 'vitest';

import { createPressTracker } from './press';

describe('press tracker', () => {
  it('reports a press that stays put as a click', () => {
    const press = createPressTracker(5);
    press.start(1, 100, 100);
    expect(press.move(1, 102, 101)).toBeNull();
    expect(press.end(1, false)).toBe(true);
  });

  it('turns a press that moves past the slop into a drag, not a click', () => {
    const press = createPressTracker(5);
    press.start(1, 100, 100);
    expect(press.move(1, 110, 100)).toEqual({ dx: 10, dy: 0 });
    expect(press.move(1, 112, 95)).toEqual({ dx: 2, dy: -5 });
    expect(press.end(1, false)).toBe(false);
  });

  it('does not fire for a cancelled press', () => {
    const press = createPressTracker(5);
    press.start(1, 0, 0);
    expect(press.end(1, true)).toBe(false);
  });

  it('ignores a second pointer while one is held', () => {
    const press = createPressTracker(5);
    press.start(1, 0, 0);
    press.start(2, 50, 50);
    expect(press.move(2, 80, 80)).toBeNull();
    expect(press.end(2, false)).toBe(false);
    expect(press.end(1, false)).toBe(true);
  });

  it('takes a new press once the last one ended', () => {
    const press = createPressTracker(5);
    press.start(1, 0, 0);
    press.end(1, false);
    press.start(2, 0, 0);
    expect(press.end(2, false)).toBe(true);
  });
});
