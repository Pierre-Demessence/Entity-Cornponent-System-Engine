/**
 * Input events that browsers count as a user activation, so `resume()` called
 * from one of them is allowed to start the context. `pointerdown` only counts
 * for a mouse and `pointerup`/`touchend` for touch and pen, hence both.
 */
export const DEFAULT_UNLOCK_EVENTS: readonly string[] = ['keydown', 'pointerdown', 'pointerup', 'touchend'];

/** {@link unlockAudioContext} options. */
export interface UnlockAudioContextOptions {
  /** Input event types that attempt the resume. Defaults to {@link DEFAULT_UNLOCK_EVENTS}. */
  events?: readonly string[];
  /** Where the input listeners live. Defaults to `globalThis` (the `window` in a browser). */
  target?: EventTarget;
  /** Called once, when the context reaches `running` (never when it is already running at the call). */
  onUnlock?: () => void;
}

/**
 * Resume a suspended `AudioContext` on the first user input. Browsers create a
 * context `suspended` (iOS Safari may also report `interrupted`) and refuse to
 * start it outside a user gesture, so sound stays silent until one happens.
 *
 * The attempt runs synchronously inside the input handler, as browsers require.
 * Listeners stay attached until the context is `running`, so an input the
 * browser does not accept as a gesture (a lone `pointerdown` from touch, say)
 * is retried by the next one. Nothing is attached when the context is already
 * running or closed. Returns a function that detaches the listeners early;
 * calling it again is harmless.
 */
export function unlockAudioContext(
  context: AudioContext,
  options: UnlockAudioContextOptions = {},
): () => void {
  if (context.state === 'running' || context.state === 'closed')
    return () => undefined;

  const target = options.target ?? globalThis;
  const events = options.events ?? DEFAULT_UNLOCK_EVENTS;
  let active = true;

  const detach = (): void => {
    if (!active)
      return;
    active = false;
    for (const type of events)
      target.removeEventListener(type, attempt);
    context.removeEventListener('statechange', onStateChange);
  };

  const finish = (): void => {
    if (!active)
      return;
    detach();
    options.onUnlock?.();
  };

  function onStateChange(): void {
    if (context.state === 'running')
      finish();
    else if (context.state === 'closed')
      detach();
  }

  function attempt(): void {
    // A rejected resume (autoplay policy, closed context) is retried on the next input.
    context.resume().then(
      () => {
        if (context.state === 'running')
          finish();
      },
      () => undefined,
    );
  }

  for (const type of events)
    target.addEventListener(type, attempt);
  context.addEventListener('statechange', onStateChange);
  return detach;
}
