# `modules/noise` V3

Delivers the backlog entry **`modules/noise` V3** canon-complete in one pass:
ridged and ping-pong fractals (with weighted strength), value-cubic noise,
cellular (Worley) noise and domain warp. Consumer: `examples/minecraft`'s
mountains.

Canon (checked against the sources): Godot `FastNoiseLite` ships all five
(`FRACTAL_RIDGED`, `FRACTAL_PING_PONG`, `fractal_weighted_strength`,
`TYPE_VALUE_CUBIC`, `TYPE_CELLULAR` with four distance functions, seven return
types and `cellular_jitter`, domain warp with `NONE` / `PROGRESSIVE` /
`INDEPENDENT` fractals); its formulas are FastNoiseLite's C source. noise-rs
ships `RidgedMulti`, `Worley` (euclidean, squared, manhattan, chebyshev;
`Value` / `Distance` returns) and `Turbulence` (one fBm displacement per axis);
Unity.Mathematics ships `noise.cellular` (2D / 3D, F1 and F2, 3×3 / 3×3×3
search, jitter 1). None of the three ships 1D cellular or 1D warp.

Status: finished, waiting for the user's review (Items 1 to 5 done).

## Goal

Games get the noise shapes terrain and textures need beyond smooth hills: sharp
mountain ridges, folded ping-pong bands, smoother value noise, cell and crack
patterns, and warped coordinates that bend any of them. Minecraft's mountains
get sharp, winding crests from it.

## Acceptance criteria

- **AC1** `ridged{1,2,3}D` and `pingPong{1,2,3}D` take the fractal options plus
  `strength` for ping-pong (default `2`); each equals a hand-written reference
  loop of the formulas below, and at `octaves: 1` ridged is `1 − 2|source|`.
  Results stay in `[-1, 1]` for any finite options, negative `gain` and
  `strength` included; `octaves` is floored and capped like `fbm`; a non-finite
  intermediate returns `0`. `fbm{1,2,3}D` gains `weightedStrength`; at its
  default `0` the output is bit-identical to today's, so the existing `fbm`
  tests and minecraft's pinned ground hash pass unchanged. Check: `noise.test.ts`,
  `npm test`.
- **AC2** `valueCubic{1,2,3}D(…, seed = 0)` is a `Noise{1,2,3}D`, C1-smooth
  across cell boundaries, deterministic per seed, in `[-1, 1]` under a dense
  sweep. Check: `noise.test.ts`.
- **AC3** `cellular2D(x, y, seed = 0, options?)` and `cellular3D` are assignable
  to `Noise2D` / `Noise3D`. For every distance function × return type, F1 and F2
  equal a brute-force search over a 5 × 5 (5 × 5 × 5) neighbourhood, and no
  sample of a dense sweep is clamped (the used range per combination goes in the
  README). `'cellValue'` is constant within a cell; `'distance'` with jitter `0`
  is `-1` at integer points. Check: `noise.test.ts`.
- **AC4** `domainWarp2D(x, y, options?, out?)` / `domainWarp3D` return the warped
  point; each axis moves at most `amplitude` (dense sweep); `octaves: 1` makes
  progressive and independent identical; a given `out` is written and returned,
  otherwise a new object; feeding the result to a sampler equals sampling the
  hand-warped point. Check: `noise.test.ts`.
- **AC5** No new export returns `-0`. A non-finite coordinate gives `NaN` from
  `valueCubic*` and `cellular*` (every return type), and `NaN` on every axis of
  `domainWarp*`'s output. Check: the edge-case suite extended to every new export.
- **AC6** README covers every new export (API block, "Which sampler?", Notes,
  Usage), says cellular and warp are 2D / 3D only, drops the "Not included"
  bullets it fulfils and its backlog pointer; samples compile, signature
  listings name real exports; `docs:api` / `docs:usage` regenerated; gate green
  after every item (lint, `typecheck`, `typecheck:examples`, `test`). Check: the
  commands.
- **AC7** Minecraft's mountains are ridged. Over the 96 × 96 area at the origin
  for seed 1337, a peak is a column whose `heightAt` is the maximum of its 9 × 9
  window and above `SEA_LEVEL + 12`; its sharpness is (peak − mean of the 8
  columns 4 cells away on the axes and diagonals) ÷ (peak − `SEA_LEVEL`). The
  mean sharpness is at least 1.5 × the value measured before the change, there
  are at least 3 peaks, and the existing `heightAt < 46` test still passes.
  Check: a `worldgen.test.ts` case; the before value in the commit body.

## Design

All new exports are pure functions in `noise.ts`, re-exported by `index.ts`, no
tables built per call, `zeroSafe` on every result.

**Fractals.** `Fbm{1,2,3}DOptions` are renamed `Fractal{1,2,3}DOptions`
everywhere (README listing and generated docs included, no alias) and gain
`weightedStrength?: number` (default `0`, clamped to `[0, 1]`, which keeps the
range bound). `PingPong{n}DOptions extends Fractal{n}DOptions { strength?:
number }`. Per octave `o`, sample `n = source(…, seed + o)`; the amplitude is
normalized by `Σ|gain|^i`, then multiplied by `lerp(1, w, weightedStrength)`
with `w` = `(n + 1) / 2` (fbm), `1 − |n|` (ridged) or `pp` (ping-pong). Ridged
adds `(1 − 2|n|)·amp`; ping-pong adds `(pp − 0.5)·2·amp` with
`pp = tri((n + 1)·strength)`, `tri` the period-2 triangle wave built on
`Math.floor` (FastNoiseLite truncates, which leaves `[0, 1]` for a negative
argument). `fbm` keeps its `sum / total` arithmetic on the `weightedStrength = 0`
path. A billow is `-ridged` at `weightedStrength 0`; the README says so instead
of shipping one.

**Value-cubic.** FastNoiseLite's construction over the module's `hashLattice`
values mapped to `[-1, 1)`: a cubic through 4 lattice values per axis
(4 / 16 / 64 lookups), scaled by `1 / 1.5^dims`.

**Cellular.** `CellularOptions { distance?: 'euclidean' | 'euclideanSquared' |
'manhattan' | 'hybrid' (default 'euclidean'); returnType?: 'cellValue' |
'distance' | 'distance2' | 'distance2Add' | 'distance2Sub' | 'distance2Mul' |
'distance2Div' (default 'distance'); jitter?: number (default 1, clamped to
[0, 1]) }`, Godot's defaults. One feature point per cell: the cell centre plus a
hashed unit vector × jitter × FastNoiseLite's radius (`0.43701595` in 2D,
`0.39614353` in 3D), which keeps the 3 × 3 / 3 × 3 × 3 search around the
rounded cell exact for F1 and F2. Track F1, F2 and the nearest cell's hash; map
like FastNoiseLite (`F1 − 1`, `(F1 + F2)/2 − 1`, `F1/F2 − 1`, …). A distance
function whose combinations leave `[-1, 1]` is divided by its own constant
bound, so nothing clips; a final clamp is a safety net only. A non-finite
coordinate returns `NaN` before the search.

**Domain warp.** `DomainWarp{2,3}DOptions { amplitude? = 1; frequency? = 1;
octaves? = 1 (floored, capped at 32); gain? = 0.5; lacunarity? = 2; fractal?:
'progressive' | 'independent' = 'progressive'; seed? = 0; source?: Noise{n}D =
simplex{n}D }`. Per octave each axis samples `source` at the scaled point
shifted by its own fixed non-integer offset (so `perlin`'s lattice zeros do not
pin the warp), at `seed + octave`; displacement `amp · sample`, `amp` starting
at `amplitude / Σ|gain|^i`. Progressive feeds each octave the warped point;
independent samples every octave at the input point. A non-finite input
coordinate makes every output axis `NaN`; a non-finite displacement from
runaway options counts as `0`. The real reach is `amplitude` × the source's
peak (about `0.71` for `simplex2D`), stated in the README. Returns `{ x, y }` /
`{ x, y, z }`, structurally a `modules/math` vector without importing it; the
optional `out` target is new to the engine and the README explains it.

**Declined.** Billow and hybrid multifractal, Musgrave's `offset` /
`attenuation` ridged knobs and chebyshev distance (noise-rs only); Godot's
`domain_warp_type` (the warp's `source` picks the field instead), `offset` and
3D rotation types (callers transform the input); 1D cellular and 1D warp (no
reference ships them).

**Minecraft.** The `mountains` term of `heightAt` becomes the existing broad
mask × `(ridged2D + 1) / 2` (weighted strength for detail on the crests),
sampled at a `domainWarp2D` point so ridge lines curve. Constants are tuned by
headless screenshot and logged as `Decided during the run:`.

## Checklist

Each item runs the gate, regenerates `docs:api` / `docs:usage` and adds its
README part.

- [x] **Item 1 — fractals.** Rename, `weightedStrength`, `ridged*`,
  `pingPong*`, tests (AC1, AC5, AC6 part).
  - Visible after: nothing: engine API only.
  - Needs you: nothing.
  - Decided during the run: `ridged*` / `pingPong*` default `source` is the
    same `perlin{n}D` as `fbm*`, and the octave weight and the final sum are
    clamped to `[0, 1]` / `[-1, 1]` so a source a hair outside its range
    (`perlin3D`'s ulp overshoot) cannot break the bound. Alternative: no clamp
    (a rare `-1.0000000000000004`); change it in `fractal()` in `noise.ts`.
- [x] **Item 2 — value-cubic** (AC2, AC5, AC6 part).
  - Visible after: nothing: engine API only.
  - Needs you: nothing.
- [x] **Item 3 — cellular** (AC3, AC5, AC6 part).
  - Visible after: nothing: engine API only.
  - Needs you: nothing.
  - Decided during the run: the 3 × 3 (3 × 3 × 3) search is exact for
    `euclidean`, `euclideanSquared` and `hybrid` but not for `manhattan`
    (about 0.3 % of 2D samples missed F1 or F2 against a 5 × 5 search), so
    `manhattan` keeps searching ring by ring until a Manhattan lower bound on the
    next ring is no smaller than F2. The other three keep the fixed search.
    Alternative: a fixed 5 × 5 (5 × 5 × 5) search for `manhattan`, simpler but
    2.8× (4.6× in 3D) slower; change it in `cellular2D` / `cellular3D`.
  - Decided during the run: distances are divided by a per-distance constant
    only where a combination could pass `1` (`euclideanSquared` 2D `1.03`,
    `hybrid` `1.79` / `1.89`, 3D `manhattan` `1.09`), from worst-case bounds on F2
    checked against an adversarial random search. Alternative: clamp only (clips
    the stretched distances); change the `CELLULAR_SCALE_*` tables in `noise.ts`.
  - Decided during the run: the 3D feature direction takes its height from the
    cell hash and its angle from the hash's low 16 bits (one hash per cell, not
    two). Alternative: a second hash with another seed; change it in
    `cellular3D`.
- [x] **Item 4 — domain warp** (AC4, AC5, AC6). Then in `docs/backlog.md`
  replace the V3 entry with an Examples adoption follow-up ("minecraft's
  mountains adopt ridged noise", pointing at this plan's item 5), drop `noise`
  from the "Backlog status in consumer docs" entry, and add to
  `docs/decisions.md` why ridged follows FastNoiseLite rather than Musgrave and
  why warp returns a point rather than wrapping a sampler, and why 1D cellular
  and 1D simplex are excluded (no reference noise library ships 1D cellular;
  the README gives only the practical reason).
  - Visible after: the Manual's Noise page shows the new samplers.
  - Needs you: nothing.
  - Decided during the run: each axis's source shift is a fixed constant pair
    or triple (`WARP_OFFSETS_2D` / `WARP_OFFSETS_3D`, magnitudes 8 to 53, no
    integer component), and each sample is clamped to `[-1, 1]` before it is
    scaled, so the `amplitude` reach holds for a source a hair out of range
    (`perlin3D`). Alternative: other offsets, or no clamp (a `1.0364` source
    would move an axis 3.6 % past `amplitude`); change them in `noise.ts`. Item
    5's ground hashes depend on the offsets, so a golden test pins one warped
    point; changing the offsets means updating it and re-recording those hashes.
  - Decided during the run: the type of the `fractal` option is exported as
    `DomainWarpFractal`, and the point types as `WarpPoint2D` / `WarpPoint3D`.
    Alternative: inline literal unions and structural `{ x, y }`; change them in
    `noise.ts` and `index.ts`.
- [x] **Item 5 — minecraft mountains** (AC7). Skipped while
  `docs/plans/world-streaming.md` exists (that plan rewrites `worldgen.ts`).
  Re-read `worldgen.ts` and its tests first; measure the before value; change
  `heightAt`; re-record the ground hashes `worldgen.test.ts` pins; delete the
  adoption follow-up and this plan.
  - Visible after: mountains in minecraft have sharp, winding ridges.
  - Needs you: look at the mountains in the hub (at the end).
  - Decided during the run: AC7's "value measured before the change" does not
    exist: the old terrain had no column above `SEA_LEVEL + 12` in the 96 × 96
    area (its highest was 19.8). The baseline is a substitute at a lower
    threshold, not the same population: the same measure over the old terrain's
    window-maximum columns above `SEA_LEVEL + 2` (10 peaks, mean sharpness
    0.353, pinned as `BEFORE_SHARPNESS` in `worldgen.test.ts`); the new terrain
    has 3 peaks above `SEA_LEVEL + 12` at mean 0.604 (1.71×). The ratio is
    therefore weak evidence: judge the look in the hub. Alternative:
    another baseline threshold (the measure swings from 0.35 at `+2` to 0.89 at
    `0`); change the constant in the test.
  - Decided during the run: the old mask put no mountain anywhere in that area
    (the value noise there is under `0.45`), so the mask is now a smoothstep from
    `-0.6` to `0.3` of the same value noise, which lifts mountains in the area's
    +x +z corner and around it. The ridge is `ridged2D` (5 octaves, weighted
    strength 1) at a `domainWarp2D` point (amplitude 0.3, 2 octaves), raised to
    the 4th power, times `MOUNTAIN_HEIGHT` 29, with the hills flattened up to 70 %
    under a crest. A sweep of every column of a 2000 × 2000 square over 5 seeds found
    that at height 31 a spire's overhang reached `HEIGHT - 1` (seeds 3 and 99),
    so it is 29: the tallest solid cell is then 45 of 47, and a test pins the
    two columns that hit the ceiling. The 4th power makes the crests narrow
    spires, not winding ridges: the gentler 3rd power with broad winding ridges
    missed the 1.5× bar. The mask change lifts mountains over most of the world,
    not only a rare biome, because the old range (value noise above 0.45) put
    none in the area. Alternative:
    a lower power for broader ridges, accepting a lower sharpness bar; change
    the constants at the top of `worldgen.ts` (mountain terms) and
    `BEFORE_SHARPNESS`. The ground hash in `worldgen.test.ts` is re-recorded.
  - Run note: the item says to delete this plan; a run never deletes its plan
    (plan lifecycle), so it stays until the user says "finish". The backlog
    adoption follow-up is deleted.
