import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_UNLOCK_EVENTS, unlockAudioContext } from './unlock-audio-context';

type FakeState = 'closed' | 'interrupted' | 'running' | 'suspended';

class FakeContext extends EventTarget {
  resumeCalls = 0;
  /** What `resume()` does: `'ok'` starts the context, `'stay'` resolves still suspended, `'reject'` rejects. */
  resumeOutcome: 'ok' | 'reject' | 'stay' = 'ok';
  state: FakeState;

  constructor(state: FakeState = 'suspended') {
    super();
    this.state = state;
  }

  resume(): Promise<void> {
    this.resumeCalls += 1;
    if (this.resumeOutcome === 'reject')
      return Promise.reject(new Error('blocked'));
    if (this.resumeOutcome === 'ok')
      this.state = 'running';
    return Promise.resolve();
  }

  setState(state: FakeState): void {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

const asContext = (fake: FakeContext): AudioContext => fake as unknown as AudioContext;
const flush = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

describe('unlockAudioContext', () => {
  it('resumes synchronously on the first default input event', () => {
    const fake = new FakeContext();
    const target = new EventTarget();
    unlockAudioContext(asContext(fake), { target });

    target.dispatchEvent(new Event('keydown'));

    expect(fake.resumeCalls).toBe(1);
  });

  it('listens to every default event type', () => {
    for (const type of DEFAULT_UNLOCK_EVENTS) {
      const fake = new FakeContext();
      const target = new EventTarget();
      unlockAudioContext(asContext(fake), { target });

      target.dispatchEvent(new Event(type));

      expect(fake.resumeCalls, type).toBe(1);
    }
  });

  it('detaches and calls onUnlock once the context is running', async () => {
    const fake = new FakeContext();
    const target = new EventTarget();
    const onUnlock = vi.fn();
    unlockAudioContext(asContext(fake), { onUnlock, target });

    target.dispatchEvent(new Event('keydown'));
    await flush();
    target.dispatchEvent(new Event('keydown'));

    expect(fake.resumeCalls).toBe(1);
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it('keeps listening while the context stays suspended', async () => {
    const fake = new FakeContext();
    fake.resumeOutcome = 'stay';
    const target = new EventTarget();
    const onUnlock = vi.fn();
    unlockAudioContext(asContext(fake), { onUnlock, target });

    target.dispatchEvent(new Event('pointerdown'));
    await flush();
    target.dispatchEvent(new Event('pointerup'));
    await flush();

    expect(fake.resumeCalls).toBe(2);
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it('keeps listening after a rejected resume and unlocks on a later input', async () => {
    const fake = new FakeContext();
    fake.resumeOutcome = 'reject';
    const target = new EventTarget();
    const onUnlock = vi.fn();
    unlockAudioContext(asContext(fake), { onUnlock, target });

    target.dispatchEvent(new Event('keydown'));
    await flush();
    fake.resumeOutcome = 'ok';
    target.dispatchEvent(new Event('keydown'));
    await flush();

    expect(fake.resumeCalls).toBe(2);
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it('retries from the interrupted state', () => {
    const fake = new FakeContext('interrupted');
    const target = new EventTarget();
    unlockAudioContext(asContext(fake), { target });

    target.dispatchEvent(new Event('pointerup'));

    expect(fake.resumeCalls).toBe(1);
  });

  it('attaches nothing when the context is already running', () => {
    const fake = new FakeContext('running');
    const target = new EventTarget();
    const add = vi.spyOn(target, 'addEventListener');
    const onUnlock = vi.fn();

    unlockAudioContext(asContext(fake), { onUnlock, target });
    target.dispatchEvent(new Event('keydown'));

    expect(add).not.toHaveBeenCalled();
    expect(fake.resumeCalls).toBe(0);
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it('attaches nothing when the context is closed', () => {
    const fake = new FakeContext('closed');
    const target = new EventTarget();
    const add = vi.spyOn(target, 'addEventListener');

    unlockAudioContext(asContext(fake), { target });

    expect(add).not.toHaveBeenCalled();
  });

  it('detaches when the context starts running by other means', () => {
    const fake = new FakeContext();
    const target = new EventTarget();
    const onUnlock = vi.fn();
    unlockAudioContext(asContext(fake), { onUnlock, target });

    fake.setState('running');
    target.dispatchEvent(new Event('keydown'));

    expect(fake.resumeCalls).toBe(0);
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it('detaches without onUnlock when the context is closed', () => {
    const fake = new FakeContext();
    const target = new EventTarget();
    const onUnlock = vi.fn();
    unlockAudioContext(asContext(fake), { onUnlock, target });

    fake.setState('closed');
    target.dispatchEvent(new Event('keydown'));

    expect(fake.resumeCalls).toBe(0);
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it('honours custom events and ignores the defaults', () => {
    const fake = new FakeContext();
    const target = new EventTarget();
    unlockAudioContext(asContext(fake), { events: ['click'], target });

    target.dispatchEvent(new Event('keydown'));
    expect(fake.resumeCalls).toBe(0);

    target.dispatchEvent(new Event('click'));
    expect(fake.resumeCalls).toBe(1);
  });

  it('the returned function detaches early and is idempotent', () => {
    const fake = new FakeContext();
    const target = new EventTarget();
    const onUnlock = vi.fn();
    const stop = unlockAudioContext(asContext(fake), { onUnlock, target });

    stop();
    stop();
    target.dispatchEvent(new Event('keydown'));

    expect(fake.resumeCalls).toBe(0);
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it('calls onUnlock once when statechange and the resume promise both report running', async () => {
    const fake = new FakeContext();
    fake.resumeOutcome = 'stay';
    const target = new EventTarget();
    const onUnlock = vi.fn();
    unlockAudioContext(asContext(fake), { onUnlock, target });

    target.dispatchEvent(new Event('keydown'));
    fake.setState('running');
    await flush();

    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it('ignores statechange after the returned function was called', () => {
    const fake = new FakeContext();
    const target = new EventTarget();
    const onUnlock = vi.fn();
    const stop = unlockAudioContext(asContext(fake), { onUnlock, target });

    stop();
    fake.setState('running');

    expect(onUnlock).not.toHaveBeenCalled();
  });

  it('listens on globalThis when no target is given', () => {
    const fake = new FakeContext();
    const add = vi.spyOn(globalThis, 'addEventListener').mockImplementation(() => undefined);
    const remove = vi.spyOn(globalThis, 'removeEventListener').mockImplementation(() => undefined);
    try {
      const stop = unlockAudioContext(asContext(fake));
      expect(add.mock.calls.map(call => call[0])).toEqual([...DEFAULT_UNLOCK_EVENTS]);
      stop();
      expect(remove.mock.calls.map(call => call[0])).toEqual([...DEFAULT_UNLOCK_EVENTS]);
    }
    finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it('does not call onUnlock when stopped while a resume is in flight', async () => {
    const fake = new FakeContext();
    const target = new EventTarget();
    const onUnlock = vi.fn();
    const stop = unlockAudioContext(asContext(fake), { onUnlock, target });

    target.dispatchEvent(new Event('keydown'));
    stop();
    await flush();

    expect(onUnlock).not.toHaveBeenCalled();
  });
});
