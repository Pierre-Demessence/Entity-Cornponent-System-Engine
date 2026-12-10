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

fbm1D(x, options?)          fbm2D(x, y, options?)          fbm3D(x, y, z, options?)
ridged1D(x, options?)       ridged2D(x, y, options?)       ridged3D(x, y, z, options?)
pingPong1D(x, options?)     pingPong2D(x, y, options?)     pingPong3D(x, y, z, options?)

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
```

Each dimension ships as a parallel sibling: the 3D samplers are the same
algorithms with a `z` axis (`source?: Noise3D` for `fbm3D`), not a different
family.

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
  `valueCubic*`, `perlin*` and `simplex*`, as with any JS math function. The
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
- **Never returns `-0`.** Signed zero is a legal float but leaks into
  `Object.is`, `Math.sign` and `1 / v`, so the samplers normalise it away.
- **`frequency` is a plain input multiplier**, not a Godot-style absolute
  frequency. `fbm2D(x, y, { frequency: 0.01, octaves: 1 })` is the idiomatic
  way to get one very wide continental octave.

## Not included (by design)

- **Other algorithm families** — **cellular / Worley** (Voronoi) and
  **domain warp** (turbulence). Not yet implemented; each waits for a consumer
  that needs it.
- **1D simplex.** The simplex construction degenerates in 1D to a gradient
  noise indistinguishable in shape from `perlin1D`.

The first is tracked in the
[backlog](../../../docs/backlog.md); 1D simplex is
excluded permanently rather than deferred.

## Usage

```ts
import { fbm2D, fbm3D, perlin1D, ridged2D, simplex2D, valueCubic2D } from '@pierre/ecs/modules/noise';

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

// Volumetric density for a cave system: the 3D sibling of the height field.
const density = fbm3D(x * 0.04, y * 0.04, z * 0.04, { seed: 1337, octaves: 5 });
```
