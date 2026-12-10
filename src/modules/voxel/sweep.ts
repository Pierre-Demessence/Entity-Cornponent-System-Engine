import type { Aabb3 } from '../collision-3d';
import type { Vec3 } from '../math';

/** Result of {@link sweepVoxelBox}. */
export interface VoxelSweepResult {
  /** Whether a solid cell stops the box before the end of its motion. */
  readonly hit: boolean;
  /**
   * The motion the box can make: the requested motion up to the contact. Equal to
   * the requested motion when there is no hit, zero for a non-finite request.
   */
  readonly motion: Vec3;
  /**
   * The unit normal of the struck face, pointing back toward the box. Zero when
   * there is no hit.
   */
  readonly normal: Vec3;
  /**
   * The fraction of the requested motion made before contact, from `0` to `1`
   * (`1` when there is no hit). `0` for a non-finite request.
   */
  readonly t: number;
}

/** Result of {@link moveVoxelBox}. */
export interface VoxelMoveResult {
  /** The displacement to add to the box's centre; each blocked axis is cut short. */
  readonly motion: Vec3;
  /**
   * Per axis, which way the box was blocked: `-1` when motion toward `-` on that
   * axis was stopped by a solid cell (`y: -1` is a box standing on a floor), `1`
   * for `+`, `0` when that axis was free or had no motion.
   */
  readonly resting: Vec3;
}

/**
 * Overlap, in cells, below which a box and a cell count as touching. It keeps a
 * box that rests on a face from falling through when rounding leaves it a
 * hair inside, and keeps a box that slides along a face from catching on it.
 */
const TOLERANCE = 1e-6;

/**
 * The most cell boundaries one sweep looks at, counted over all three axes. It
 * bounds the work of a huge motion (and of a position so large that adding one no
 * longer changes it); a box that moves further than this in one call is checked
 * only up to the cap and the rest of its motion is free.
 */
const MAX_CROSSINGS = 4096;

type Triple = [number, number, number];

interface Contact {
  /** The axis (0 x, 1 y, 2 z) whose leading face reached a solid cell. */
  readonly axis: 0 | 1 | 2;
  /** Fraction of the motion at contact, `0` to `1`. */
  readonly t: number;
  /** The exact distance the box travels on `axis` to rest on the face, signed like the motion. */
  readonly travel: number;
}

const AXES = [0, 1, 2] as const;

/**
 * The cell `[x, x + 1) × [y, y + 1) × [z, z + 1)` as a box, for passing a cell
 * to a box test such as `rayVsAabb3` or `aabb3VsAabb3`. A fractional coordinate
 * addresses the cell that contains it.
 */
export function voxelCellBox(x: number, y: number, z: number): Aabb3 {
  return {
    center: { x: Math.floor(x) + 0.5, y: Math.floor(y) + 0.5, z: Math.floor(z) + 0.5 },
    half: { x: 0.5, y: 0.5, z: 0.5 },
  };
}

function isFiniteBox(box: Aabb3, motion: Vec3): boolean {
  return Number.isFinite(box.center.x) && Number.isFinite(box.center.y) && Number.isFinite(box.center.z)
    && Number.isFinite(box.half.x) && Number.isFinite(box.half.y) && Number.isFinite(box.half.z)
    && Number.isFinite(motion.x) && Number.isFinite(motion.y) && Number.isFinite(motion.z);
}

/** Two boundaries reached within this fraction of the motion of each other count as reached at the same moment. */
const TIE = 1e-9;

/** How {@link crossRange} treats the cells beyond a box's leading face on a cross axis. */
const CrossMode = { Entering: 1, Leading: 2, Overlapping: 0 } as const;
type CrossMode = (typeof CrossMode)[keyof typeof CrossMode];

/**
 * The cells a box covers on an axis at fraction `t` of its motion, as an
 * inclusive range. `Overlapping` drops overlaps within the tolerance, so a face the
 * box merely touches is not part of its space. `Leading` is for an axis that moves
 * but whose face is not at a boundary now: it takes the cell its leading face is in,
 * to the exact edge, so a face that has just passed a boundary by less than the
 * tolerance is already inside the next cell. `Entering` is for an axis whose face
 * reaches a boundary at this very moment: it also takes the cell about to be
 * entered, so a box arriving diagonally at the corner of a cell is stopped by it
 * rather than slipping between the two faces that meet there.
 */
function crossRange(center: number, half: number, motion: number, t: number, mode: CrossMode): [number, number] {
  const at = center + t * motion;
  if (mode !== CrossMode.Overlapping && motion > 0)
    return [Math.floor(at - half + TOLERANCE), Math.floor(at + half + (mode === CrossMode.Entering ? TOLERANCE : 0))];
  if (mode !== CrossMode.Overlapping && motion < 0)
    return [Math.ceil(at - half - (mode === CrossMode.Entering ? TOLERANCE : 0)) - 1, Math.ceil(at + half - TOLERANCE) - 1];
  return [Math.floor(at - half + TOLERANCE), Math.ceil(at + half - TOLERANCE) - 1];
}

/**
 * Finds the first solid cell the box runs into. A leading face crosses the cell
 * boundaries of its axis one after another (the walk of `traverseVoxels`, run
 * on the box's leading corner); at each crossing the cells of the new layer that
 * the box overlaps on the other two axes are the only ones tested. Faces that
 * reach a boundary at the same moment are tested together: first each against the
 * cells it truly overlaps (a box standing on a floor is stopped by the floor, not
 * by what lies diagonally beyond it), then each against the cell the other faces
 * are about to enter (the corner of a cell met head-on). Gives up, as free,
 * after {@link MAX_CROSSINGS} boundaries.
 */
function findContact(
  isSolid: (x: number, y: number, z: number) => boolean,
  center: Triple,
  half: Triple,
  motion: Triple,
): Contact | undefined {
  const lead: Triple = [0, 0, 0];
  const boundary: Triple = [0, 0, 0];
  const when: Triple = [Infinity, Infinity, Infinity];
  for (const a of AXES) {
    const m = motion[a];
    if (m === 0)
      continue;
    // The first boundary the leading face can still run into: one it already
    // passes by no more than the tolerance counts as touched, a deeper one as
    // part of the box's own space.
    lead[a] = m > 0 ? center[a] + half[a] : center[a] - half[a];
    boundary[a] = m > 0 ? Math.ceil(lead[a] - TOLERANCE) : Math.floor(lead[a] + TOLERANCE);
    when[a] = Math.max(0, (boundary[a] - lead[a]) / m);
  }

  const cells: Triple = [0, 0, 0];
  const tied: [boolean, boolean, boolean] = [false, false, false];
  const crossMode = (o: 0 | 1 | 2, entering: boolean): CrossMode =>
    !tied[o] ? CrossMode.Leading : entering ? CrossMode.Entering : CrossMode.Overlapping;
  // Tests the layer of cells that axis `a`'s leading face enters at fraction `t`.
  const layerHit = (a: 0 | 1 | 2, t: number, entering: boolean): Contact | undefined => {
    const o1 = a === 0 ? 1 : 0;
    const o2 = a === 2 ? 1 : 2;
    const [lo1, hi1] = crossRange(center[o1], half[o1], motion[o1], t, crossMode(o1, entering));
    const [lo2, hi2] = crossRange(center[o2], half[o2], motion[o2], t, crossMode(o2, entering));
    cells[a] = motion[a] > 0 ? boundary[a] : boundary[a] - 1;
    // Counted, not stepped by `i++`, so a coordinate too large to change by one still ends.
    for (let i = 0; i <= hi1 - lo1; i++) {
      cells[o1] = lo1 + i;
      for (let j = 0; j <= hi2 - lo2; j++) {
        cells[o2] = lo2 + j;
        if (isSolid(cells[0], cells[1], cells[2])) {
          const gap = boundary[a] - lead[a];
          return { axis: a, t, travel: motion[a] > 0 ? Math.max(0, gap) : Math.min(0, gap) };
        }
      }
    }
    return undefined;
  };

  for (let crossings = 0; crossings < MAX_CROSSINGS;) {
    const first: 0 | 1 | 2 = when[0] <= when[1] && when[0] <= when[2] ? 0 : when[1] <= when[2] ? 1 : 2;
    const t = when[first];
    if (!(t <= 1))
      return undefined;
    let count = 0;
    for (const a of AXES) {
      tied[a] = when[a] <= t + TIE;
      if (tied[a])
        count++;
    }
    for (const a of AXES) {
      const hit = tied[a] ? layerHit(a, t, false) : undefined;
      if (hit)
        return hit;
    }
    if (count > 1) {
      for (const a of AXES) {
        const hit = tied[a] ? layerHit(a, t, true) : undefined;
        if (hit)
          return hit;
      }
    }
    for (const a of AXES) {
      if (!tied[a])
        continue;
      boundary[a] += motion[a] > 0 ? 1 : -1;
      when[a] = (boundary[a] - lead[a]) / motion[a];
    }
    crossings += count;
  }
  return undefined;
}

function unitNormal(axis: 0 | 1 | 2, motion: number): Vec3 {
  const value = motion > 0 ? -1 : 1;
  return { x: axis === 0 ? value : 0, y: axis === 1 ? value : 0, z: axis === 2 ? value : 0 };
}

/**
 * Moves a box along `motion` until its first contact with a solid cell, without
 * touching `box`.
 *
 * `isSolid(x, y, z)` answers for one integer cell. The box is a centre and half
 * extents, as in `collision-3d`. Only the cells ahead of the box's leading faces
 * are asked about, so the cost follows the cells the box crosses, not the size
 * of the world.
 *
 * Overlaps of up to 1e-6 count as touching. A box resting on a face is therefore
 * stopped from moving into it (`t = 0`, so it never falls through), and a box
 * touching a face slides along it, since motion parallel to the face never meets
 * it. The box stops exactly on the face. Cells the box already overlaps by more
 * than that are ignored, so a box that starts inside a solid region can move out;
 * it can not slide sideways through the cells around it (resolve such an overlap
 * yourself, by pushing the box out, before moving it).
 *
 * Half extents should be at least 0.001: a box thinner than a few times the
 * tolerance is not reliably told apart from a face it touches. A motion is
 * checked against the first 4,096 cell boundaries it crosses (all axes together);
 * the rest of a longer motion is treated as free, so split very long moves.
 *
 * Nothing moves when the box or the motion holds a non-finite number: the result
 * has `hit: false`, `t: 0` and a zero motion. When several faces are reached at
 * the same moment, a face that meets a cell it overlaps wins over a cell only
 * diagonally ahead, and among equals the one on the earlier axis (x, then y,
 * then z) is reported.
 * A box that reaches the edge or corner of a cell head-on is stopped by it; one
 * that only grazes it while moving past, touching for an instant, is not.
 */
export function sweepVoxelBox(
  isSolid: (x: number, y: number, z: number) => boolean,
  box: Aabb3,
  motion: Vec3,
): VoxelSweepResult {
  if (!isFiniteBox(box, motion))
    return { hit: false, motion: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, t: 0 };
  const move: Triple = [motion.x, motion.y, motion.z];
  const contact = findContact(
    isSolid,
    [box.center.x, box.center.y, box.center.z],
    [box.half.x, box.half.y, box.half.z],
    move,
  );
  if (contact === undefined)
    return { hit: false, motion: { x: motion.x, y: motion.y, z: motion.z }, normal: { x: 0, y: 0, z: 0 }, t: 1 };
  const { axis, t, travel } = contact;
  const part = (i: 0 | 1 | 2): number => (i === axis ? travel : move[i] * t) + 0;
  return {
    hit: true,
    motion: { x: part(0), y: part(1), z: part(2) },
    normal: unitNormal(axis, move[axis]),
    t,
  };
}

/**
 * Moves a box through a block world the way a character moves: along `motion`,
 * stopping at solid cells and sliding along them.
 *
 * Each time the box meets a solid cell, the motion on that axis is dropped and
 * the rest of the motion carries on from the contact point, so axes are resolved
 * in the order they touch. `resting` tells which axes were blocked and from which
 * side: `resting.y === -1` means the box was moving down and a floor stopped it.
 * Contact rules, the tolerance and the cost are those of {@link sweepVoxelBox},
 * and `box` is not changed: add `motion` to its centre.
 *
 * Nothing moves when the box or the motion holds a non-finite number.
 */
export function moveVoxelBox(
  isSolid: (x: number, y: number, z: number) => boolean,
  box: Aabb3,
  motion: Vec3,
): VoxelMoveResult {
  const total: Triple = [0, 0, 0];
  const resting: Triple = [0, 0, 0];
  if (isFiniteBox(box, motion)) {
    const half: Triple = [box.half.x, box.half.y, box.half.z];
    const remaining: Triple = [motion.x, motion.y, motion.z];
    // Three blocked axes at most: each hit removes one axis from the motion.
    for (let pass = 0; pass < 3 && (remaining[0] !== 0 || remaining[1] !== 0 || remaining[2] !== 0); pass++) {
      const center: Triple = [box.center.x + total[0], box.center.y + total[1], box.center.z + total[2]];
      const contact = findContact(isSolid, center, half, remaining);
      if (contact === undefined) {
        for (const a of AXES)
          total[a] += remaining[a];
        break;
      }
      const { axis, t, travel } = contact;
      for (const a of AXES) {
        if (a === axis) {
          total[a] += travel;
          resting[a] = remaining[a] > 0 ? 1 : -1;
          remaining[a] = 0;
        }
        else {
          total[a] += remaining[a] * t;
          remaining[a] -= remaining[a] * t;
        }
      }
    }
  }
  return {
    motion: { x: total[0] + 0, y: total[1] + 0, z: total[2] + 0 },
    resting: { x: resting[0], y: resting[1], z: resting[2] },
  };
}
