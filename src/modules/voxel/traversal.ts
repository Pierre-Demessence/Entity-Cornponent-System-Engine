import type { Vec3 } from '../math';

/**
 * Called by {@link traverseVoxels} for each cell the ray enters: the cell's
 * integer coordinates, the face it was entered through (a unit normal toward the
 * ray, zero for the first cell) and the distance along the ray at which that
 * face is crossed. Return `true` to stop the walk.
 */
export type VoxelVisitor = (x: number, y: number, z: number, normal: Vec3, t: number) => boolean | undefined;

/** Where {@link raycastVoxels} struck a solid cell. */
export interface VoxelRayHit {
  /** The solid cell that was struck. */
  readonly cell: Vec3;
  /** World distance from the ray's origin to the struck face, along the normalised direction. */
  readonly distance: number;
  /**
   * The unit vector of the struck face, pointing back toward the origin
   * (`(-1, 0, 0)` for a ray that entered through the cell's `-x` side). Zero when
   * the ray started inside the cell.
   */
  readonly normal: Vec3;
  /** The world point where the ray meets the cell: `origin + distance * normalisedDir`. */
  readonly point: Vec3;
  /**
   * The cell the ray crossed just before `cell`: the free cell next to the struck
   * face, where a block placed against it goes. The same object as `cell` when
   * the ray started inside it.
   */
  readonly previous: Vec3;
}

const ZERO: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: 0 });
const NORMALS = {
  nx: Object.freeze({ x: -1, y: 0, z: 0 }),
  ny: Object.freeze({ x: 0, y: -1, z: 0 }),
  nz: Object.freeze({ x: 0, y: 0, z: -1 }),
  px: Object.freeze({ x: 1, y: 0, z: 0 }),
  py: Object.freeze({ x: 0, y: 1, z: 0 }),
  pz: Object.freeze({ x: 0, y: 0, z: 1 }),
} as const;

/**
 * Walks the cells a ray crosses, nearest first, and calls `visit` on each until
 * it returns `true` or the ray has travelled `maxDistance`.
 *
 * The cell containing `origin` is visited first, with a zero `normal` and
 * `t = 0`. Every later cell comes with the face the ray entered it through:
 * `normal` is the unit vector pointing back toward the ray (`(-1, 0, 0)` after
 * stepping toward `+x`) and `t` is the world distance at which the ray crosses
 * that face. `dir` need not be unit length: distances are measured along its
 * normalised direction, in the same units as `origin`. A cell is visited when
 * the ray enters it, so a face reached at exactly `maxDistance` counts.
 *
 * `visit` receives shared frozen normals: copy one to keep it. A zero or
 * non-finite `dir`, a non-finite `origin` or a negative `maxDistance` visits
 * nothing. Cost follows the number of cells crossed.
 *
 * @throws RangeError when `maxDistance` is `NaN` or infinite.
 */
export function traverseVoxels(origin: Vec3, dir: Vec3, maxDistance: number, visit: VoxelVisitor): void {
  if (!Number.isFinite(maxDistance))
    throw new RangeError(`traverseVoxels: maxDistance must be a finite number, got ${maxDistance}`);
  const length = Math.hypot(dir.x, dir.y, dir.z);
  if (!(length > 0) || !Number.isFinite(length)
    || !Number.isFinite(origin.x) || !Number.isFinite(origin.y) || !Number.isFinite(origin.z)
    || maxDistance < 0) {
    return;
  }
  const dx = dir.x / length;
  const dy = dir.y / length;
  const dz = dir.z / length;
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);
  if (visit(x, y, z, ZERO, 0))
    return;

  const stepX = dx > 0 ? 1 : -1;
  const stepY = dy > 0 ? 1 : -1;
  const stepZ = dz > 0 ? 1 : -1;
  // The distance at which the ray reaches the next cell boundary on each axis
  // (the `+ 0` turns a -0 into 0), and the distance between two boundaries of one axis.
  let tx = dx === 0 ? Infinity : ((dx > 0 ? x + 1 : x) - origin.x) / dx + 0;
  let ty = dy === 0 ? Infinity : ((dy > 0 ? y + 1 : y) - origin.y) / dy + 0;
  let tz = dz === 0 ? Infinity : ((dz > 0 ? z + 1 : z) - origin.z) / dz + 0;
  const deltaX = dx === 0 ? Infinity : 1 / Math.abs(dx);
  const deltaY = dy === 0 ? Infinity : 1 / Math.abs(dy);
  const deltaZ = dz === 0 ? Infinity : 1 / Math.abs(dz);

  for (;;) {
    let t: number;
    let normal: Vec3;
    if (tx <= ty && tx <= tz) {
      t = tx;
      if (t > maxDistance)
        return;
      x += stepX;
      tx += deltaX;
      normal = stepX > 0 ? NORMALS.nx : NORMALS.px;
    }
    else if (ty <= tz) {
      t = ty;
      if (t > maxDistance)
        return;
      y += stepY;
      ty += deltaY;
      normal = stepY > 0 ? NORMALS.ny : NORMALS.py;
    }
    else {
      t = tz;
      if (t > maxDistance)
        return;
      z += stepZ;
      tz += deltaZ;
      normal = stepZ > 0 ? NORMALS.nz : NORMALS.pz;
    }
    if (visit(x, y, z, normal, t))
      return;
  }
}

/**
 * Casts a ray through a block world and returns the first solid cell it
 * enters, or `null` when none lies within `maxDistance`.
 *
 * `isSolid(x, y, z)` answers for one integer cell, so map limits and block
 * rules stay in the game. `dir` need not be unit length; `distance` is in the
 * units of `origin`, measured along its normalised direction. A ray that starts
 * inside a solid cell hits it at distance `0` with a zero `normal`, and `previous`
 * is then the same object as `cell`.
 *
 * Returns `null` for a miss, a negative `maxDistance`, a zero or non-finite `dir` or a
 * non-finite `origin`.
 * A ray that only grazes a cell along an edge or corner may or may not count it.
 *
 * @throws RangeError when `maxDistance` is not a finite number.
 */
export function raycastVoxels(
  isSolid: (x: number, y: number, z: number) => boolean,
  origin: Vec3,
  dir: Vec3,
  maxDistance: number,
): VoxelRayHit | null {
  const length = Math.hypot(dir.x, dir.y, dir.z);
  let hit: VoxelRayHit | null = null;
  let first = true;
  let px = 0;
  let py = 0;
  let pz = 0;
  traverseVoxels(origin, dir, maxDistance, (x, y, z, normal, t) => {
    const start = first;
    first = false;
    if (!isSolid(x, y, z)) {
      px = x;
      py = y;
      pz = z;
      return false;
    }
    const cell = { x, y, z };
    hit = {
      cell,
      distance: t,
      normal: { x: normal.x, y: normal.y, z: normal.z },
      previous: start ? cell : { x: px, y: py, z: pz },
      point: {
        x: origin.x + dir.x / length * t,
        y: origin.y + dir.y / length * t,
        z: origin.z + dir.z / length * t,
      },
    };
    return true;
  });
  return hit;
}
