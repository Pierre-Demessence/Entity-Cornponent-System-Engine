/** Where a press started and whether it has moved far enough to be an orbit rather than a click. */
interface Press { id: number; dragging: boolean; x: number; y: number }

/** Tells a click from a drag for one pointer at a time; movement under `slop` pixels still counts as a click. */
export interface PressTracker {
  /** The pointer went up (or was cancelled): true when it was a click that should fire. */
  end: (id: number, cancelled: boolean) => boolean;
  /** The pointer moved: the movement since the last report once it is a drag, else null. */
  move: (id: number, x: number, y: number) => { dx: number; dy: number } | null;
  /** A pointer went down; one that arrives while another is held is ignored. */
  start: (id: number, x: number, y: number) => void;
}

export function createPressTracker(slop: number): PressTracker {
  let press: Press | null = null;
  return {
    end(id, cancelled) {
      if (!press || press.id !== id)
        return false;
      const click = !press.dragging && !cancelled;
      press = null;
      return click;
    },
    move(id, x, y) {
      if (!press || press.id !== id)
        return null;
      const dx = x - press.x;
      const dy = y - press.y;
      if (!press.dragging && Math.hypot(dx, dy) < slop)
        return null;
      press.dragging = true;
      press.x = x;
      press.y = y;
      return { dx, dy };
    },
    start(id, x, y) {
      if (!press)
        press = { id, dragging: false, x, y };
    },
  };
}
