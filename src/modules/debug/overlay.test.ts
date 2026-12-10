import type { TagDef } from '#component-store';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { simpleComponent } from '#component-store';
import { Scheduler } from '#scheduler';
import { EcsWorld } from '#world';

import { FrameStats } from '../stats';
import { Gizmos } from './gizmos';
import { createDebugOverlay } from './overlay';
import { DEBUG_PANEL_CLASS } from './panel-view';

const Position = simpleComponent<{ x: number; y: number }>('position', { x: 'number', y: 'number' });
const Player: TagDef = { name: 'player' };

function makeWorld(): EcsWorld {
  const world = new EcsWorld();
  world.registerComponent(Position);
  world.registerTag(Player);
  return world;
}

const panel = (): HTMLElement | null => document.querySelector<HTMLElement>(`.${DEBUG_PANEL_CLASS}`);
function press(code: string, init: KeyboardEventInit = {}, target: EventTarget = window): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, ...init });
  target.dispatchEvent(event);
  return event;
}

let frames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;
function runFrame(at: number): void {
  const pending = frames;
  frames = new Map();
  for (const callback of pending.values()) callback(at);
}

beforeEach(() => {
  vi.useFakeTimers();
  frames = new Map();
  nextFrame = 1;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(nextFrame, callback);
    return nextFrame++;
  });
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => frames.delete(handle));
  // jsdom has no 2D context; the panel skips the frame graph without one.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.head.replaceChildren();
});

describe('createDebugOverlay', () => {
  it('starts hidden, with the gizmos off', () => {
    const gizmos = new Gizmos({ enabled: true });
    const overlay = createDebugOverlay({ getWorld: makeWorld, gizmos });
    expect(overlay.visible).toBe(false);
    expect(panel()!.hidden).toBe(true);
    expect(gizmos.enabled).toBe(false);
    overlay.dispose();
  });

  it('shows by enabling the gizmos and attaching the profiler, and hiding undoes both', () => {
    const gizmos = new Gizmos({ enabled: true });
    const scheduler = new Scheduler<null>().add({ name: 'a', run: () => {} });
    const overlay = createDebugOverlay({ getWorld: makeWorld, gizmos, scheduler });
    overlay.show();
    expect(overlay.visible).toBe(true);
    expect(panel()!.hidden).toBe(false);
    expect(gizmos.enabled).toBe(true);
    gizmos.point({ x: 0, y: 0 }, undefined, { durationMs: 1000 });
    scheduler.run(null);
    expect(panel()!.textContent).toContain('a');

    overlay.hide();
    expect(panel()!.hidden).toBe(true);
    expect(gizmos.enabled).toBe(false);
    expect(gizmos.entries).toHaveLength(0);
    const setProfiler = vi.spyOn(scheduler, 'setProfiler');
    overlay.show();
    expect(setProfiler).toHaveBeenCalledOnce();
    overlay.dispose();
  });

  it('toggles with F3 and prevents its default', () => {
    const overlay = createDebugOverlay({ getWorld: makeWorld });
    const first = press('F3');
    expect(first.defaultPrevented).toBe(true);
    expect(overlay.visible).toBe(true);
    press('F3');
    expect(overlay.visible).toBe(false);
    overlay.dispose();
  });

  it('ignores a held key, other keys, and a toggle key of null', () => {
    const overlay = createDebugOverlay({ getWorld: makeWorld });
    press('F3', { repeat: true });
    press('KeyA');
    expect(overlay.visible).toBe(false);
    overlay.dispose();

    const none = createDebugOverlay({ getWorld: makeWorld, toggleKey: null });
    expect(press('F3').defaultPrevented).toBe(false);
    expect(none.visible).toBe(false);
    none.dispose();

    const custom = createDebugOverlay({ getWorld: makeWorld, toggleKey: 'Backquote' });
    press('F3');
    expect(custom.visible).toBe(false);
    press('Backquote');
    expect(custom.visible).toBe(true);
    custom.dispose();
  });

  it('keeps keys pressed in the panel from window listeners, but F3 still toggles', () => {
    const overlay = createDebugOverlay({ getWorld: makeWorld });
    overlay.show();
    const seen = vi.fn();
    const released = vi.fn();
    window.addEventListener('keydown', seen);
    window.addEventListener('keyup', released);
    const search = panel()!.querySelector('input')!;
    press('KeyA', {}, search);
    search.dispatchEvent(new KeyboardEvent('keypress', { bubbles: true, code: 'KeyA' }));
    expect(seen).not.toHaveBeenCalled();
    // A release always reaches the game, so a key held while the player clicks the panel is not left held.
    search.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, code: 'KeyA' }));
    expect(released).toHaveBeenCalledOnce();
    press('KeyA', {}, document.body);
    expect(seen).toHaveBeenCalledOnce();
    press('F3', {}, search);
    expect(overlay.visible).toBe(false);
    window.removeEventListener('keydown', seen);
    window.removeEventListener('keyup', released);
    overlay.dispose();
  });

  it('refreshes four times a second while shown, and stops when hidden', () => {
    const getWorld = vi.fn(makeWorld);
    const overlay = createDebugOverlay({ getWorld });
    overlay.show();
    expect(getWorld).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(getWorld).toHaveBeenCalledTimes(5);
    overlay.hide();
    expect(frames.size).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(getWorld).toHaveBeenCalledTimes(5);
    overlay.dispose();
  });

  it('samples frame time, ignoring the first frame and a long gap', () => {
    const sample = vi.spyOn(FrameStats.prototype, 'sample');
    const overlay = createDebugOverlay({ getWorld: makeWorld });
    overlay.show();
    runFrame(100);
    expect(sample).not.toHaveBeenCalled();
    runFrame(116);
    runFrame(132);
    runFrame(5000);
    expect(sample.mock.calls.map(([ms]) => ms)).toEqual([16, 16]);
    runFrame(5016);
    expect(sample).toHaveBeenLastCalledWith(16);
    expect(frames.size).toBe(1);
    overlay.dispose();
  });

  it('lists only the scheduler systems that ran, by cost, and drops removed ones', () => {
    let t = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    const scheduler = new Scheduler<null>()
      .add({ name: 'cheap', run: () => { t += 1; } })
      .add({ name: 'costly', runAfter: ['cheap'], run: () => { t += 5; } })
      .add({ name: 'gone', runAfter: ['costly'], run: () => { t += 2; } });
    const overlay = createDebugOverlay({ getWorld: makeWorld, scheduler });
    overlay.show();
    scheduler.run(null);
    scheduler.remove('gone');
    vi.advanceTimersByTime(250);
    const names = [...panel()!.querySelectorAll('td.name')].map(td => td.textContent);
    expect(names).toEqual(['costly', 'cheap']);
    // The removed system's 2 ms is not in the total.
    expect(panel()!.querySelector('summary .aside')!.textContent).toBe('6.00 ms');
    overlay.dispose();
  });

  it('switches a gizmo group from its checkbox', () => {
    const gizmos = new Gizmos({ enabled: true });
    const overlay = createDebugOverlay({ getWorld: makeWorld, gizmos });
    overlay.show();
    gizmos.point({ x: 0, y: 0 }, undefined, { group: 'physics' });
    vi.advanceTimersByTime(250);
    const box = panel()!.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    expect(box.checked).toBe(true);
    box.click();
    expect(gizmos.isGroupEnabled('physics')).toBe(false);
    overlay.dispose();
  });

  it('walks the world only while the entities section is open', () => {
    const world = makeWorld();
    const live = vi.spyOn(world, 'liveEntities');
    const overlay = createDebugOverlay({ getWorld: () => world });
    world.createEntity();
    overlay.show();
    vi.advanceTimersByTime(250);
    expect(live).not.toHaveBeenCalled();
    const details = panel()!.querySelectorAll('details')[3]!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    expect(live).toHaveBeenCalled();
    expect(panel()!.querySelectorAll('.row')).toHaveLength(1);
    overlay.dispose();
  });

  it('inspects the entity a game selects, and says when it is destroyed', () => {
    const world = makeWorld();
    const id = world.createEntity();
    world.getStore(Position).set(id, { x: 3, y: 4 });
    const overlay = createDebugOverlay({ getWorld: () => world });
    overlay.show();
    const details = panel()!.querySelectorAll('details')[3]!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    overlay.select(id);
    expect(panel()!.querySelector('.pick')!.textContent).toContain('position');
    expect(panel()!.querySelector('.pick')!.textContent).toContain('3');
    world.destroyEntity(id);
    vi.advanceTimersByTime(250);
    expect(panel()!.querySelector('.gone')!.textContent).toBe('destroyed');
    overlay.dispose();
  });

  it('closes from the panel\'s close button', () => {
    const overlay = createDebugOverlay({ getWorld: makeWorld });
    overlay.show();
    panel()!.querySelector<HTMLButtonElement>('.close')!.click();
    expect(overlay.visible).toBe(false);
    overlay.dispose();
  });

  it('dispose removes the panel, its style and its listeners, and detaches the profiler', () => {
    const scheduler = new Scheduler<null>().add({ name: 'a', run: () => {} });
    const overlay = createDebugOverlay({ getWorld: makeWorld, scheduler });
    // jsdom schedules a few timers of its own when the panel's style is added.
    const idle = vi.getTimerCount();
    overlay.show();
    const setProfiler = vi.spyOn(scheduler, 'setProfiler');
    overlay.dispose();
    expect(setProfiler).toHaveBeenCalledWith(null);
    expect(panel()).toBeNull();
    expect(document.head.querySelector('style')).toBeNull();
    expect(frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(idle);
    press('F3');
    expect(overlay.visible).toBe(false);
    expect(panel()).toBeNull();
    overlay.dispose();
  });

  it('does not detach a profiler it never attached', () => {
    const scheduler = new Scheduler<null>();
    const overlay = createDebugOverlay({ getWorld: makeWorld, scheduler });
    const setProfiler = vi.spyOn(scheduler, 'setProfiler');
    overlay.dispose();
    expect(setProfiler).not.toHaveBeenCalled();
  });

  describe('when off', () => {
    it('builds nothing and returns an inert handle', () => {
      const getWorld = vi.fn(makeWorld);
      const gizmos = new Gizmos({ enabled: true });
      const interval = vi.spyOn(globalThis, 'setInterval');
      const overlay = createDebugOverlay({ enabled: false, getWorld, gizmos });
      press('F3');
      overlay.show();
      overlay.toggle();
      overlay.select(undefined);
      overlay.dispose();
      expect(overlay.visible).toBe(false);
      expect(panel()).toBeNull();
      expect(document.head.querySelector('style')).toBeNull();
      expect(gizmos.enabled).toBe(true);
      expect(getWorld).not.toHaveBeenCalled();
      expect(interval).not.toHaveBeenCalled();
      expect(frames.size).toBe(0);
    });

    it('is the default in a production build, and on in a development one', () => {
      vi.stubEnv('DEV', false);
      createDebugOverlay({ getWorld: makeWorld });
      expect(panel()).toBeNull();
      vi.stubEnv('DEV', true);
      const overlay = createDebugOverlay({ getWorld: makeWorld });
      expect(panel()).not.toBeNull();
      overlay.dispose();
    });
  });
});
