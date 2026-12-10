# `@pierre/ecs/modules/noise`

Pure, domain-neutral coherent noise: the smooth, seed-reproducible field
under terrain, water shaping, texture variation and clouds. Every sampler is
a pure number function returning `[-1, 1]`. **Depends on nothing.**

Coherent noise differs from *white* noise by being spatially correlated:
neighbouring samples are similar, which is what makes it look like
landscape instead of static. For uniform, uncorrelated randomness use
[`modules/rng`](../rng/README.md) — a different primitive.

## API

```ts
type Noise1D = (x: number, seed: number) => number;                       // [-1, 1]
type Noise2D = (x: number, y: number, seed: number) => number;            // [-1, 1]
type Noise3D = (x: number, y: number, z: number, seed: number) => number; // [-1, 1]

valueNoise1D(x, seed = 0)   valueNoise2D(x, y, seed = 0)   valueNoise3D(x, y, z, seed = 0)
valueCubic1D(x, seed = 0)   valueCubic2D(x, y, seed = 0)   valueCubic3D(x, y, z, seed = 0)
perlin1D(x, seed = 0)       perlin2D(x, y, seed = 0)       perlin3D(x, y, z, seed = 0)
                            simplex2D(x, y, seed = 0)      simplex3D(x, y, z, seed = 0)
                            cellular2D(x, y, seed = 0, options?)
                                                           cellular3D(x, y, z, seed = 0, options?)

fbm1D(x, options?)          fbm2D(x, y, options?)          fbm3D(x, y, z, options?)
ridged1D(x, options?)       ridged2D(x, y, options?)       ridged3D(x, y, z, options?)
pingPong1D(x, options?)     pingPong2D(x, y, options?)     pingPong3D(x, y, z, options?)

                            domainWarp2D(x, y, options?, out?)
                                                           domainWarp3D(x, y, z, options?, out?)

interface Fractal1DOptions {  // Fractal2DOptions / Fractal3DOptions are the same shape
  frequency?: number;         // input multiplier                     default 1
  gain?: number;              // amplitude per octave; higher=rougher  default 0.5
  lacunarity?: number;        // frequency growth per octave         default 2
  octaves?: number;           // summed octaves, floored, max 32      default 4
  seed?: number;              // offset per octave                   default 0
  source?: Noise1D;           // base sampler                        default perlin1D
  weightedStrength?: number;  // detail follows earlier octaves, [0, 1]  default 0
}

interface PingPong1DOptions extends Fractal1DOptions {  // PingPong2D/3DOptions likewise
  strength?: number;          // folds across the sample's range      default 2
}

interface CellularOptions {   // for cellular2D / cellular3D
  distance?: CellularDistance;      // how distance is measured       default 'euclidean'
  jitter?: number;                  // feature-point spread, [0, 1]   default 1
  returnType?: CellularReturnType;  // what to return                 default 'distance'
}

type CellularDistance = 'euclidean' | 'euclideanSquared' | 'hybrid' | 'manhattan';
type CellularReturnType
  = | 'cellValue'      // constant hashed value of the nearest cell
    | 'distance'       // F1 - 1
    | 'distance2'      // F2 - 1
    | 'distance2Add'   // (F1 + F2) / 2 - 1
    | 'distance2Div'   // F1 / F2 - 1
    | 'distance2Mul'   // F1 * F2 / 2 - 1
    | 'distance2Sub';  // F2 - F1 - 1

interface DomainWarp2DOptions {   // DomainWarp3DOptions adds a z axis; source is a Noise3D
  amplitude?: number;             // most an axis can move, all octaves  default 1
  fractal?: DomainWarpFractal;    // how octaves chain                   default 'progressive'
  frequency?: number;             // input multiplier                    default 1
  gain?: number;                  // amplitude per octave                default 0.5
  lacunarity?: number;            // frequency growth per octave         default 2
  octaves?: number;               // floored, max 32                     default 1
  seed?: number;                  // offset per octave                   default 0
  source?: Noise2D;               // the displacement field              default simplex2D
}

type DomainWarpFractal = 'independent' | 'progressive';
interface WarpPoint2D { x: number; y: number }               // WarpPoint3D adds z
```

Each dimension ships as a parallel sibling: the 3D samplers are the same
algorithms with a `z` axis (`source?: Noise3D` for `fbm3D`), not a different
family. `cellular` and `domainWarp` have no 1D form.

### Which sampler?

- **`valueNoise`** — cheapest, hashed lattice values interpolated. The most
  "blocky"; fine for cheap variation, weak for terrain silhouettes.
- **`valueCubic`** — value noise interpolated with a cubic through four lattice
  values per axis instead of a fade between two, so 4 / 16 / 64 lookups against
  `valueNoise`'s 2 / 4 / 8. The slope at a lattice point is not zero, so it has
  none of `valueNoise`'s grid-aligned plateaus. Pick it for soft clouds and
  wide smooth variation.
- **`perlin`** — gradient noise on a square lattice, so unlike value noise it
  has no blocky lattice values. The classic, and exactly `0` at every integer
  coordinate.
- **`simplex`** — gradient noise on a triangular (2D) / tetrahedral (3D)
  lattice: less directional bias than Perlin and no axis-aligned artifacts.
  The usual pick for organic terrain.
- **`cellular`** — Worley (cell) noise, 2D and 3D only: every grid cell holds
  one hashed feature point, and the result is built from the distance to the
  nearest point (`F1`) and the second nearest (`F2`). Cell and crack patterns:
  stone, cracked mud, scales, foam, biome regions. `returnType` picks the look:
  `distance` is a dark spot at each feature point that lightens toward the cell
  edges, `distance2Sub` is a network of dark cracks along the edges, and
  `cellValue` is flat patches of one value each.
- **`fbm`** — octave-summed `source`; the shape terrain, water and clouds
  actually sample.
- **`ridged`** — each octave is `1 − 2|source|`, which turns the source's zero
  crossings into sharp crests: mountain ridges, veins, lightning. Mostly
  positive, since the source rarely reaches `±1`. With the default
  `weightedStrength`, negate it (`-ridged2D(…)`) for a *billow*: round hills
  split by sharp creases.
- **`pingPong`** — each octave folds the source back and forth with a triangle
  wave, `strength` times: banded, contour-line shapes.
- **`weightedStrength`** (on `fbm`, `ridged` and `pingPong`) — scales each
  octave's amplitude by the value of the octave before it, so fine detail
  gathers on the crests (ridged) or highs (fbm) and the valleys stay smooth.
- **`domainWarp`** — not a sampler: it moves a *point*, and you sample whatever
  you like at the result. 2D and 3D only. Each axis is shifted by its own
  smooth noise, so straight ridges wind, grids wobble and cell edges wander.
  It composes with every sampler above.

## Notes

- **Ranges are `[-1, 1]` for finite inputs** — no sampler meaningfully leaves
  the range. How much of it each one *uses* differs: `valueNoise` approaches
  `±1` and `perlin1D` reaches it, while `perlin2D` / `perlin3D` reach roughly
  `±0.9` over a lattice sweep and within a hair of `±1` under dense sampling.
  `simplex2D` / `simplex3D` are the low pair, plateauing at about `±0.71` /
  `±0.69`. `valueCubic` divides by the worst-case cubic overshoot (`1.5` per
  axis) so it can never leave the range, which leaves it using about `±0.98`
  in 1D, `±0.65` in 2D and `±0.5` in 3D. The Perlin pair inherits the
  reference implementation's rounding caveats, and `perlin3D` carries the
  widest of them: a cell centre whose gradients all align lands one ulp
  outside, and a rare gradient configuration reaches `1.0364`. Scale by
  amplitude when you need the full swing.
- **Non-finite coordinates propagate as `NaN`** from `valueNoise*`,
  `valueCubic*`, `perlin*`, `simplex*` and `cellular*` (every return type), as
  with any JS math function, and `domainWarp*` returns `NaN` on every axis. The
  fractals (`fbm`, `ridged`, `pingPong`) are the exception — see their bullets
  below.
- **`perlin1D` / `perlin2D` / `perlin3D` are exactly `0` at integer
  coordinates** — a byproduct of gradient noise, and the property that makes
  scrolling worlds behave at cell seams. `valueNoise`, `valueCubic` and
  `simplex` do not have it.
- **`valueCubic` is C1-smooth across cell boundaries**: the cubic's slope at a
  lattice point depends only on its two neighbours, so adjacent cells agree on
  it. At an integer coordinate it equals the lattice value divided by `1.5` per
  axis (`valueNoise1D(i) / 1.5` in 1D). It is a different field from
  `valueNoise` for the same seed, and `valueCubic3D`'s `z = 0` plane is not
  `valueCubic2D`, since the 3D cubic also reads the planes at `z = ±1, 2`.
- **`valueNoise2D` is the `y = 0` slice of `valueNoise1D`**, and
  `valueNoise3D`'s `z = 0` plane is `valueNoise2D`, both bit for bit. The Perlin
  family shares only a lattice *plane* — `perlin1D` uses ±1 scalar gradients
  while `perlin2D` / `perlin3D` use hashed angles / edge vectors — so fields of
  different dimensions from one seed are related, not independent sources.
- **`cellular` never leaves `[-1, 1]`, and every `distance`, `jitter` and
  `returnType` is a different field.** Distances are in cell units and every
  return type but `cellValue` is shifted down by `1`, so most of the field sits
  in the lower half of the range. `euclideanSquared` and `hybrid` stretch
  distances far enough that a combination could pass `1`, so each is divided by
  a constant that keeps every return type in range (2D: about `1.03` and `1.8`;
  3D: `1` and `1.9`; 3D `manhattan` `1.1`); nothing is clamped. The range a dense
  sweep at `jitter` `1` uses (the rare extremes lie a little beyond it, still
  inside `[-1, 1]`):

  | 2D | `euclidean` | `euclideanSquared` | `manhattan` | `hybrid` |
  | --- | --- | --- | --- | --- |
  | `distance` | −1.00…0.10 | −1.00…0.16 | −1.00…0.47 | −1.00…0.54 |
  | `distance2` | −0.93…0.40 | −1.00…0.91 | −0.92…0.57 | −0.95…0.97 |
  | `distance2Add` | −0.93…0.10 | −1.00…0.17 | −0.93…0.48 | −0.96…0.54 |
  | `distance2Div` | −1.00…0.00 | −1.00…0.00 | −1.00…0.00 | −1.00…0.00 |
  | `distance2Mul` | −1.00…−0.40 | −1.00…−0.32 | −1.00…0.10 | −1.00…0.19 |
  | `distance2Sub` | −1.00…0.13 | −1.00…0.74 | −1.00…0.42 | −1.00…0.56 |

  | 3D | `euclidean` | `euclideanSquared` | `manhattan` | `hybrid` |
  | --- | --- | --- | --- | --- |
  | `distance` | −0.99…0.04 | −1.00…0.08 | −0.99…0.45 | −0.99…0.41 |
  | `distance2` | −0.83…0.17 | −0.97…0.37 | −0.75…0.63 | −0.84…0.60 |
  | `distance2Add` | −0.85…0.05 | −0.98…0.10 | −0.79…0.47 | −0.87…0.42 |
  | `distance2Div` | −0.98…0.00 | −1.00…0.00 | −0.99…0.00 | −0.99…0.00 |
  | `distance2Mul` | −1.00…−0.45 | −1.00…−0.40 | −0.99…0.08 | −1.00…0.00 |
  | `distance2Sub` | −1.00…−0.01 | −1.00…0.26 | −1.00…0.29 | −1.00…0.34 |

  `cellValue` is spread over `[-1, 1)`.
- **`cellular` finds the two nearest feature points exactly.** At `jitter` `1` a
  feature point lies within `0.437` (2D) / `0.396` (3D) of its cell's centre,
  which is close enough that the 3 × 3 (3 × 3 × 3) cells around the sample hold
  its two nearest points. The Manhattan distance reaches farther, so
  `manhattan` widens the search ring by ring while a bound says a farther cell
  could still matter; the result equals a search of every cell. `jitter` is
  clamped to `[0, 1]` (`NaN` counts as `0`): `0` is a regular grid. `cellValue`
  is the nearest point's cell value, constant while that point stays nearest,
  and `distance` at `jitter` `0` is `-1` at every integer point.
- **`fbm` normalizes by the summed *absolute* amplitude**, so its result stays
  in `[-1, 1]` (up to its `source`'s own rounding) for any finite `octaves` /
  `gain` / `lacunarity` combination — you cannot overflow the range by asking
  for more detail, and a negative `gain` (a difference-of-octaves texture) is
  bounded too. If the octave series *does*
  overflow (an amplifying `gain`, a runaway `lacunarity` or `frequency`, a
  non-finite coordinate), it returns `0` rather than `NaN`: finite and in range,
  but a flat field — so keep `gain` and `lacunarity` in normal ranges.
- **`ridged` and `pingPong` share `fbm`'s options, normalization and fallback**,
  so they stay in `[-1, 1]` for any finite options (a negative `gain` or
  `strength` included) and return `0` on overflow. `pingPong` also returns `0`
  for a non-finite `strength`. `ridged` at `octaves: 1` is exactly
  `1 − 2|source|`.
- **`weightedStrength` is clamped to `[0, 1]`.** It only ever shrinks an octave's
  amplitude, so the range bound holds. At its default `0`, `fbm` is the plain
  octave sum, bit for bit.
- **`octaves` is floored and capped at 32**, and a non-finite or non-positive
  `octaves` returns `0` rather than throwing or spinning the octave loop. The
  cap is a safety bound, not a precision floor: with the default `gain` a 33rd
  octave would still change the result, but 32 is far past anything a game
  needs.
- **`domainWarp` returns the warped point and moves no axis farther than
  `amplitude`.** Each octave reads `source` once per axis, each at its own fixed
  non-integer shift of the scaled point so the axes are independent fields and a
  `perlin` source is not pinned by its lattice zeros, then moves the axis by the
  sample times the octave's amplitude. The octave amplitudes sum to `amplitude`
  (`gain` as in `fbm`), and a sample is held to `[-1, 1]`. The reach actually
  used is `amplitude` times the source's peak: about `0.71` of it for the
  default `simplex2D`, `0.69` for `simplex3D`, so ask for a little more than the
  bend you want. `'progressive'` (the default) reads each octave at the point
  the earlier octaves already moved, which folds the warp into itself;
  `'independent'` reads every octave at the input point and adds the
  displacements. With `octaves: 1` (the default) they are the same. `octaves` is
  floored and capped at 32; a non-positive or non-finite count returns the input
  point. A non-finite displacement from runaway options (an infinite `frequency`
  or `amplitude`) counts as `0`.
- **`domainWarp`'s `out` argument** is an object it fills and returns, so a hot
  loop can reuse one point instead of allocating per sample. Omit it and a new
  `{ x, y }` (`{ x, y, z }`) comes back. The result has the same shape as a
  `modules/math` vector, without importing it. Pass the warped coordinates on to
  a sampler; they equal sampling the hand-warped point.
- **Never returns `-0`.** Signed zero is a legal float but leaks into
  `Object.is`, `Math.sign` and `1 / v`, so the samplers (and `domainWarp`'s
  coordinates) normalise it away.
- **`frequency` is a plain input multiplier**, not a Godot-style absolute
  frequency. `fbm2D(x, y, { frequency: 0.01, octaves: 1 })` is the idiomatic
  way to get one very wide continental octave.

## Not included (by design)

- **1D simplex.** The simplex construction degenerates in 1D to a gradient
  noise indistinguishable in shape from `perlin1D`.
- **1D cellular.** A 1D cell field is a row of random spans, which
  `perlin1D` crossings or `valueNoise1D` steps cover.
- **1D domain warp.** Shift the coordinate by a 1D sample:
  `x + perlin1D(x * f, seed) * amplitude`.
- **Billow and hybrid multifractals.** A billow is `-ridged(…)` at the default
  `weightedStrength`; Musgrave's hybrid multifractal is not shipped.

## Usage

```ts
import { cellular2D, domainWarp2D, fbm2D, fbm3D, perlin1D, ridged2D, simplex2D, valueCubic2D } from '@pierre/ecs/modules/noise';

// Scrolling water: a wide, gentle band that varies along the track.
const width = 90 + perlin1D(travel * 0.002, seed) * 30;

// Terrain: the same seed always builds the same world.
const height = fbm2D(col * 0.05, 0, { seed: 1337, octaves: 5 });

// Mountain ridges: sharp crests, with fine detail gathered on them.
const ridge = ridged2D(x * 0.02, y * 0.02, { octaves: 5, weightedStrength: 1 });

// Organic 2D detail with no axis-aligned bias.
const moisture = simplex2D(x * 0.1, y * 0.1, 7);

// Soft cloud cover: smooth variation with no lattice-aligned look.
const cover = valueCubic2D(x * 0.03, y * 0.03, 11);

// Cracked ground: dark lines along the edges between cells.
const crack = cellular2D(x * 0.08, y * 0.08, 5, { returnType: 'distance2Sub' });

// Winding ridges: bend the point first, then sample. Reuse one point in a loop.
const bent = { x: 0, y: 0 };
domainWarp2D(x * 0.02, y * 0.02, { amplitude: 1.5, octaves: 2, seed: 3 }, bent);
const winding = ridged2D(bent.x, bent.y, { octaves: 5, weightedStrength: 1 });

// Volumetric density for a cave system: the 3D sibling of the height field.
const density = fbm3D(x * 0.04, y * 0.04, z * 0.04, { seed: 1337, octaves: 5 });
```
