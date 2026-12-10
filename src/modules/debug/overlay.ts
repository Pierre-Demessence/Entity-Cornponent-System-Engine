import type { EntityId } from '#entity-id';
import type { SchedulerProfiler } from '#scheduler';
import type { EcsWorld } from '#world';
import type { Gizmos } from './gizmos';
import type { DebugPanelSnapshot } from './panel-view';

import { FrameStats } from '../stats';
import { listEntities } from './inspector';
import { DebugPanelView } from './panel-view';
import { SystemProfiler } from './system-profiler';

/** The part of a `Scheduler` the overlay reads and hooks. */
export interface DebugOverlayScheduler {
  /** System names in run order; the panel lists these. */
  readonly order: readonly string[];
  setProfiler: (profiler: SchedulerProfiler | null) => unknown;
}

/** Options for {@link createDebugOverlay}. */
export interface DebugOverlayOptions {
  /** Whether to build the overlay at all. Default `import.meta.env.DEV`; when off, nothing is built and the handle does nothing. */
  enabled?: boolean;
  /** The gizmos the panel switches by group. The overlay starts hidden and switches them off at once; showing it enables them, hiding it disables and clears them. */
  gizmos?: Gizmos;
  /** Where the panel is added. Default `document.body`. */
  parent?: HTMLElement;
  /** The scheduler whose systems are timed while the overlay is shown. The overlay takes its one profiler slot, and leaves it empty when hidden. */
  scheduler?: DebugOverlayScheduler;
  /** `KeyboardEvent.code` that toggles the overlay, or `null` for none. Default `'F3'`. */
  toggleKey?: string | null;
  /** Called at each refresh, so a game that swaps its world is followed. */
  getWorld: () => EcsWorld;
}

/** The overlay's controls. */
export interface DebugOverlay {
  /** Whether the panel is shown. */
  readonly visible: boolean;
  /** Removes the panel, its styles and its listeners, and detaches the profiler. */
  dispose: () => void;
  /** Hides the panel, disables and clears the gizmos, detaches the profiler and stops the overlay's timers. */
  hide: () => void;
  /** Chooses the entity the panel inspects, for a game's own picking. `undefined` clears it. */
  select: (id: EntityId | undefined) => void;
  /** Shows the panel, enables the gizmos and attaches the profiler. */
  show: () => void;
  toggle: () => void;
}

const REFRESH_MS = 250;
/** A longer gap between frames is a hidden tab or a breakpoint, not a slow frame. */
const MAX_FRAME_MS = 1000;
// A keyup is left alone: stopping it would leave a game key held when the player clicks the panel mid-press.
const STOP_KEYS = ['keydown', 'keypress'] as const;

const INERT: DebugOverlay = {
  visible: false,
  dispose: () => {},
  hide: () => {},
  select: () => {},
  show: () => {},
  toggle: () => {},
};

/**
 * Builds the debug panel: frame time, the cost of each system, the gizmo
 * groups and a read-only entity inspector. It starts hidden; the toggle key
 * (F3) or {@link DebugOverlay.toggle} shows it. Nothing is built when
 * `enabled` is off, which is the default in a production build.
 */
export function createDebugOverlay(options: DebugOverlayOptions): DebugOverlay {
  if (!(options.enabled ?? import.meta.env.DEV))
    return INERT;

  const { gizmos, scheduler } = options;
  const toggleKey = options.toggleKey === undefined ? 'F3' : options.toggleKey;
  const frame = new FrameStats();
  const logic = new FrameStats();
  const profiler = new SystemProfiler();
  let filter = '';
  let search = '';
  let selected: EntityId | undefined;
  let visible = false;
  let disposed = false;
  let frameHandle = 0;
  let refreshHandle: ReturnType<typeof setInterval> | undefined;
  let lastFrameAt: number | undefined;

  const onFrame = (now: number): void => {
    if (lastFrameAt !== undefined && now - lastFrameAt < MAX_FRAME_MS) {
      frame.sample(now - lastFrameAt);
      if (scheduler)
        logic.sample(profiler.tickMs);
    }
    lastFrameAt = now;
    frameHandle = requestAnimationFrame(onFrame);
  };

  const view = new DebugPanelView(options.parent ?? document.body, {
    onClose: () => hide(),
    onSection: () => refresh(),
    onFilter: (name) => {
      filter = name;
      refresh();
    },
    onGroup: (name, enabled) => {
      gizmos?.setGroupEnabled(name, enabled);
      refresh();
    },
    onSearch: (text) => {
      search = text;
      refresh();
    },
    onSelect: (id) => {
      selected = id;
      refresh();
    },
  });
  view.root.hidden = true;
  if (gizmos)
    gizmos.enabled = false;

  function refresh(): void {
    const world = options.getWorld();
    frame.setCounter('entities', world.entityCount());
    const timed = new Map(profiler.systems().map(system => [system.name, system]));
    // Only systems still in the scheduler count, so the total matches the rows.
    const systems = (scheduler?.order ?? []).flatMap((name) => {
      const timing = timed.get(name);
      return timing ? [timing] : [];
    });
    const snapshot: DebugPanelSnapshot = {
      entities: view.isOpen('entities') ? listEntities(world, { filter, search, selected }) : undefined,
      filterOptions: { components: world.componentNames(), tags: world.tagNames() },
      frame,
      groups: (gizmos?.groups() ?? []).map(name => ({ name, enabled: gizmos!.isGroupEnabled(name) })),
      logic: scheduler ? logic : undefined,
      systems,
      tickMs: systems.reduce((sum, system) => sum + system.lastMs, 0),
    };
    view.update(snapshot);
  }

  // Keys typed in the panel are for the panel: the game's own key listeners never see them being pressed.
  const stopKey = (event: Event): void => event.stopPropagation();
  for (const type of STOP_KEYS) view.root.addEventListener(type, stopKey);

  const show = (): void => {
    if (visible || disposed)
      return;
    visible = true;
    view.root.hidden = false;
    if (gizmos)
      gizmos.enabled = true;
    scheduler?.setProfiler(profiler);
    lastFrameAt = undefined;
    frameHandle = requestAnimationFrame(onFrame);
    refreshHandle = setInterval(refresh, REFRESH_MS);
    refresh();
  };

  function hide(): void {
    if (!visible)
      return;
    visible = false;
    view.root.hidden = true;
    if (gizmos) {
      gizmos.enabled = false;
      gizmos.clear();
    }
    scheduler?.setProfiler(null);
    cancelAnimationFrame(frameHandle);
    clearInterval(refreshHandle);
    refreshHandle = undefined;
  }

  const toggle = (): void => (visible ? hide() : show());

  // Capture phase: F3 still toggles while a panel field has focus.
  const onKey = (event: KeyboardEvent): void => {
    if (event.code !== toggleKey)
      return;
    event.preventDefault();
    if (!event.repeat)
      toggle();
  };
  if (toggleKey !== null)
    window.addEventListener('keydown', onKey, true);

  return {
    hide,
    show,
    toggle,
    dispose: () => {
      if (disposed)
        return;
      hide();
      disposed = true;
      window.removeEventListener('keydown', onKey, true);
      for (const type of STOP_KEYS) view.root.removeEventListener(type, stopKey);
      view.dispose();
    },
    select: (id) => {
      selected = id;
      if (visible)
        refresh();
    },
    get visible() {
      return visible;
    },
  };
}
