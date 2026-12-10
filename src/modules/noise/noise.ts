/**
 * Coherent noise — the smooth, seed-reproducible random field under
 * terrain, water shaping, texture variation and clouds. Every sampler is a
 * pure function of its coordinates and seed, scaled so the result lands in
 * `[-1, 1]` for every practical input (`perlin3D` has a rarely-reached `1.0364`
 * ceiling — see its doc), so any module or app can import it freely. **Depends
 * on nothing.**
 *
 * For *white* noise (uniform, uncorrelated samples) use
 * [`modules/rng`](../rng/README.md) — that is a different primitive.
 */

/**
 * 1D coherent-noise sampler over a seed. Returns a value in `[-1, 1]` for
 * finite input.
 */
export type Noise1D = (x: number, seed: number) => number;

/**
 * 2D coherent-noise sampler over a seed. Returns a value in `[-1, 1]` for
 * finite input.
 */
export type Noise2D = (x: number, y: number, seed: number) => number;

/**
 * 3D coherent-noise sampler over a seed. Returns a value in `[-1, 1]` for
 * finite input, up to `perlin3D`'s two caveats (see its doc).
 */
export type Noise3D = (x: number, y: number, z: number, seed: number) => number;

const HASH_X = 0x27D4EB2D;
const HASH_Y = 0x165667B1;
const HASH_Z = 0x9E3779B1;
const TAU = Math.PI * 2;

// Skew/unskew factors for the 2D triangular lattice (Perlin's simplex).
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

// Skew/unskew factors for the 3D tetrahedral lattice.
const F3 = 1 / 3;
const G3 = 1 / 6;

const DEFAULT_GAIN = 0.5;
const DEFAULT_LACUNARITY = 2;
const DEFAULT_OCTAVES = 4;

/**
 * Cap for `octaves`. A safety bound, not a precision floor: with the default
 * `gain` a 33rd octave would still move the result. 32 is far past anything a
 * game needs, and it keeps a pathological count (or `Infinity`) from spinning
 * the octave loop.
 */
const MAX_OCTAVES = 32;

/** Floor `octaves` into `[0, MAX_OCTAVES]`; non-finite input yields `0`. */
function clampOctaves(octaves: number): number {
  if (!Number.isFinite(octaves))
    return 0;
  return Math.min(Math.max(Math.floor(octaves), 0), MAX_OCTAVES);
}

/** Perlin's quintic fade: zero 1st and 2nd derivatives at both ends. */
function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Normalize `-0` to `0`. Signed zero is a legal IEEE float but leaks into
 * `Object.is`, `Math.sign` and `1 / v`, so a contract promising "exactly zero
 * at lattice points" should mean `+0`.
 */
function zeroSafe(v: number): number {
  return v === 0 ? 0 : v;
}

/**
 * Hash an integer lattice coordinate plus seed into `[0, 1)`. The `Math.imul`
 * mixes keep the result well-distributed over the coordinate ranges a game
 * lattice uses; this is a hash, not a cipher.
 */
function hashLattice(seed: number, x: number, y: number): number {
  let h = (seed ^ Math.imul(x, HASH_X) ^ Math.imul(y, HASH_Y)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2C1B3C6D);
  h = Math.imul(h ^ (h >>> 13), 0x297A2D39);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * 3D sibling of `hashLattice`. With `z = 0` it is bit-identical to the 2D
 * hash, which is what makes `valueNoise3D`'s `z = 0` plane equal to
 * `valueNoise2D` rather than merely similar.
 */
function hashLattice3(seed: number, x: number, y: number, z: number): number {
  let h = (seed ^ Math.imul(x, HASH_X) ^ Math.imul(y, HASH_Y) ^ Math.imul(z, HASH_Z)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2C1B3C6D);
  h = Math.imul(h ^ (h >>> 13), 0x297A2D39);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Unit-length gradient angle for a lattice point, in radians. */
function gradientAngle(seed: number, x: number, y: number): number {
  return hashLattice(seed, x, y) * TAU;
}

function cornerContribution(seed: number, i: number, j: number, dx: number, dy: number): number {
  let t = 0.5 - dx * dx - dy * dy;
  if (t <= 0)
    return 0;
  t *= t;
  const angle = gradientAngle(seed, i, j);
  return t * t * (Math.cos(angle) * dx + Math.sin(angle) * dy);
}

/**
 * Component magnitude of a unit-length edge gradient. The canonical 12 edge
 * directions carry `±1` on two axes and `0` on the third, so normalizing them
 * to unit length divides the two live components by `sqrt(2)`.
 */
const EDGE_GRADIENT = Math.SQRT1_2;

/**
 * Dot product of a hashed unit-length gradient with the offset to its lattice
 * corner. The 2D path can hash an *angle* (`gradientAngle`); 3D needs a
 * direction, so this switches on the hashed gradient index instead — Perlin's
 * improved-noise construction, kept as a switch rather than a table so the
 * sampler allocates nothing.
 */
function gradientDot3(
  seed: number,
  xi: number,
  yi: number,
  zi: number,
  dx: number,
  dy: number,
  dz: number,
): number {
  const g = Math.floor(hashLattice3(seed, xi, yi, zi) * 12);
  switch (g) {
    case 0: return EDGE_GRADIENT * (dx + dy);
    case 1: return EDGE_GRADIENT * (-dx + dy);
    case 2: return EDGE_GRADIENT * (dx - dy);
    case 3: return EDGE_GRADIENT * (-dx - dy);
    case 4: return EDGE_GRADIENT * (dx + dz);
    case 5: return EDGE_GRADIENT * (-dx + dz);
    case 6: return EDGE_GRADIENT * (dx - dz);
    case 7: return EDGE_GRADIENT * (-dx - dz);
    case 8: return EDGE_GRADIENT * (dy + dz);
    case 9: return EDGE_GRADIENT * (-dy + dz);
    case 10: return EDGE_GRADIENT * (dy - dz);
    default: return EDGE_GRADIENT * (-dy - dz);
  }
}

/** `cornerContribution`, 3D: the same kernel over the tetrahedral lattice. */
function cornerContribution3D(
  seed: number,
  i: number,
  j: number,
  k: number,
  dx: number,
  dy: number,
  dz: number,
): number {
  // The canonical 3D kernel radius, counterpart of the 2D kernel's `0.5`.
  let t = 0.6 - dx * dx - dy * dy - dz * dz;
  if (t <= 0)
    return 0;
  t *= t;
  return t * t * gradientDot3(seed, i, j, k, dx, dy, dz);
}

/**
 * Value noise, 1D: lattice values interpolated with the quintic fade.
 * The cheapest family and the most "blocky" — good for cheap variation,
 * less so for terrain silhouettes.
 */
export function valueNoise1D(x: number, seed = 0): number {
  const xi = Math.floor(x);
  const t = fade(x - xi);
  const a = hashLattice(seed, xi, 0);
  const b = hashLattice(seed, xi + 1, 0);
  return zeroSafe(mix(a, b, t) * 2 - 1);
}

/** Value noise, 2D: faded bilinear interpolation of hashed lattice values. */
export function valueNoise2D(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const tx = fade(x - xi);
  const ty = fade(y - yi);
  const top = mix(hashLattice(seed, xi, yi), hashLattice(seed, xi + 1, yi), tx);
  const bottom = mix(hashLattice(seed, xi, yi + 1), hashLattice(seed, xi + 1, yi + 1), tx);
  return zeroSafe(mix(top, bottom, ty) * 2 - 1);
}

/**
 * Value noise, 3D: faded trilinear interpolation of hashed lattice values.
 * `valueNoise3D(x, y, 0, s)` is `valueNoise2D(x, y, s)` bit for bit, so the
 * 3D field extends the 2D one instead of being a third, unrelated field.
 */
export function valueNoise3D(x: number, y: number, z: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const tx = fade(x - xi);
  const ty = fade(y - yi);
  const tz = fade(z - zi);

  const x00 = mix(hashLattice3(seed, xi, yi, zi), hashLattice3(seed, xi + 1, yi, zi), tx);
  const x10 = mix(hashLattice3(seed, xi, yi + 1, zi), hashLattice3(seed, xi + 1, yi + 1, zi), tx);
  const x01 = mix(hashLattice3(seed, xi, yi, zi + 1), hashLattice3(seed, xi + 1, yi, zi + 1), tx);
  const x11 = mix(
    hashLattice3(seed, xi, yi + 1, zi + 1),
    hashLattice3(seed, xi + 1, yi + 1, zi + 1),
    tx,
  );

  const y0 = mix(x00, x10, ty);
  const y1 = mix(x01, x11, ty);
  return zeroSafe(mix(y0, y1, tz) * 2 - 1);
}

/** A hashed lattice value mapped from `[0, 1)` to `[-1, 1)`. */
function latticeValue(seed: number, x: number, y: number): number {
  return hashLattice(seed, x, y) * 2 - 1;
}

/** 3D sibling of `latticeValue`. */
function latticeValue3(seed: number, x: number, y: number, z: number): number {
  return hashLattice3(seed, x, y, z) * 2 - 1;
}

/**
 * Cubic through four equally spaced values, evaluated between the middle two
 * (`b` at `t = 0`, `c` at `t = 1`) — FastNoiseLite's `CubicLerp`, a Hermite
 * cubic whose slopes are `c − a` at `b` and `d − b` at `c`. The slope at a
 * lattice point comes from its two neighbours alone, so adjacent cells share it
 * and the curve is C1 across cell boundaries.
 */
function cubicLerp(a: number, b: number, c: number, d: number, t: number): number {
  const p = (d - c) - (a - b);
  return t * t * t * p + t * t * ((a - b) - p) + t * (c - a) + b;
}

/** One row of four lattice values along `x`, cubic-interpolated at `tx`. */
function cubicRow(seed: number, xi: number, yi: number, tx: number): number {
  return cubicLerp(
    latticeValue(seed, xi - 1, yi),
    latticeValue(seed, xi, yi),
    latticeValue(seed, xi + 1, yi),
    latticeValue(seed, xi + 2, yi),
    tx,
  );
}

/** `cubicRow`, 3D: the row at lattice height `yi` of the slice `zi`. */
function cubicRow3(seed: number, xi: number, yi: number, zi: number, tx: number): number {
  return cubicLerp(
    latticeValue3(seed, xi - 1, yi, zi),
    latticeValue3(seed, xi, yi, zi),
    latticeValue3(seed, xi + 1, yi, zi),
    latticeValue3(seed, xi + 2, yi, zi),
    tx,
  );
}

/** One cubic through four rows of the slice `zi`, interpolated at `ty`. */
function cubicSlice(seed: number, xi: number, yi: number, zi: number, tx: number, ty: number): number {
  return cubicLerp(
    cubicRow3(seed, xi, yi - 1, zi, tx),
    cubicRow3(seed, xi, yi, zi, tx),
    cubicRow3(seed, xi, yi + 1, zi, tx),
    cubicRow3(seed, xi, yi + 2, zi, tx),
    ty,
  );
}

/**
 * Peak magnitude of `cubicLerp` over inputs in `[-1, 1]`. Each axis can
 * overshoot the lattice values by this much, so dividing by it per axis keeps
 * the result in `[-1, 1]`.
 */
const CUBIC_PEAK = 1.5;

/**
 * Value-cubic noise, 1D: hashed lattice values interpolated with a cubic
 * through four neighbours instead of a fade between two. The slope at a lattice
 * point is not zero, so unlike `valueNoise1D` it has no grid-aligned plateaus;
 * the cost is four lookups per sample instead of two.
 */
export function valueCubic1D(x: number, seed = 0): number {
  const xi = Math.floor(x);
  return zeroSafe(cubicRow(seed, xi, 0, x - xi) / CUBIC_PEAK);
}

/** Value-cubic noise, 2D: a cubic through a 4 × 4 lattice neighbourhood (16 lookups). */
export function valueCubic2D(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const tx = x - xi;
  const ty = y - yi;
  const v = cubicLerp(
    cubicRow(seed, xi, yi - 1, tx),
    cubicRow(seed, xi, yi, tx),
    cubicRow(seed, xi, yi + 1, tx),
    cubicRow(seed, xi, yi + 2, tx),
    ty,
  );
  return zeroSafe(v / (CUBIC_PEAK * CUBIC_PEAK));
}

/** Value-cubic noise, 3D: a cubic through a 4 × 4 × 4 lattice neighbourhood (64 lookups). */
export function valueCubic3D(x: number, y: number, z: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const tx = x - xi;
  const ty = y - yi;
  const tz = z - zi;
  const v = cubicLerp(
    cubicSlice(seed, xi, yi, zi - 1, tx, ty),
    cubicSlice(seed, xi, yi, zi, tx, ty),
    cubicSlice(seed, xi, yi, zi + 1, tx, ty),
    cubicSlice(seed, xi, yi, zi + 2, tx, ty),
    tz,
  );
  return zeroSafe(v / (CUBIC_PEAK * CUBIC_PEAK * CUBIC_PEAK));
}

/**
 * Perlin gradient noise, 1D. Exactly `0` at every integer coordinate — the
 * property that makes it well-behaved when a scrolling world samples it.
 */
export function perlin1D(x: number, seed = 0): number {
  const xi = Math.floor(x);
  const t = x - xi;
  const ga = hashLattice(seed, xi, 0) < 0.5 ? -1 : 1;
  const gb = hashLattice(seed, xi + 1, 0) < 0.5 ? -1 : 1;
  // Unit ±1 gradients peak at 0.5 across a cell, so double to fill [-1, 1].
  return zeroSafe(mix(ga * t, gb * (t - 1), fade(t)) * 2);
}

/**
 * Perlin gradient noise, 2D. Exactly `0` at every integer lattice point.
 * Gradients are unit-length, so the theoretical peak is `sqrt(2)/2` — scaled
 * here so that peak fills `[-1, 1]`. In practice a wide sweep reaches roughly
 * `0.9`, since all four gradients rarely align with the sample at once.
 */
export function perlin2D(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const tx = x - xi;
  const ty = y - yi;

  const g00 = gradientAngle(seed, xi, yi);
  const g10 = gradientAngle(seed, xi + 1, yi);
  const g01 = gradientAngle(seed, xi, yi + 1);
  const g11 = gradientAngle(seed, xi + 1, yi + 1);

  const n00 = Math.cos(g00) * tx + Math.sin(g00) * ty;
  const n10 = Math.cos(g10) * (tx - 1) + Math.sin(g10) * ty;
  const n01 = Math.cos(g01) * tx + Math.sin(g01) * (ty - 1);
  const n11 = Math.cos(g11) * (tx - 1) + Math.sin(g11) * (ty - 1);

  const top = mix(n00, n10, fade(tx));
  const bottom = mix(n01, n11, fade(tx));
  return zeroSafe(mix(top, bottom, fade(ty)) * Math.SQRT2);
}

/**
 * Perlin gradient noise, 3D — the canonical construction, and exactly `0` at
 * every integer lattice point.
 *
 * The gradients are the 12 canonical edge directions, normalized to unit
 * length and then scaled by `sqrt(2)`, which reproduces Perlin's
 * `improved noise` reference field magnitude (that implementation uses the same
 * directions at length `sqrt(2)`, unscaled). Its range is therefore
 * **approximately** `[-1, 1]`, like the reference's: a lattice sweep reaches
 * about `0.9` and dense sampling comes within a hair of `1`. Two caveats come
 * with the territory. A cell centre whose eight gradients all align lands one
 * ulp outside (`1.0000000000000002`, about one cell in `70 000`). And the
 * construction's true ceiling is `sqrt(2) * 0.7328 = 1.0364`, since an edge
 * gradient cannot point along a cell diagonal — reachable only for a rare
 * gradient configuration, not for anything a game samples.
 */
export function perlin3D(x: number, y: number, z: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const tx = x - xi;
  const ty = y - yi;
  const tz = z - zi;
  const fx = fade(tx);
  const fy = fade(ty);
  const fz = fade(tz);

  const n000 = gradientDot3(seed, xi, yi, zi, tx, ty, tz);
  const n100 = gradientDot3(seed, xi + 1, yi, zi, tx - 1, ty, tz);
  const n010 = gradientDot3(seed, xi, yi + 1, zi, tx, ty - 1, tz);
  const n110 = gradientDot3(seed, xi + 1, yi + 1, zi, tx - 1, ty - 1, tz);
  const n001 = gradientDot3(seed, xi, yi, zi + 1, tx, ty, tz - 1);
  const n101 = gradientDot3(seed, xi + 1, yi, zi + 1, tx - 1, ty, tz - 1);
  const n011 = gradientDot3(seed, xi, yi + 1, zi + 1, tx, ty - 1, tz - 1);
  const n111 = gradientDot3(seed, xi + 1, yi + 1, zi + 1, tx - 1, ty - 1, tz - 1);

  const x00 = mix(n000, n100, fx);
  const x10 = mix(n010, n110, fx);
  const x01 = mix(n001, n101, fx);
  const x11 = mix(n011, n111, fx);

  const y0 = mix(x00, x10, fy);
  const y1 = mix(x01, x11, fy);
  // `sqrt(2)` re-scales the unit-length edge gradients to Perlin's canonical
  // magnitude — the same factor `perlin2D` uses.
  return zeroSafe(mix(y0, y1, fz) * Math.SQRT2);
}

/**
 * Ken Perlin's simplex noise, 2D — gradient noise on a triangular lattice,
 * so it has less directional bias than `perlin2D` and no axis-aligned
 * artifacts. The usual choice for organic 2D terrain.
 *
 * Uses the canonical `70` scaling; paired with unit-length gradients (as here)
 * that puts the practical peak at about `0.71` rather than `1` — still inside
 * `[-1, 1]`, but scale by amplitude if you need the full swing.
 */
export function simplex2D(x: number, y: number, seed = 0): number {
  // Skew into the triangular lattice to find the cell, then unskew to get
  // the offsets to that triangle's three corners.
  const s = (x + y) * F2;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const t = (i + j) * G2;
  const x0 = x - (i - t);
  const y0 = y - (j - t);

  let i1 = 0;
  let j1 = 1;
  if (x0 > y0) {
    i1 = 1;
    j1 = 0;
  }

  const n
    = cornerContribution(seed, i, j, x0, y0)
      + cornerContribution(seed, i + i1, j + j1, x0 - i1 + G2, y0 - j1 + G2)
      + cornerContribution(seed, i + 1, j + 1, x0 - 1 + 2 * G2, y0 - 1 + 2 * G2);

  // Perlin's empirical scaling for the triangular-lattice construction.
  return zeroSafe(n * 70);
}

/**
 * Ken Perlin's simplex noise, 3D — gradient noise on a tetrahedral lattice,
 * the 3D sibling of `simplex2D` and the usual pick for volumetric terrain,
 * clouds and flow fields.
 *
 * Uses the canonical `32` scaling; paired with unit-length gradients (as here)
 * that puts the practical peak at about `0.69` rather than `1` — still inside
 * `[-1, 1]`, but scale by amplitude if you need the full swing.
 */
export function simplex3D(x: number, y: number, z: number, seed = 0): number {
  // Skew into the tetrahedral lattice to find the cell, then unskew to get
  // the offsets to that tetrahedron's four corners.
  const s = (x + y + z) * F3;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const k = Math.floor(z + s);
  const t = (i + j + k) * G3;
  const x0 = x - (i - t);
  const y0 = y - (j - t);
  const z0 = z - (k - t);

  // Order the corners of the tetrahedron the sample landed in. `i1`/`j1`/`k1`
  // is the second corner and `i2`/`j2`/`k2` the third; the fourth is always
  // `(1, 1, 1)`. The three orderings on each branch share a corner layout.
  let i1 = 0;
  let j1 = 0;
  let k1 = 0;
  let i2 = 0;
  let j2 = 0;
  let k2 = 0;
  if (x0 >= y0) {
    if (y0 >= z0) {
      i1 = 1;
      i2 = 1;
      j2 = 1;
    }
    else if (x0 >= z0) {
      i1 = 1;
      i2 = 1;
      k2 = 1;
    }
    else {
      k1 = 1;
      i2 = 1;
      k2 = 1;
    }
  }
  else {
    if (y0 < z0) {
      k1 = 1;
      j2 = 1;
      k2 = 1;
    }
    else if (x0 < z0) {
      j1 = 1;
      j2 = 1;
      k2 = 1;
    }
    else {
      j1 = 1;
      i2 = 1;
      j2 = 1;
    }
  }

  const n
    = cornerContribution3D(seed, i, j, k, x0, y0, z0)
      + cornerContribution3D(
        seed,
        i + i1,
        j + j1,
        k + k1,
        x0 - i1 + G3,
        y0 - j1 + G3,
        z0 - k1 + G3,
      )
      + cornerContribution3D(
        seed,
        i + i2,
        j + j2,
        k + k2,
        x0 - i2 + 2 * G3,
        y0 - j2 + 2 * G3,
        z0 - k2 + 2 * G3,
      )
      + cornerContribution3D(
        seed,
        i + 1,
        j + 1,
        k + 1,
        x0 - 1 + 3 * G3,
        y0 - 1 + 3 * G3,
        z0 - 1 + 3 * G3,
      );

  // Perlin's empirical scaling for the tetrahedral-lattice construction.
  return zeroSafe(n * 32);
}

/** How `cellular2D` / `cellular3D` measure the distance to a feature point. */
export type CellularDistance = 'euclidean' | 'euclideanSquared' | 'hybrid' | 'manhattan';

/**
 * What `cellular2D` / `cellular3D` return. `distance` is the distance to the
 * nearest feature point (F1) and `distance2` the one to the second nearest (F2);
 * the combined types mix the two (`(F1 + F2) / 2`, `F2 − F1`, `F1 · F2 / 2`,
 * `F1 / F2`), each shifted down by `1`. `cellValue` is a constant hashed value
 * per cell.
 */
export type CellularReturnType
  = | 'cellValue'
    | 'distance'
    | 'distance2'
    | 'distance2Add'
    | 'distance2Div'
    | 'distance2Mul'
    | 'distance2Sub';

/** Options for `cellular2D` and `cellular3D`. */
export interface CellularOptions {
  /**
   * Distance measure. `hybrid` is Manhattan plus squared Euclidean, a sharper
   * falloff than either alone. Default `'euclidean'`.
   */
  distance?: CellularDistance;
  /**
   * How far each feature point strays from its cell's centre, clamped to
   * `[0, 1]`. `0` is a regular grid; `1` is fully random. Default `1`.
   */
  jitter?: number;
  /** What to return. Default `'distance'`. */
  returnType?: CellularReturnType;
}

/**
 * Largest distance from a cell's centre to its feature point at `jitter` 1,
 * FastNoiseLite's values. It is the radius at which a 3 × 3 (3 × 3 × 3) search
 * around the cell holding the sample still finds the two nearest points for the
 * Euclidean distance: any cell outside it is at least as far as the second
 * nearest point inside it. The Manhattan distance reaches farther and widens
 * the search until its bound says it is done (`cellularRingFloor`).
 */
const CELLULAR_RADIUS_2D = 0.43701595;
const CELLULAR_RADIUS_3D = 0.39614353;

/**
 * Per distance function, the divisor that keeps every return type inside
 * `[-1, 1]`. `distance − 1` leaves the range once a distance passes `2`, and so
 * do the combinations of two. The worst-case F2 is bounded by the farthest
 * point of the sample's own cell or of its nearest neighbour, both pushed
 * outward by the radius; a bound at or under `2` needs no divisor.
 */
function cellularScale(bound: number): number {
  return Math.max(1, bound / 2);
}

const CELLULAR_SCALE_2D: Record<CellularDistance, number> = {
  euclidean: cellularScale(1 + CELLULAR_RADIUS_2D),
  euclideanSquared: cellularScale((1 + CELLULAR_RADIUS_2D) ** 2),
  hybrid: cellularScale(2 + CELLULAR_RADIUS_2D ** 2 + CELLULAR_RADIUS_2D * Math.sqrt(10)),
  manhattan: cellularScale(1 + CELLULAR_RADIUS_2D * Math.SQRT2),
};

const CELLULAR_SCALE_3D: Record<CellularDistance, number> = {
  euclidean: cellularScale(1 + CELLULAR_RADIUS_3D),
  euclideanSquared: cellularScale((1 + CELLULAR_RADIUS_3D) ** 2),
  hybrid: cellularScale(2.25 + CELLULAR_RADIUS_3D ** 2 + 2 * CELLULAR_RADIUS_3D * Math.sqrt(3)),
  manhattan: cellularScale(1.5 + CELLULAR_RADIUS_3D * Math.sqrt(3)),
};

/** Distance from the sample to a feature point at offset `(vx, vy)`. */
function cellularMeasure2D(distance: CellularDistance, vx: number, vy: number): number {
  const squared = vx * vx + vy * vy;
  if (distance === 'manhattan')
    return Math.abs(vx) + Math.abs(vy);
  if (distance === 'hybrid')
    return Math.abs(vx) + Math.abs(vy) + squared;
  return squared;
}

/** `cellularMeasure2D`, 3D. */
function cellularMeasure3D(distance: CellularDistance, vx: number, vy: number, vz: number): number {
  const squared = vx * vx + vy * vy + vz * vz;
  if (distance === 'manhattan')
    return Math.abs(vx) + Math.abs(vy) + Math.abs(vz);
  if (distance === 'hybrid')
    return Math.abs(vx) + Math.abs(vy) + Math.abs(vz) + squared;
  return squared;
}

/**
 * Map the nearest (`f1`) and second nearest (`f2`) measures and the nearest
 * cell's hash (`cellHash`, in `[0, 1)`) to the requested return type. A
 * `euclidean` measure arrives squared and leaves under a square root.
 */
function cellularResult(
  distance: CellularDistance,
  returnType: CellularReturnType,
  f1: number,
  f2: number,
  cellHash: number,
  scale: number,
): number {
  if (returnType === 'cellValue')
    return cellHash * 2 - 1;
  let d1 = f1;
  let d2 = f2;
  if (distance === 'euclidean') {
    d1 = Math.sqrt(d1);
    d2 = Math.sqrt(d2);
  }
  d1 /= scale;
  d2 /= scale;
  let result: number;
  switch (returnType) {
    case 'distance2':
      result = d2 - 1;
      break;
    case 'distance2Add':
      result = (d1 + d2) * 0.5 - 1;
      break;
    case 'distance2Sub':
      result = d2 - d1 - 1;
      break;
    case 'distance2Mul':
      result = d1 * d2 * 0.5 - 1;
      break;
    case 'distance2Div':
      // `d2 = 0` means two points coincide on the sample, so `d1 = 0` too.
      result = d2 > 0 ? d1 / d2 - 1 : 0;
      break;
    default:
      result = d1 - 1;
  }
  return zeroSafe(Math.min(Math.max(result, -1), 1));
}

/**
 * Lower bound on the Manhattan distance from the sample to any feature point in
 * ring `k` (the cells `k` steps from its own). The nearest such cell centre lies
 * `k − max` along the axis with the largest offset `max` and `sum − max` along
 * the rest, where `sum` and `max` are the sample's offsets from its cell centre
 * (`k + sum − 2 · max` in all); a feature point strays at most `slack` (its
 * radius times `√dims`) from the centre. The search stops once the second
 * nearest point found is no farther than this, since no later ring can beat it.
 */
function cellularRingFloor(k: number, sum: number, max: number, slack: number): number {
  return k + sum - 2 * max - slack;
}

/**
 * Cellular (Worley) noise, 2D: every cell of the integer grid holds one
 * hashed feature point, and the result is built from the distance to the
 * nearest one (`F1`) and the second nearest (`F2`). Cell and crack patterns:
 * stone, cracked mud, scales, foam, stars, biome regions.
 *
 * Returns `[-1, 1]` for finite input and `NaN` for a non-finite coordinate. The
 * returned range a combination really uses is narrower, and listed in the
 * README. A `Noise2D`, so it also works as a fractal `source`.
 */
export function cellular2D(x: number, y: number, seed = 0, options: CellularOptions = {}): number {
  if (!Number.isFinite(x) || !Number.isFinite(y))
    return Number.NaN;
  const { distance = 'euclidean', jitter = 1, returnType = 'distance' } = options;
  const reach = CELLULAR_RADIUS_2D * (jitter > 0 ? Math.min(jitter, 1) : 0);

  const xr = Math.floor(x + 0.5);
  const yr = Math.floor(y + 0.5);
  const ox = Math.abs(x - xr);
  const oy = Math.abs(y - yr);
  let f1 = Infinity;
  let f2 = Infinity;
  let nearestHash = 0;
  // Ring `k` is the cells at Chebyshev distance `k` from the sample's own. The
  // first two rings are the 3 × 3 search. Offsets, not a `xi++` counter: past
  // `2^53` a counter stops advancing.
  for (let k = 0; ; k++) {
    for (let dx = -k; dx <= k; dx++) {
      for (let dy = -k; dy <= k; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== k)
          continue;
        const xi = xr + dx;
        const yi = yr + dy;
        const hash = hashLattice(seed, xi, yi);
        const angle = hash * TAU;
        const measure = cellularMeasure2D(
          distance,
          xi - x + Math.cos(angle) * reach,
          yi - y + Math.sin(angle) * reach,
        );
        if (measure < f1) {
          f2 = f1;
          f1 = measure;
          nearestHash = hash;
        }
        else if (measure < f2) {
          f2 = measure;
        }
      }
    }
    if (k >= 1 && !(distance === 'manhattan' && f2 > cellularRingFloor(k + 1, ox + oy, Math.max(ox, oy), reach * Math.SQRT2)))
      break;
  }
  return cellularResult(distance, returnType, f1, f2, nearestHash, CELLULAR_SCALE_2D[distance]);
}

/**
 * Cellular (Worley) noise, 3D: the 3D sibling of `cellular2D`, with one hashed
 * feature point per cell of the integer grid and a 3 × 3 × 3 search (wider for
 * `'manhattan'` when needed).
 */
export function cellular3D(x: number, y: number, z: number, seed = 0, options: CellularOptions = {}): number {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
    return Number.NaN;
  const { distance = 'euclidean', jitter = 1, returnType = 'distance' } = options;
  const reach = CELLULAR_RADIUS_3D * (jitter > 0 ? Math.min(jitter, 1) : 0);

  const xr = Math.floor(x + 0.5);
  const yr = Math.floor(y + 0.5);
  const zr = Math.floor(z + 0.5);
  const ox = Math.abs(x - xr);
  const oy = Math.abs(y - yr);
  const oz = Math.abs(z - zr);
  let f1 = Infinity;
  let f2 = Infinity;
  let nearestHash = 0;
  for (let k = 0; ; k++) {
    for (let dx = -k; dx <= k; dx++) {
      for (let dy = -k; dy <= k; dy++) {
        for (let dz = -k; dz <= k; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== k)
            continue;
          const xi = xr + dx;
          const yi = yr + dy;
          const zi = zr + dz;
          const hash = hashLattice3(seed, xi, yi, zi);
          // One hash gives two independent-enough numbers: the value itself and
          // its low 16 bits, which move the high ones by under `2^-16`.
          const height = hash * 2 - 1;
          const ring = Math.sqrt(1 - height * height) * reach;
          const angle = ((hash * 65536) % 1) * TAU;
          const measure = cellularMeasure3D(
            distance,
            xi - x + Math.cos(angle) * ring,
            yi - y + Math.sin(angle) * ring,
            zi - z + height * reach,
          );
          if (measure < f1) {
            f2 = f1;
            f1 = measure;
            nearestHash = hash;
          }
          else if (measure < f2) {
            f2 = measure;
          }
        }
      }
    }
    if (k >= 1 && !(distance === 'manhattan' && f2 > cellularRingFloor(k + 1, ox + oy + oz, Math.max(ox, oy, oz), reach * Math.sqrt(3))))
      break;
  }
  return cellularResult(distance, returnType, f1, f2, nearestHash, CELLULAR_SCALE_3D[distance]);
}

/** Fractal options for `fbm1D`, `ridged1D` and `pingPong1D`. */
export interface Fractal1DOptions {
  /** Base frequency multiplier on `x`. Default `1`. */
  frequency?: number;
  /**
   * Amplitude multiplier per octave. Higher keeps more high-frequency detail
   * (rougher); lower is smoother. Default `0.5`.
   */
  gain?: number;
  /** Frequency growth per octave. Default `2`. */
  lacunarity?: number;
  /** Number of summed octaves, floored and capped at 32. Default `4`. */
  octaves?: number;
  /** Seed, offset per octave so octaves are decorrelated. Default `0`. */
  seed?: number;
  /** Base sampler. Default `perlin1D`. */
  source?: Noise1D;
  /**
   * How strongly each octave's value scales the amplitude of the octaves after
   * it, clamped to `[0, 1]`. `0` is the plain sum; `1` lets detail pile up
   * where the earlier octaves are high (the crests of `ridged`) and fade out
   * where they are low. Default `0`.
   */
  weightedStrength?: number;
}

/** Fractal options for `fbm2D`, `ridged2D` and `pingPong2D`. */
export interface Fractal2DOptions {
  /** Base frequency multiplier on the input coordinates. Default `1`. */
  frequency?: number;
  /**
   * Amplitude multiplier per octave. Higher keeps more high-frequency detail
   * (rougher); lower is smoother. Default `0.5`.
   */
  gain?: number;
  /** Frequency growth per octave. Default `2`. */
  lacunarity?: number;
  /** Number of summed octaves, floored and capped at 32. Default `4`. */
  octaves?: number;
  /** Seed, offset per octave so octaves are decorrelated. Default `0`. */
  seed?: number;
  /** Base sampler. Default `perlin2D`. */
  source?: Noise2D;
  /**
   * How strongly each octave's value scales the amplitude of the octaves after
   * it, clamped to `[0, 1]`. `0` is the plain sum; `1` lets detail pile up
   * where the earlier octaves are high (the crests of `ridged`) and fade out
   * where they are low. Default `0`.
   */
  weightedStrength?: number;
}

/** Fractal options for `fbm3D`, `ridged3D` and `pingPong3D`. */
export interface Fractal3DOptions {
  /** Base frequency multiplier on the input coordinates. Default `1`. */
  frequency?: number;
  /**
   * Amplitude multiplier per octave. Higher keeps more high-frequency detail
   * (rougher); lower is smoother. Default `0.5`.
   */
  gain?: number;
  /** Frequency growth per octave. Default `2`. */
  lacunarity?: number;
  /** Number of summed octaves, floored and capped at 32. Default `4`. */
  octaves?: number;
  /** Seed, offset per octave so octaves are decorrelated. Default `0`. */
  seed?: number;
  /** Base sampler. Default `perlin3D`. */
  source?: Noise3D;
  /**
   * How strongly each octave's value scales the amplitude of the octaves after
   * it, clamped to `[0, 1]`. `0` is the plain sum; `1` lets detail pile up
   * where the earlier octaves are high (the crests of `ridged`) and fade out
   * where they are low. Default `0`.
   */
  weightedStrength?: number;
}

/** Options for `pingPong1D`: the fractal options plus the fold `strength`. */
export interface PingPong1DOptions extends Fractal1DOptions {
  /**
   * How many times a sample folds back and forth over its range. Higher gives
   * more, tighter bands. Default `2`.
   */
  strength?: number;
}

/** Options for `pingPong2D`: the fractal options plus the fold `strength`. */
export interface PingPong2DOptions extends Fractal2DOptions {
  /**
   * How many times a sample folds back and forth over its range. Higher gives
   * more, tighter bands. Default `2`.
   */
  strength?: number;
}

/** Options for `pingPong3D`: the fractal options plus the fold `strength`. */
export interface PingPong3DOptions extends Fractal3DOptions {
  /**
   * How many times a sample folds back and forth over its range. Higher gives
   * more, tighter bands. Default `2`.
   */
  strength?: number;
}

const DEFAULT_PING_PONG_STRENGTH = 2;

/** The dimension-independent part of every fractal option bag. */
interface FractalParams {
  frequency?: number;
  gain?: number;
  lacunarity?: number;
  octaves?: number;
  seed?: number;
  weightedStrength?: number;
}

const FRACTAL_FBM = 0;
const FRACTAL_RIDGED = 1;
const FRACTAL_PING_PONG = 2;
type FractalKind = typeof FRACTAL_FBM | typeof FRACTAL_RIDGED | typeof FRACTAL_PING_PONG;

/**
 * Period-2 triangle wave onto `[0, 1]`: rises `0 → 1` over `[0, 1]`, falls back
 * over `[1, 2]`. Built on `Math.floor` so a negative argument stays in range
 * (a truncating remainder would leave `[0, 1]`).
 */
function triangle(t: number): number {
  const r = t - Math.floor(t / 2) * 2;
  return r < 1 ? r : 2 - r;
}

/**
 * Octave loop shared by the weighted `fbm` and every `ridged` / `pingPong`.
 * `sample(freq, seed)` reads the base noise at the octave's frequency. The
 * amplitude starts at `1 / Σ|gain|^i`, so the unweighted sum is bounded by
 * `[-1, 1]`; the weight only ever shrinks it (`lerp(1, w, weightedStrength)`
 * with `w` clamped to `[0, 1]`), so the weighted sum stays bounded too.
 */
function fractal(
  kind: FractalKind,
  sample: (freq: number, seed: number) => number,
  params: FractalParams,
  strength: number,
): number {
  const {
    frequency = 1,
    gain = DEFAULT_GAIN,
    lacunarity = DEFAULT_LACUNARITY,
    octaves = DEFAULT_OCTAVES,
    seed = 0,
    weightedStrength = 0,
  } = params;

  const count = clampOctaves(octaves);
  if (count < 1)
    return 0;
  // `> 0` also maps NaN to the unweighted path.
  const weighted = weightedStrength > 0 ? Math.min(weightedStrength, 1) : 0;

  let total = 0;
  let step = 1;
  for (let o = 0; o < count; o++) {
    total += Math.abs(step);
    step *= gain;
  }

  let amplitude = 1 / total;
  let freq = frequency;
  let sum = 0;
  for (let o = 0; o < count; o++) {
    const n = sample(freq, seed + o);
    let term: number;
    let w: number;
    if (kind === FRACTAL_RIDGED) {
      term = 1 - 2 * Math.abs(n);
      w = 1 - Math.abs(n);
    }
    else if (kind === FRACTAL_PING_PONG) {
      w = triangle((n + 1) * strength);
      term = (w - 0.5) * 2;
    }
    else {
      term = n;
      w = (n + 1) / 2;
    }
    sum += term * amplitude;
    if (weighted > 0)
      amplitude *= 1 + (Math.min(Math.max(w, 0), 1) - 1) * weighted;
    amplitude *= gain;
    freq *= lacunarity;
  }
  // A source a hair outside `[-1, 1]` (`perlin3D`'s rounding) or a runaway
  // option lands here: clamp the first, and treat a non-finite sum as `0`.
  return Number.isFinite(sum) ? zeroSafe(Math.min(Math.max(sum, -1), 1)) : 0;
}

/**
 * Fractal Brownian motion, 1D: octaves of `source` summed at growing
 * frequency and shrinking amplitude, normalized by the summed **absolute**
 * amplitude so the result stays in `[-1, 1]` for any finite option combination
 * — including a negative `gain`, which yields a difference-of-octaves texture.
 * `octaves` is floored and capped at 32, and an overflow on any axis (runaway
 * `gain` / `lacunarity` / `frequency`, non-finite coordinate) yields `0` rather
 * than `NaN`. A `weightedStrength` above `0` scales each octave's amplitude by
 * the previous octave's value, so detail gathers on the highs.
 * This is the shape terrain, water and clouds actually sample.
 */
export function fbm1D(x: number, options: Fractal1DOptions = {}): number {
  const {
    frequency = 1,
    gain = DEFAULT_GAIN,
    lacunarity = DEFAULT_LACUNARITY,
    octaves = DEFAULT_OCTAVES,
    seed = 0,
    source = perlin1D,
    weightedStrength = 0,
  } = options;

  if (weightedStrength > 0)
    return fractal(FRACTAL_FBM, (freq, s) => source(x * freq, s), options, 0);

  const count = clampOctaves(octaves);
  if (count < 1)
    return 0;

  let amplitude = 1;
  let freq = frequency;
  let sum = 0;
  let total = 0;
  for (let o = 0; o < count; o++) {
    sum += source(x * freq, seed + o) * amplitude;
    total += Math.abs(amplitude);
    amplitude *= gain;
    freq *= lacunarity;
  }
  const result = sum / total;
  // A runaway `gain`, `lacunarity` or `frequency` — or a non-finite or
  // overflowing coordinate — leaves the intermediate non-finite. Fall back to
  // the safe value rather than NaN.
  return Number.isFinite(result) ? zeroSafe(result) : 0;
}

/** Fractal Brownian motion, 2D — the 2D sibling of `fbm1D`. */
export function fbm2D(x: number, y: number, options: Fractal2DOptions = {}): number {
  const {
    frequency = 1,
    gain = DEFAULT_GAIN,
    lacunarity = DEFAULT_LACUNARITY,
    octaves = DEFAULT_OCTAVES,
    seed = 0,
    source = perlin2D,
    weightedStrength = 0,
  } = options;

  if (weightedStrength > 0)
    return fractal(FRACTAL_FBM, (freq, s) => source(x * freq, y * freq, s), options, 0);

  const count = clampOctaves(octaves);
  if (count < 1)
    return 0;

  let amplitude = 1;
  let freq = frequency;
  let sum = 0;
  let total = 0;
  for (let o = 0; o < count; o++) {
    sum += source(x * freq, y * freq, seed + o) * amplitude;
    total += Math.abs(amplitude);
    amplitude *= gain;
    freq *= lacunarity;
  }
  // See `fbm1D`: any non-finite intermediate falls back to the safe value.
  const result = sum / total;
  return Number.isFinite(result) ? zeroSafe(result) : 0;
}

/** Fractal Brownian motion, 3D — the 3D sibling of `fbm1D` / `fbm2D`. */
export function fbm3D(x: number, y: number, z: number, options: Fractal3DOptions = {}): number {
  const {
    frequency = 1,
    gain = DEFAULT_GAIN,
    lacunarity = DEFAULT_LACUNARITY,
    octaves = DEFAULT_OCTAVES,
    seed = 0,
    source = perlin3D,
    weightedStrength = 0,
  } = options;

  if (weightedStrength > 0)
    return fractal(FRACTAL_FBM, (freq, s) => source(x * freq, y * freq, z * freq, s), options, 0);

  const count = clampOctaves(octaves);
  if (count < 1)
    return 0;

  let amplitude = 1;
  let freq = frequency;
  let sum = 0;
  let total = 0;
  for (let o = 0; o < count; o++) {
    sum += source(x * freq, y * freq, z * freq, seed + o) * amplitude;
    total += Math.abs(amplitude);
    amplitude *= gain;
    freq *= lacunarity;
  }
  // See `fbm1D`: any non-finite intermediate falls back to the safe value.
  const result = sum / total;
  return Number.isFinite(result) ? zeroSafe(result) : 0;
}

/**
 * Ridged fractal, 1D: each octave is `1 − 2|source|`, so the zero crossings of
 * `source` become sharp crests (`+1`) and its extremes become smooth valleys
 * (`-1`). Octaves are summed and normalized like `fbm1D`, so the result stays
 * in `[-1, 1]` for any finite options. With `weightedStrength` above `0`, the
 * detail octaves gather on the crests. `-ridged1D(…)` is the billow shape
 * (round hills, sharp creases).
 */
export function ridged1D(x: number, options: Fractal1DOptions = {}): number {
  const { source = perlin1D } = options;
  return fractal(FRACTAL_RIDGED, (freq, s) => source(x * freq, s), options, 0);
}

/** Ridged fractal, 2D — the 2D sibling of `ridged1D`. */
export function ridged2D(x: number, y: number, options: Fractal2DOptions = {}): number {
  const { source = perlin2D } = options;
  return fractal(FRACTAL_RIDGED, (freq, s) => source(x * freq, y * freq, s), options, 0);
}

/** Ridged fractal, 3D — the 3D sibling of `ridged1D` / `ridged2D`. */
export function ridged3D(x: number, y: number, z: number, options: Fractal3DOptions = {}): number {
  const { source = perlin3D } = options;
  return fractal(FRACTAL_RIDGED, (freq, s) => source(x * freq, y * freq, z * freq, s), options, 0);
}

/**
 * Ping-pong fractal, 1D: each octave folds `source` back and forth with a
 * triangle wave (`strength` times over its range), giving banded, contour-like
 * shapes. Octaves are summed and normalized like `fbm1D`, so the result stays
 * in `[-1, 1]` for any finite options, `strength` included.
 */
export function pingPong1D(x: number, options: PingPong1DOptions = {}): number {
  const { source = perlin1D, strength = DEFAULT_PING_PONG_STRENGTH } = options;
  return fractal(FRACTAL_PING_PONG, (freq, s) => source(x * freq, s), options, strength);
}

/** Ping-pong fractal, 2D — the 2D sibling of `pingPong1D`. */
export function pingPong2D(x: number, y: number, options: PingPong2DOptions = {}): number {
  const { source = perlin2D, strength = DEFAULT_PING_PONG_STRENGTH } = options;
  return fractal(FRACTAL_PING_PONG, (freq, s) => source(x * freq, y * freq, s), options, strength);
}

/** Ping-pong fractal, 3D — the 3D sibling of `pingPong1D` / `pingPong2D`. */
export function pingPong3D(x: number, y: number, z: number, options: PingPong3DOptions = {}): number {
  const { source = perlin3D, strength = DEFAULT_PING_PONG_STRENGTH } = options;
  return fractal(
    FRACTAL_PING_PONG,
    (freq, s) => source(x * freq, y * freq, z * freq, s),
    options,
    strength,
  );
}

/** A 2D point, as `domainWarp2D` returns it. */
export interface WarpPoint2D {
  x: number;
  y: number;
}

/** A 3D point, as `domainWarp3D` returns it. */
export interface WarpPoint3D {
  x: number;
  y: number;
  z: number;
}

/** How `domainWarp2D` / `domainWarp3D` chain their octaves. */
export type DomainWarpFractal = 'independent' | 'progressive';

/** Options shared by `domainWarp2D` and `domainWarp3D`. */
interface DomainWarpParams {
  /**
   * The most each axis can move, summed over all octaves. The real reach is
   * this times the source's peak (about `0.71` for `simplex2D`). Default `1`.
   */
  amplitude?: number;
  /**
   * `'progressive'` samples each octave at the point the earlier octaves already
   * moved, so the warp folds into itself; `'independent'` samples every octave at
   * the input point and adds the displacements. Default `'progressive'`.
   */
  fractal?: DomainWarpFractal;
  /** Base frequency multiplier on the input coordinates. Default `1`. */
  frequency?: number;
  /** Amplitude multiplier per octave. Default `0.5`. */
  gain?: number;
  /** Frequency growth per octave. Default `2`. */
  lacunarity?: number;
  /** Number of octaves, floored and capped at 32. Default `1`. */
  octaves?: number;
  /** Seed, offset per octave so octaves are decorrelated. Default `0`. */
  seed?: number;
}

/** Options for `domainWarp2D`. */
export interface DomainWarp2DOptions extends DomainWarpParams {
  /** The field that displaces each axis. Default `simplex2D`. */
  source?: Noise2D;
}

/** Options for `domainWarp3D`. */
export interface DomainWarp3DOptions extends DomainWarpParams {
  /** The field that displaces each axis. Default `simplex3D`. */
  source?: Noise3D;
}

const DEFAULT_WARP_OCTAVES = 1;

/**
 * Where each output axis reads `source`, as a fixed shift of the scaled point.
 * Distinct, non-integer shifts make the axes independent fields (one shared
 * field would warp along the diagonal only) and keep a source with lattice
 * zeros, like `perlin`, from pinning the warp to nothing at integer points.
 */
const WARP_OFFSETS_2D = [[31.4, 17.7], [-23.6, 47.3]] as const;
const WARP_OFFSETS_3D = [[31.4, 17.7, -9.3], [-23.6, 47.3, 12.6], [8.9, -38.2, 53.1]] as const;

/**
 * One octave's displacement of one axis. The sample is held to `[-1, 1]` so the
 * summed reach is at most `amplitude` even for a source a hair out of range, and
 * a non-finite product (runaway options) moves nothing.
 */
function warpStep(amplitude: number, sample: number): number {
  const step = amplitude * Math.min(Math.max(sample, -1), 1);
  return Number.isFinite(step) ? step : 0;
}

/** The first octave's amplitude: `amplitude` split over `Σ|gain|^i`. */
function warpFirstAmplitude(amplitude: number, gain: number, count: number): number {
  let total = 0;
  let step = 1;
  for (let o = 0; o < count; o++) {
    total += Math.abs(step);
    step *= gain;
  }
  return amplitude / total;
}

/**
 * Domain warp, 2D: moves a point by a smooth noise displacement per axis, so a
 * sampler read at the result bends — straight ridges wind, grids wobble, cell
 * edges wander. Returns the warped point and leaves its input alone.
 *
 * Each octave reads `options.source` (default `simplex2D`) once per axis, at the
 * point scaled by the octave's frequency and shifted by a fixed per-axis offset,
 * and moves that axis by the sample times the octave's amplitude. The octave
 * amplitudes sum to `amplitude`, so no axis moves farther than that. With
 * `octaves: 1`, `'progressive'` and `'independent'` are the same.
 *
 * `out`, when given, is written and returned, so a hot loop can reuse one
 * object; otherwise a new one is returned. A non-finite coordinate gives `NaN`
 * on both axes; a non-finite displacement from runaway options counts as `0`.
 */
export function domainWarp2D(
  x: number,
  y: number,
  options: DomainWarp2DOptions = {},
  out: WarpPoint2D = { x: 0, y: 0 },
): WarpPoint2D {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    out.x = Number.NaN;
    out.y = Number.NaN;
    return out;
  }
  const {
    amplitude = 1,
    fractal = 'progressive',
    frequency = 1,
    gain = DEFAULT_GAIN,
    lacunarity = DEFAULT_LACUNARITY,
    octaves = DEFAULT_WARP_OCTAVES,
    seed = 0,
    source = simplex2D,
  } = options;

  const count = clampOctaves(octaves);
  const progressive = fractal !== 'independent';
  const [[xOffsetX, xOffsetY], [yOffsetX, yOffsetY]] = WARP_OFFSETS_2D;
  let step = warpFirstAmplitude(amplitude, gain, count);
  let freq = frequency;
  let wx = x;
  let wy = y;
  for (let o = 0; o < count; o++) {
    const px = (progressive ? wx : x) * freq;
    const py = (progressive ? wy : y) * freq;
    const dx = warpStep(step, source(px + xOffsetX, py + xOffsetY, seed + o));
    const dy = warpStep(step, source(px + yOffsetX, py + yOffsetY, seed + o));
    wx += dx;
    wy += dy;
    step *= gain;
    freq *= lacunarity;
  }
  out.x = zeroSafe(wx);
  out.y = zeroSafe(wy);
  return out;
}

/** Domain warp, 3D — the 3D sibling of `domainWarp2D`, with a `z` axis and `simplex3D` as the default source. */
export function domainWarp3D(
  x: number,
  y: number,
  z: number,
  options: DomainWarp3DOptions = {},
  out: WarpPoint3D = { x: 0, y: 0, z: 0 },
): WarpPoint3D {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    out.x = Number.NaN;
    out.y = Number.NaN;
    out.z = Number.NaN;
    return out;
  }
  const {
    amplitude = 1,
    fractal = 'progressive',
    frequency = 1,
    gain = DEFAULT_GAIN,
    lacunarity = DEFAULT_LACUNARITY,
    octaves = DEFAULT_WARP_OCTAVES,
    seed = 0,
    source = simplex3D,
  } = options;

  const count = clampOctaves(octaves);
  const progressive = fractal !== 'independent';
  const [[xOffsetX, xOffsetY, xOffsetZ], [yOffsetX, yOffsetY, yOffsetZ], [zOffsetX, zOffsetY, zOffsetZ]]
    = WARP_OFFSETS_3D;
  let step = warpFirstAmplitude(amplitude, gain, count);
  let freq = frequency;
  let wx = x;
  let wy = y;
  let wz = z;
  for (let o = 0; o < count; o++) {
    const px = (progressive ? wx : x) * freq;
    const py = (progressive ? wy : y) * freq;
    const pz = (progressive ? wz : z) * freq;
    const dx = warpStep(step, source(px + xOffsetX, py + xOffsetY, pz + xOffsetZ, seed + o));
    const dy = warpStep(step, source(px + yOffsetX, py + yOffsetY, pz + yOffsetZ, seed + o));
    const dz = warpStep(step, source(px + zOffsetX, py + zOffsetY, pz + zOffsetZ, seed + o));
    wx += dx;
    wy += dy;
    wz += dz;
    step *= gain;
    freq *= lacunarity;
  }
  out.x = zeroSafe(wx);
  out.y = zeroSafe(wy);
  out.z = zeroSafe(wz);
  return out;
}
