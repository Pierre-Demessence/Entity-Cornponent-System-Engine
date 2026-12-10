import type { CellularDistance, CellularOptions, CellularReturnType, Noise1D, Noise2D, Noise3D } from './noise';

import { describe, expect, it } from 'vitest';

import {
  cellular2D,
  cellular3D,
  fbm1D,
  fbm2D,
  fbm3D,
  perlin1D,
  perlin2D,
  perlin3D,
  pingPong1D,
  pingPong2D,
  pingPong3D,
  ridged1D,
  ridged2D,
  ridged3D,
  simplex2D,
  simplex3D,
  valueCubic1D,
  valueCubic2D,
  valueCubic3D,
  valueNoise1D,
  valueNoise2D,
  valueNoise3D,
} from './noise';

/**
 * The sampler tables are typed with the module's own exported types, so a
 * signature change in `noise.ts` breaks this file at compile time. fBm takes an
 * options object, so it is wrapped to share the sampler contracts.
 */
const SAMPLERS_1D: Array<[string, Noise1D]> = [
  ['valueNoise1D', valueNoise1D],
  ['valueCubic1D', valueCubic1D],
  ['perlin1D', perlin1D],
  ['fbm1D', (x, seed) => fbm1D(x, { seed })],
  ['ridged1D', (x, seed) => ridged1D(x, { seed })],
  ['pingPong1D', (x, seed) => pingPong1D(x, { seed })],
];

const SAMPLERS_2D: Array<[string, Noise2D]> = [
  ['valueNoise2D', valueNoise2D],
  ['valueCubic2D', valueCubic2D],
  ['perlin2D', perlin2D],
  ['simplex2D', simplex2D],
  ['cellular2D', cellular2D],
  ['fbm2D', (x, y, seed) => fbm2D(x, y, { seed })],
  ['ridged2D', (x, y, seed) => ridged2D(x, y, { seed })],
  ['pingPong2D', (x, y, seed) => pingPong2D(x, y, { seed })],
];

const SAMPLERS_3D: Array<[string, Noise3D]> = [
  ['valueNoise3D', valueNoise3D],
  ['valueCubic3D', valueCubic3D],
  ['perlin3D', perlin3D],
  ['simplex3D', simplex3D],
  ['cellular3D', cellular3D],
  ['fbm3D', (x, y, z, seed) => fbm3D(x, y, z, { seed })],
  ['ridged3D', (x, y, z, seed) => ridged3D(x, y, z, { seed })],
  ['pingPong3D', (x, y, z, seed) => pingPong3D(x, y, z, { seed })],
];

/**
 * Samplers that do not fill the range by design: ridged is mostly crests (its
 * -1 needs the source at ±1), and 1D ping-pong's four octaves rarely align
 * over its sweep. Ridged gets its own range check below. `valueCubic3D` divides
 * by the worst-case `1.5³` overshoot, which a hashed field essentially never
 * reaches (about `±0.5` under dense sampling); it has a check of its own too.
 * `cellular`'s default `distance − 1` spans `[-1, ~0.1]`, so it never reaches the
 * upper half; its brute-force check covers it.
 */
const NARROW_RANGE = /^(?:ridged|pingPong1D|valueCubic3D|cellular)/;

const CELLS_1D = 64;
const CELLS_2D = 8;
const STEPS_PER_CELL = 16;

/**
 * A 3D sweep is cubic, so it gets its own cell/step pair: `8 x 8` covers eight
 * cells per axis at 262k samples, where the 2D pair costs 16k. Span matters
 * more than resolution here — a peak has to land in *some* cell, not be
 * resolved inside one.
 */
const CELLS_3D = 8;
const STEPS_PER_CELL_3D = 8;

/**
 * Sample one point per step across `cells` unit lattice cells.
 *
 * The 1D sweep spans many cells on purpose: `perlin1D`'s peak needs a cell
 * whose two gradients point opposite ways, which is a coin flip per cell —
 * a short sweep can miss it entirely and understate the range.
 */
function sweep1D(fn: Noise1D, cells = CELLS_1D, perCell = STEPS_PER_CELL): number[] {
  const out: number[] = [];
  const samples = cells * perCell;
  for (let i = 0; i < samples; i++)
    out.push(fn(i / perCell, 0));
  return out;
}

function sweep2D(fn: Noise2D, cells = CELLS_2D): number[] {
  const out: number[] = [];
  const n = cells * STEPS_PER_CELL;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++)
      out.push(fn(i / STEPS_PER_CELL, j / STEPS_PER_CELL, 0));
  }
  return out;
}

function sweep3D(fn: Noise3D, cells = CELLS_3D): number[] {
  const out: number[] = [];
  const n = cells * STEPS_PER_CELL_3D;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < n; k++)
        out.push(fn(i / STEPS_PER_CELL_3D, j / STEPS_PER_CELL_3D, k / STEPS_PER_CELL_3D, 0));
    }
  }
  return out;
}

function minMax(values: number[]): { max: number; min: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min)
      min = v;
    if (v > max)
      max = v;
  }
  return { max, min };
}

describe('coherent-noise contracts (all samplers)', () => {
  it.each(SAMPLERS_1D)('%s stays within [-1, 1]', (_name, fn) => {
    for (const v of sweep1D(fn)) {
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it.each(SAMPLERS_2D)('%s stays within [-1, 1]', (_name, fn) => {
    for (const v of sweep2D(fn)) {
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it.each(SAMPLERS_1D.filter(([name]) => !NARROW_RANGE.test(name)))('%s uses most of the range, not a narrow band', (_name, fn) => {
    const { max, min } = minMax(sweep1D(fn));
    expect(max).toBeGreaterThan(0.5);
    expect(min).toBeLessThan(-0.5);
  });

  it.each(SAMPLERS_2D.filter(([name]) => !NARROW_RANGE.test(name)))('%s uses most of the range, not a narrow band', (_name, fn) => {
    const { max, min } = minMax(sweep2D(fn));
    expect(max).toBeGreaterThan(0.5);
    expect(min).toBeLessThan(-0.5);
  });

  it.each(SAMPLERS_1D)('%s is pure — repeat calls agree', (_name, fn) => {
    for (const x of [0.3, 1.7, 12.25, -4.5])
      expect(fn(x, 9)).toBe(fn(x, 9));
  });

  it.each(SAMPLERS_2D)('%s is pure — repeat calls agree', (_name, fn) => {
    for (const [x, y] of [[0.3, 4.1], [1.7, 0.9], [12.25, -3.5], [-4.5, 2.5]] as const)
      expect(fn(x, y, 9)).toBe(fn(x, y, 9));
  });

  it.each(SAMPLERS_1D)('%s varies with the seed', (_name, fn) => {
    const a = sweep1D((x, _s) => fn(x, 1));
    const b = sweep1D((x, _s) => fn(x, 2));
    expect(a).not.toEqual(b);
  });

  it.each(SAMPLERS_2D)('%s varies with the seed', (_name, fn) => {
    const a = sweep2D((x, y, _s) => fn(x, y, 1));
    const b = sweep2D((x, y, _s) => fn(x, y, 2));
    expect(a).not.toEqual(b);
  });

  it.each(SAMPLERS_1D)('%s is continuous — a tiny step moves the value a little', (_name, fn) => {
    for (const x of [0.5, 3.25, 8.75]) {
      const delta = Math.abs(fn(x + 1e-3, 5) - fn(x, 5));
      expect(delta).toBeLessThan(0.05);
    }
  });

  it.each(SAMPLERS_2D)('%s is continuous — a tiny step moves the value a little', (_name, fn) => {
    for (const [x, y] of [[0.5, 2.25], [3.25, 0.75], [8.75, 4.5]] as const) {
      const delta = Math.abs(fn(x + 1e-3, y + 1e-3, 5) - fn(x, y, 5));
      expect(delta).toBeLessThan(0.05);
    }
  });

  it.each(SAMPLERS_3D)('%s stays within [-1, 1]', (_name, fn) => {
    // Folded through `minMax` rather than asserting per sample: a 3D sweep is
    // 262k values, and 2M `expect` calls cost more than the sampling does.
    // The tolerance absorbs `perlin3D`'s ulp-level overshoot at aligned cell
    // centres (see its doc), which a sweep over more cells can land on.
    const { max, min } = minMax(sweep3D(fn));
    expect(min).toBeGreaterThanOrEqual(-1 - 1e-12);
    expect(max).toBeLessThanOrEqual(1 + 1e-12);
  });

  it.each(SAMPLERS_3D.filter(([name]) => !NARROW_RANGE.test(name)))('%s uses most of the range, not a narrow band', (_name, fn) => {
    const { max, min } = minMax(sweep3D(fn));
    expect(max).toBeGreaterThan(0.5);
    expect(min).toBeLessThan(-0.5);
  });

  it.each(SAMPLERS_3D)('%s is pure — repeat calls agree', (_name, fn) => {
    for (const [x, y, z] of [[0.3, 4.1, 2.5], [1.7, 0.9, 3.3], [12.25, -3.5, 0.75], [-4.5, 2.5, 6.5]] as const)
      expect(fn(x, y, z, 9)).toBe(fn(x, y, z, 9));
  });

  it.each(SAMPLERS_3D)('%s varies with the seed', (_name, fn) => {
    // A coarse sweep on purpose: any seed change alters the whole field, and
    // comparing two 3D sweeps at full resolution is the slowest thing here.
    const a = sweep3D((x, y, z, _s) => fn(x, y, z, 1), 3);
    const b = sweep3D((x, y, z, _s) => fn(x, y, z, 2), 3);
    expect(a).not.toEqual(b);
  });

  it.each(SAMPLERS_3D)('%s is continuous — a tiny step moves the value a little', (_name, fn) => {
    for (const [x, y, z] of [[0.5, 2.25, 1.75], [3.25, 0.75, 8.5], [8.75, 4.5, 0.25]] as const) {
      const delta = Math.abs(fn(x + 1e-3, y + 1e-3, z + 1e-3, 5) - fn(x, y, z, 5));
      expect(delta).toBeLessThan(0.05);
    }
  });
});

describe('valueNoise1D', () => {
  it('interpolates lattice values instead of crossing zero at every integer', () => {
    const lattice = [3, 4, 5, 6].map(i => valueNoise1D(i, 7));
    expect(lattice.some(v => Math.abs(v) > 0.05)).toBe(true);
  });

  it('is smooth across a cell boundary', () => {
    const before = valueNoise1D(2 - 1e-6, 3);
    const after = valueNoise1D(2 + 1e-6, 3);
    expect(Math.abs(after - before)).toBeLessThan(1e-4);
  });
});

describe('valueNoise2D', () => {
  it('is smooth across a cell boundary on both axes', () => {
    const before = valueNoise2D(3 - 1e-6, 4 - 1e-6, 2);
    const after = valueNoise2D(3 + 1e-6, 4 + 1e-6, 2);
    expect(Math.abs(after - before)).toBeLessThan(1e-4);
  });
});

describe('valueNoise3D', () => {
  it('is smooth across a cell boundary on all three axes', () => {
    const before = valueNoise3D(3 - 1e-6, 4 - 1e-6, 5 - 1e-6, 2);
    const after = valueNoise3D(3 + 1e-6, 4 + 1e-6, 5 + 1e-6, 2);
    expect(Math.abs(after - before)).toBeLessThan(1e-4);
  });
});

/**
 * A Hermite-form reference for `valueCubic*`, built differently from the
 * implementation (basis functions, tangents `c − a` and `d − b`, explicit
 * per-axis weights) over lattice values read through `valueNoise*` at integer
 * points, where the fade is the identity.
 */
function hermite(a: number, b: number, c: number, d: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * b
    + (t3 - 2 * t2 + t) * (c - a)
    + (-2 * t3 + 3 * t2) * c
    + (t3 - t2) * (d - b);
}

const OFFSETS = [-1, 0, 1, 2] as const;

describe('valueCubic', () => {
  it('equals the Hermite reference over the 4-point lattice neighbourhood', () => {
    const seed = 5;
    for (const x of [0.25, 3.7, -2.4, 11.5]) {
      const xi = Math.floor(x);
      const row = OFFSETS.map(o => valueNoise1D(xi + o, seed));
      expect(valueCubic1D(x, seed)).toBeCloseTo(hermite(row[0]!, row[1]!, row[2]!, row[3]!, x - xi) / 1.5, 12);
    }

    for (const [x, y] of [[0.25, 0.75], [3.7, -1.2], [-2.4, 5.5], [8.1, 8.9]] as const) {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const rows = OFFSETS.map((oy) => {
        const v = OFFSETS.map(ox => valueNoise2D(xi + ox, yi + oy, seed));
        return hermite(v[0]!, v[1]!, v[2]!, v[3]!, x - xi);
      });
      const expected = hermite(rows[0]!, rows[1]!, rows[2]!, rows[3]!, y - yi) / 2.25;
      expect(valueCubic2D(x, y, seed)).toBeCloseTo(expected, 12);
    }

    for (const [x, y, z] of [[0.25, 0.75, 0.5], [3.7, -1.2, 2.2], [-2.4, 5.5, -0.9]] as const) {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const zi = Math.floor(z);
      const slices = OFFSETS.map((oz) => {
        const rows = OFFSETS.map((oy) => {
          const v = OFFSETS.map(ox => valueNoise3D(xi + ox, yi + oy, zi + oz, seed));
          return hermite(v[0]!, v[1]!, v[2]!, v[3]!, x - xi);
        });
        return hermite(rows[0]!, rows[1]!, rows[2]!, rows[3]!, y - yi);
      });
      const expected = hermite(slices[0]!, slices[1]!, slices[2]!, slices[3]!, z - zi) / 3.375;
      expect(valueCubic3D(x, y, z, seed)).toBeCloseTo(expected, 12);
    }
  });

  it('is the lattice value over 1.5 per axis at integer coordinates', () => {
    for (let i = -3; i <= 5; i++) {
      expect(valueCubic1D(i, 4)).toBeCloseTo(valueNoise1D(i, 4) / 1.5, 12);
      expect(valueCubic2D(i, i + 2, 4)).toBeCloseTo(valueNoise2D(i, i + 2, 4) / 2.25, 12);
      expect(valueCubic3D(i, i + 2, i - 1, 4)).toBeCloseTo(valueNoise3D(i, i + 2, i - 1, 4) / 3.375, 12);
    }
  });

  it('is C1 across cell boundaries: the slope matches from both sides', () => {
    const h = 1e-4;
    // One-sided differences straddling the boundary, each over a span of `h`.
    const slope = (f: (t: number) => number): [number, number] => [
      (f(0) - f(-h)) / h,
      (f(h) - f(0)) / h,
    ];
    const checks: Array<(t: number) => number> = [
      t => valueCubic1D(3 + t, 2),
      t => valueCubic2D(3 + t, 4.3, 2),
      t => valueCubic2D(5.6, 4 + t, 2),
      t => valueCubic3D(3 + t, 4.3, 1.7, 2),
      t => valueCubic3D(5.6, 4 + t, 1.7, 2),
      t => valueCubic3D(5.6, 4.3, 2 + t, 2),
    ];
    for (const f of checks) {
      const [left, right] = slope(f);
      expect(Math.abs(left - right)).toBeLessThan(1e-2);
    }
  });

  it.each([
    ['valueCubic1D', (x: number) => valueCubic1D(x, 3)],
    ['valueCubic2D', (x: number) => valueCubic2D(x, x * 0.37, 3)],
    ['valueCubic3D', (x: number) => valueCubic3D(x, x * 0.37, x * 0.61, 3)],
  ])('%s stays in [-1, 1] along a dense line sweep', (_name, f) => {
    const { max, min } = minMax(Array.from({ length: 40000 }, (_, i) => f(i / 97)));
    expect(max).toBeLessThanOrEqual(1);
    expect(min).toBeGreaterThanOrEqual(-1);
  });

  it('the cubic overshoots the lattice values by at most 1.5 per axis', () => {
    // Justifies the divisor: every sign pattern of four values in [-1, 1].
    let peak = 0;
    for (let bits = 0; bits < 16; bits++) {
      const [a, b, c, d] = [0, 1, 2, 3].map(i => ((bits >> i) & 1) * 2 - 1);
      for (let i = 0; i <= 1000; i++)
        peak = Math.max(peak, Math.abs(hermite(a!, b!, c!, d!, i / 1000)));
    }
    expect(peak).toBeCloseTo(1.5, 10);
  });

  it('valueCubic1D stays in [-1, 1] on the cells with the most extreme neighbourhoods', () => {
    // Pick, among many seeds and cells, the four-value neighbourhoods whose
    // reference cubic peaks highest, then sample the implementation there.
    const candidates: Array<{ peak: number; seed: number; xi: number }> = [];
    for (let seed = 0; seed < 60; seed++) {
      for (let xi = 0; xi < 60; xi++) {
        const row = OFFSETS.map(o => valueNoise1D(xi + o, seed));
        let peak = 0;
        for (let i = 0; i <= 32; i++)
          peak = Math.max(peak, Math.abs(hermite(row[0]!, row[1]!, row[2]!, row[3]!, i / 32)));
        candidates.push({ peak, seed, xi });
      }
    }
    candidates.sort((p, q) => q.peak - p.peak);
    let worst = 0;
    for (const { seed, xi } of candidates.slice(0, 20)) {
      for (let i = 0; i <= 200; i++)
        worst = Math.max(worst, Math.abs(valueCubic1D(xi + i / 200, seed)));
    }
    expect(worst).toBeLessThanOrEqual(1);
    expect(worst).toBeGreaterThan(0.9);
  });

  it('valueCubic3D uses a usable part of the range', () => {
    const { max, min } = minMax(sweep3D(valueCubic3D));
    expect(max).toBeGreaterThan(0.3);
    expect(min).toBeLessThan(-0.3);
  });

  it('is deterministic per seed and differs between seeds', () => {
    expect(valueCubic2D(1.3, 2.7, 9)).toBe(valueCubic2D(1.3, 2.7, 9));
    expect(valueCubic2D(1.3, 2.7, 9)).not.toBe(valueCubic2D(1.3, 2.7, 10));
  });

  it('is assignable to the Noise1D, Noise2D and Noise3D sampler types', () => {
    const n1: Noise1D = valueCubic1D;
    const n2: Noise2D = valueCubic2D;
    const n3: Noise3D = valueCubic3D;
    expect([n1(0.5, 1), n2(0.5, 0.5, 1), n3(0.5, 0.5, 0.5, 1)].every(Number.isFinite)).toBe(true);
  });

  it('works as the source of a fractal', () => {
    const v = fbm2D(1.5, 2.5, { octaves: 3, source: valueCubic2D });
    expect(Math.abs(v)).toBeLessThanOrEqual(1);
    expect(v).not.toBe(0);
  });

  it.each([Infinity, -Infinity, Number.NaN])('returns NaN for a non-finite coordinate %s', (bad) => {
    expect(valueCubic1D(bad, 1)).toBeNaN();
    expect(valueCubic2D(bad, 0.5, 1)).toBeNaN();
    expect(valueCubic2D(0.5, bad, 1)).toBeNaN();
    expect(valueCubic3D(bad, 0.5, 0.5, 1)).toBeNaN();
    expect(valueCubic3D(0.5, bad, 0.5, 1)).toBeNaN();
    expect(valueCubic3D(0.5, 0.5, bad, 1)).toBeNaN();
  });

  it('never returns a signed zero', () => {
    // A float sweep rarely lands on an exact zero, so this guards the contract
    // (`zeroSafe` on every result) rather than proving it.
    for (let i = 0; i < 20000; i++) {
      const x = i / 211 - 40;
      expect(Object.is(valueCubic1D(x, 2), -0)).toBe(false);
      expect(Object.is(valueCubic2D(x, x / 3, 2), -0)).toBe(false);
      expect(Object.is(valueCubic3D(x, x / 3, x / 7, 2), -0)).toBe(false);
    }
  });
});

const CELLULAR_DISTANCES: CellularDistance[] = ['euclidean', 'euclideanSquared', 'hybrid', 'manhattan'];
const CELLULAR_RETURN_TYPES: CellularReturnType[] = [
  'cellValue',
  'distance',
  'distance2',
  'distance2Add',
  'distance2Div',
  'distance2Mul',
  'distance2Sub',
];

/** Feature-point radius per dimension at jitter 1 (FastNoiseLite's constants). */
const CELLULAR_RADIUS: Record<2 | 3, number> = { 2: 0.43701595, 3: 0.39614353 };

function cellularAt(dims: 2 | 3, p: readonly number[], seed: number, options: CellularOptions = {}): number {
  return dims === 2
    ? cellular2D(p[0]!, p[1]!, seed, options)
    : cellular3D(p[0]!, p[1]!, p[2]!, seed, options);
}

/**
 * A brute-force reference for `cellular*`. A cell's hash is read back through
 * the public `cellValue` at the cell's centre with jitter `0` (where the cell
 * is certainly the nearest), and its feature point rebuilt from that hash by the
 * documented construction: the centre plus a unit vector scaled by
 * `radius * jitter` (an angle in 2D; a height and an angle on the sphere in 3D,
 * the angle read from the hash's low 16 bits).
 */
function createCellularReference(dims: 2 | 3, seed: number, jitter: number) {
  const features = new Map<number, number[]>();
  const hashes = new Map<number, number>();
  const key = (cell: readonly number[]): number =>
    cell.reduce((acc, c) => acc * 256 + c + 64, 0);

  function hashOf(cell: readonly number[]): number {
    const k = key(cell);
    let h = hashes.get(k);
    if (h === undefined) {
      h = (cellularAt(dims, cell, seed, { jitter: 0, returnType: 'cellValue' }) + 1) / 2;
      hashes.set(k, h);
    }
    return h;
  }

  function featureOf(cell: readonly number[]): number[] {
    const k = key(cell);
    let f = features.get(k);
    if (f === undefined) {
      const h = hashOf(cell);
      const r = CELLULAR_RADIUS[dims] * jitter;
      if (dims === 2) {
        const angle = h * Math.PI * 2;
        f = [cell[0]! + Math.cos(angle) * r, cell[1]! + Math.sin(angle) * r];
      }
      else {
        const height = h * 2 - 1;
        const ring = Math.sqrt(1 - height * height) * r;
        const angle = ((h * 65536) % 1) * Math.PI * 2;
        f = [cell[0]! + Math.cos(angle) * ring, cell[1]! + Math.sin(angle) * ring, cell[2]! + height * r];
      }
      features.set(k, f);
    }
    return f;
  }

  function measure(distance: CellularDistance, feature: readonly number[], p: readonly number[]): number {
    let squared = 0;
    let manhattan = 0;
    for (let axis = 0; axis < dims; axis++) {
      const c = feature[axis]! - p[axis]!;
      squared += c * c;
      manhattan += Math.abs(c);
    }
    switch (distance) {
      case 'euclidean': return Math.sqrt(squared);
      case 'euclideanSquared': return squared;
      case 'hybrid': return manhattan + squared;
      case 'manhattan': return manhattan;
    }
  }

  /** F1, F2 and the nearest cell's hash over the `5^dims` cells around `p`. */
  function nearest(distance: CellularDistance, p: readonly number[]) {
    const base = p.map(c => Math.floor(c + 0.5) - 2);
    const total = 5 ** dims;
    const cell = [0, 0, 0].slice(0, dims);
    let f1 = Infinity;
    let f2 = Infinity;
    let nearestCell = 0;
    for (let n = 0; n < total; n++) {
      let rest = n;
      for (let axis = 0; axis < dims; axis++) {
        cell[axis] = base[axis]! + (rest % 5);
        rest = Math.floor(rest / 5);
      }
      const m = measure(distance, featureOf(cell), p);
      if (m < f1) {
        f2 = f1;
        f1 = m;
        nearestCell = n;
      }
      else if (m < f2) {
        f2 = m;
      }
    }
    // The nearest cell's hash, from its recorded index.
    let rest = nearestCell;
    for (let axis = 0; axis < dims; axis++) {
      cell[axis] = base[axis]! + (rest % 5);
      rest = Math.floor(rest / 5);
    }
    return { f1, f2, hash: hashOf(cell) };
  }

  return { nearest };
}

/** Sample points off the lattice's special positions, over `cells` cells per axis. */
function cellularSweep(dims: 2 | 3, cells: number, perCell: number): number[][] {
  const n = cells * perCell;
  const points: number[][] = [];
  const coord = (i: number): number => i / perCell - 0.5 + 0.0371;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (dims === 2) {
        points.push([coord(i), coord(j)]);
        continue;
      }
      for (let k = 0; k < n; k++)
        points.push([coord(i), coord(j), coord(k)]);
    }
  }
  return points;
}

describe('cellular', () => {
  const SWEEPS: Array<{ cells: number; dims: 2 | 3; jitters: number[]; perCell: number }> = [
    { cells: 10, dims: 2, jitters: [1, 0.5], perCell: 13 },
    { cells: 3, dims: 3, jitters: [1, 0.5], perCell: 10 },
  ];

  describe.each(SWEEPS.flatMap(sweep => CELLULAR_DISTANCES.map(distance => ({ ...sweep, distance }))))(
    '$dims D $distance',
    ({ cells, dims, distance, jitters, perCell }) => {
      it('f1 and f2 equal a brute-force search, with no sample clamped', () => {
        const seed = 7;
        const points = cellularSweep(dims, cells, perCell);
        for (const jitter of jitters) {
          const reference = createCellularReference(dims, seed, jitter);
          const refs = points.map(p => reference.nearest(distance, p));
          const sample = (p: number[], returnType: CellularReturnType): number =>
            cellularAt(dims, p, seed, { distance, jitter, returnType });

          // The divisor that keeps combinations in range is a per-distance
          // constant: recover it where F1 is large and check it everywhere.
          let widest = 0;
          for (let n = 0; n < points.length; n++) {
            if (refs[n]!.f1 > refs[widest]!.f1)
              widest = n;
          }
          const scale = refs[widest]!.f1 / (sample(points[widest]!, 'distance') + 1);
          expect(scale).toBeGreaterThanOrEqual(1 - 1e-9);
          if (distance === 'euclidean')
            expect(scale).toBeCloseTo(1, 9);

          let worstError = 0;
          let worstExpected = 0;
          for (let n = 0; n < points.length; n++) {
            const p = points[n]!;
            const d1 = refs[n]!.f1 / scale;
            const d2 = refs[n]!.f2 / scale;
            const expected: Record<CellularReturnType, number> = {
              cellValue: refs[n]!.hash * 2 - 1,
              distance: d1 - 1,
              distance2: d2 - 1,
              distance2Add: (d1 + d2) / 2 - 1,
              distance2Div: d1 / d2 - 1,
              distance2Mul: (d1 * d2) / 2 - 1,
              distance2Sub: d2 - d1 - 1,
            };
            for (const returnType of CELLULAR_RETURN_TYPES) {
              worstExpected = Math.max(worstExpected, Math.abs(expected[returnType]));
              worstError = Math.max(worstError, Math.abs(sample(p, returnType) - expected[returnType]));
            }
          }
          // An expected value outside the range would have been clamped.
          expect(worstExpected).toBeLessThanOrEqual(1);
          expect(worstError).toBeLessThan(1e-9);
        }
      });
    },
  );

  it.each([2, 3] as const)('%i D cellValue is constant within a cell', (dims) => {
    // With jitter 0 the cells are the unit squares / cubes around the integers.
    const seed = 3;
    const offsets = [-0.49, -0.2, 0, 0.13, 0.49];
    for (const centre of [[0, 0, 0], [3, -2, 5], [-4, 7, -1]]) {
      const expected = cellularAt(dims, centre, seed, { jitter: 0, returnType: 'cellValue' });
      for (const a of offsets) {
        for (const b of offsets) {
          const p = [centre[0]! + a, centre[1]! + b, centre[2]! + a * b].slice(0, dims);
          for (const distance of CELLULAR_DISTANCES) {
            expect(cellularAt(dims, p, seed, { distance, jitter: 0, returnType: 'cellValue' })).toBe(expected);
          }
        }
      }
    }
  });

  it.each([2, 3] as const)('%i D cellValue takes many distinct values and stays in [-1, 1)', (dims) => {
    const seen = new Set<number>();
    for (let i = 0; i < 12; i++) {
      for (let j = 0; j < 12; j++) {
        const v = cellularAt(dims, [i, j, i - j], 5, { returnType: 'cellValue' });
        expect(v).toBeGreaterThanOrEqual(-1);
        expect(v).toBeLessThan(1);
        seen.add(v);
      }
    }
    expect(seen.size).toBeGreaterThan(60);
  });

  it.each([2, 3] as const)('%i D distance with jitter 0 is -1 at integer points, for every distance', (dims) => {
    for (const distance of CELLULAR_DISTANCES) {
      for (let i = -3; i <= 3; i++)
        expect(cellularAt(dims, [i, i + 2, i - 1], 4, { distance, jitter: 0 })).toBe(-1);
    }
  });

  it.each([2, 3] as const)('%i D distance with jitter 0 is a regular grid: F2 is one cell away at integer points', (dims) => {
    expect(cellularAt(dims, [2, 5, 3], 1, { jitter: 0, returnType: 'distance2' })).toBeCloseTo(0, 12);
    expect(cellularAt(dims, [2, 5, 3], 1, { jitter: 0, returnType: 'distance2Add' })).toBeCloseTo(-0.5, 12);
  });

  it.each([2, 3] as const)('%i D clamps jitter to [0, 1]', (dims) => {
    const p = [1.37, -2.61, 0.83];
    const at = (jitter: number | undefined): number => cellularAt(dims, p, 2, { jitter });
    expect(at(5)).toBe(at(1));
    expect(at(Infinity)).toBe(at(1));
    expect(at(undefined)).toBe(at(1));
    expect(at(-1)).toBe(at(0));
    expect(at(Number.NaN)).toBe(at(0));
    expect(at(0.5)).not.toBe(at(1));
  });

  it('defaults to a euclidean distance at jitter 1 and seed 0', () => {
    expect(cellular2D(1.37, 2.61)).toBe(cellular2D(1.37, 2.61, 0, { distance: 'euclidean', jitter: 1, returnType: 'distance' }));
    expect(cellular3D(1.37, 2.61, -0.4)).toBe(cellular3D(1.37, 2.61, -0.4, 0, {}));
  });

  it('is deterministic per seed and differs between seeds', () => {
    expect(cellular2D(1.3, 2.7, 9)).toBe(cellular2D(1.3, 2.7, 9));
    expect(cellular2D(1.3, 2.7, 9)).not.toBe(cellular2D(1.3, 2.7, 10));
    expect(cellular3D(1.3, 2.7, 0.1, 9)).not.toBe(cellular3D(1.3, 2.7, 0.1, 10));
  });

  it('is assignable to the Noise2D and Noise3D sampler types', () => {
    const n2: Noise2D = cellular2D;
    const n3: Noise3D = cellular3D;
    expect([n2(0.5, 0.5, 1), n3(0.5, 0.5, 0.5, 1)].every(Number.isFinite)).toBe(true);
  });

  it('works as the source of a fractal', () => {
    const v = fbm2D(1.5, 2.5, { octaves: 3, source: cellular2D });
    expect(Math.abs(v)).toBeLessThanOrEqual(1);
    expect(v).not.toBe(0);
    expect(Math.abs(ridged3D(1.5, 2.5, 0.5, { octaves: 3, source: cellular3D }))).toBeLessThanOrEqual(1);
  });

  it.each([Infinity, -Infinity, Number.NaN])('returns NaN for a non-finite coordinate %s, whatever the return type', (bad) => {
    for (const returnType of CELLULAR_RETURN_TYPES) {
      expect(cellular2D(bad, 0.5, 1, { returnType })).toBeNaN();
      expect(cellular2D(0.5, bad, 1, { returnType })).toBeNaN();
      expect(cellular3D(bad, 0.5, 0.5, 1, { returnType })).toBeNaN();
      expect(cellular3D(0.5, bad, 0.5, 1, { returnType })).toBeNaN();
      expect(cellular3D(0.5, 0.5, bad, 1, { returnType })).toBeNaN();
    }
  });

  it('never returns a signed zero, for any distance or return type', () => {
    for (const distance of CELLULAR_DISTANCES) {
      for (const returnType of CELLULAR_RETURN_TYPES) {
        for (let i = 0; i < 400; i++) {
          const x = i / 7 - 20;
          // Integer points with jitter 0 land on exact zeros and ones.
          for (const jitter of [0, 1]) {
            expect(Object.is(cellular2D(x, x / 3, 2, { distance, jitter, returnType }), -0)).toBe(false);
            expect(Object.is(cellular3D(x, x / 3, x / 7, 2, { distance, jitter, returnType }), -0)).toBe(false);
          }
        }
        for (let i = -6; i <= 6; i++) {
          expect(Object.is(cellular2D(i, i + 1, 2, { distance, jitter: 0, returnType }), -0)).toBe(false);
          expect(Object.is(cellular3D(i, i + 1, i - 2, 2, { distance, jitter: 0, returnType }), -0)).toBe(false);
        }
      }
    }
  });

  it.each([2, 3] as const)('%i D stays finite and in range at very large coordinates, for every combination', (dims) => {
    for (const distance of CELLULAR_DISTANCES) {
      for (const returnType of CELLULAR_RETURN_TYPES) {
        for (const x of [2 ** 31, 2 ** 40, -(2 ** 31), 2 ** 60]) {
          const v = cellularAt(dims, [x, x + 0.5, x], 3, { distance, returnType });
          expect(Number.isFinite(v)).toBe(true);
          expect(Math.abs(v)).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});

describe('perlin1D', () => {
  it('is exactly 0 at every integer coordinate', () => {
    for (let i = -5; i <= 20; i++)
      expect(perlin1D(i, 42)).toBe(0);
  });

  it('is 0 at integer coordinates for every seed', () => {
    for (const seed of [0, 1, 999, -12])
      expect(perlin1D(7, seed)).toBe(0);
  });
});

describe('perlin2D', () => {
  it('is exactly 0 at every integer lattice point', () => {
    for (let i = -3; i <= 5; i++) {
      for (let j = -3; j <= 5; j++)
        expect(perlin2D(i, j, 11)).toBe(0);
    }
  });
});

describe('perlin3D', () => {
  it('is exactly 0 at every integer lattice point', () => {
    for (let i = -3; i <= 3; i++) {
      for (let j = -3; j <= 3; j++) {
        for (let k = -3; k <= 3; k++)
          expect(perlin3D(i, j, k, 11)).toBe(0);
      }
    }
  });
});

describe('simplex2D', () => {
  it('is finite across negative coordinates, where the skew goes negative', () => {
    for (const i of [0, 1, 2, 3]) {
      for (const j of [0, 1, 2, 3])
        expect(Number.isFinite(simplex2D(i - 6.5, j - 6.5, 4))).toBe(true);
    }
  });

  it('differs from perlin2D — it is a different lattice', () => {
    expect(simplex2D(1.3, 2.7, 0)).not.toBe(perlin2D(1.3, 2.7, 0));
  });

  it('uses the canonical scaling, whose practical peak is about 0.71', () => {
    // Pinned so an accidental rescale is caught: the value is documented as
    // using roughly 71% of the range.
    const { max, min } = minMax(sweep2D(simplex2D));
    expect(max).toBeGreaterThan(0.6);
    expect(max).toBeLessThan(0.75);
    expect(min).toBeLessThan(-0.6);
    expect(min).toBeGreaterThan(-0.75);
  });
});

describe('simplex3D', () => {
  it('is finite across negative coordinates, where the skew goes negative', () => {
    for (const i of [0, 1, 2, 3]) {
      for (const j of [0, 1, 2, 3]) {
        for (const k of [0, 1, 2, 3])
          expect(Number.isFinite(simplex3D(i - 6.5, j - 6.5, k - 6.5, 4))).toBe(true);
      }
    }
  });

  it('differs from perlin3D — it is a different lattice', () => {
    expect(simplex3D(1.3, 2.7, 0.9, 0)).not.toBe(perlin3D(1.3, 2.7, 0.9, 0));
  });

  it('uses the canonical scaling, whose practical peak is about 0.69', () => {
    // Pinned so an accidental rescale is caught: the value is documented as
    // using roughly 69% of the range.
    const { max, min } = minMax(sweep3D(simplex3D));
    expect(max).toBeGreaterThan(0.6);
    expect(max).toBeLessThan(0.75);
    expect(min).toBeLessThan(-0.6);
    expect(min).toBeGreaterThan(-0.75);
  });
});

describe('fbm1D', () => {
  it('matches its source exactly at one octave', () => {
    for (const x of [0.4, 2.6, 7.1]) {
      expect(fbm1D(x, { octaves: 1, seed: 3 })).toBeCloseTo(perlin1D(x, 3), 12);
      expect(fbm1D(x, { frequency: 4, octaves: 1, seed: 3 })).toBeCloseTo(perlin1D(x * 4, 3), 12);
    }
  });

  it('accepts a different base sampler', () => {
    expect(fbm1D(1.5, { octaves: 1, seed: 2, source: valueNoise1D }))
      .toBeCloseTo(valueNoise1D(1.5, 2), 12);
  });

  it('stays in range for many octaves at a low gain', () => {
    for (const v of sweep1D(x => fbm1D(x, { gain: 0.25, octaves: 8 })))
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('returns 0 for a non-positive octave count', () => {
    expect(fbm1D(3.5, { octaves: 0 })).toBe(0);
    expect(fbm1D(3.5, { octaves: -2 })).toBe(0);
  });

  it('floors a fractional octave count', () => {
    expect(fbm1D(3.5, { octaves: 1.9 })).toBe(fbm1D(3.5, { octaves: 1 }));
  });

  it('stays in range for a negative gain without collapsing to zero', () => {
    for (const gain of [-0.5, -0.9, -1]) {
      const values = sweep1D(x => fbm1D(x, { gain, octaves: 4 }));
      for (const v of values)
        expect(Math.abs(v)).toBeLessThanOrEqual(1);
      // A regression that clamped the result to 0 would still pass the bound.
      expect(values.some(v => Math.abs(v) > 0.1)).toBe(true);
    }
  });

  it('stays in range for an amplifying gain', () => {
    for (const v of sweep1D(x => fbm1D(x, { gain: 2, octaves: 4 })))
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });
});

describe('fbm2D', () => {
  it('matches its source exactly at one octave', () => {
    expect(fbm2D(2.25, 3.75, { octaves: 1, seed: 5 })).toBeCloseTo(perlin2D(2.25, 3.75, 5), 12);
  });

  it('scales the input by frequency', () => {
    expect(fbm2D(1, 2, { frequency: 3, octaves: 1, seed: 0 }))
      .toBeCloseTo(perlin2D(3, 6, 0), 12);
  });

  it('stays in range for many octaves at a steep lacunarity', () => {
    for (const v of sweep2D((x, y, _s) => fbm2D(x, y, { gain: 0.45, lacunarity: 2.5, octaves: 8 })))
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('returns 0 for a non-positive octave count', () => {
    expect(fbm2D(1, 2, { octaves: 0 })).toBe(0);
  });

  it('stays in range for a negative gain', () => {
    for (const v of sweep2D((x, y, _s) => fbm2D(x, y, { gain: -0.5, octaves: 4 })))
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('adds detail as octaves increase', () => {
    const coarse = sweep2D((x, y, _s) => fbm2D(x, y, { octaves: 1 }), 2);
    const detailed = sweep2D((x, y, _s) => fbm2D(x, y, { octaves: 6 }), 2);
    expect(detailed).not.toEqual(coarse);
  });
});

describe('fbm3D', () => {
  it('matches its source exactly at one octave', () => {
    expect(fbm3D(2.25, 3.75, 1.5, { octaves: 1, seed: 5 }))
      .toBeCloseTo(perlin3D(2.25, 3.75, 1.5, 5), 12);
  });

  it('scales every input by frequency', () => {
    expect(fbm3D(1, 2, 3, { frequency: 3, octaves: 1, seed: 0 }))
      .toBeCloseTo(perlin3D(3, 6, 9, 0), 12);
  });

  it('accepts a different base sampler', () => {
    expect(fbm3D(1.5, 2.5, 3.5, { octaves: 1, seed: 2, source: valueNoise3D }))
      .toBeCloseTo(valueNoise3D(1.5, 2.5, 3.5, 2), 12);
  });

  it('stays in range for many octaves at a steep lacunarity', () => {
    // Octaves multiply the sample count eightfold, so the 3D fBm range checks
    // take the cheap 2-cell sweep: this is a bound, not a peak hunt.
    for (const v of sweep3D((x, y, z, _s) => fbm3D(x, y, z, { gain: 0.45, lacunarity: 2.5, octaves: 8 }), 2))
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('returns 0 for a non-positive octave count', () => {
    expect(fbm3D(1, 2, 3, { octaves: 0 })).toBe(0);
  });

  it('stays in range for a negative gain', () => {
    for (const v of sweep3D((x, y, z, _s) => fbm3D(x, y, z, { gain: -0.5, octaves: 4 }), 2))
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('adds detail as octaves increase', () => {
    const coarse = sweep3D((x, y, z, _s) => fbm3D(x, y, z, { octaves: 1 }), 2);
    const detailed = sweep3D((x, y, z, _s) => fbm3D(x, y, z, { octaves: 6 }), 2);
    expect(detailed).not.toEqual(coarse);
  });
});

describe('fbm octave handling', () => {
  it.each([
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['NaN', Number.NaN],
    ['zero', 0],
    ['negative', -3],
  ])('returns 0 for a %s octave count instead of hanging', (_name, octaves) => {
    expect(fbm1D(1.5, { octaves })).toBe(0);
    expect(fbm2D(1.5, 2.5, { octaves })).toBe(0);
    expect(fbm3D(1.5, 2.5, 3.5, { octaves })).toBe(0);
  });

  it('caps the octave count at exactly 32', () => {
    // Non-dyadic coordinates on purpose: a dyadic `x` such as `9.5` lands on an
    // integer lattice point for every octave past the first, and `perlin` is
    // exactly `0` at integers — which would make these comparisons true for the
    // wrong reason.
    for (const x of [0.7, 3.3, 1.1]) {
      expect(fbm1D(x, { octaves: 10_000 })).toBe(fbm1D(x, { octaves: 32 }));
      expect(fbm2D(x, x, { octaves: 10_000 })).toBe(fbm2D(x, x, { octaves: 32 }));
      expect(fbm3D(x, x, x, { octaves: 10_000 })).toBe(fbm3D(x, x, x, { octaves: 32 }));
      // 32 is distinguishable from 31, so the cap is not lower than 32...
      expect(fbm1D(x, { octaves: 32 })).not.toBe(fbm1D(x, { octaves: 31 }));
      expect(fbm2D(x, x, { octaves: 32 })).not.toBe(fbm2D(x, x, { octaves: 31 }));
      expect(fbm3D(x, x, x, { octaves: 32 })).not.toBe(fbm3D(x, x, x, { octaves: 31 }));
      // ...and 33 is indistinguishable from 32, so it is not higher either.
      expect(fbm1D(x, { octaves: 33 })).toBe(fbm1D(x, { octaves: 32 }));
      expect(fbm3D(x, x, x, { octaves: 33 })).toBe(fbm3D(x, x, x, { octaves: 32 }));
    }
  });

  it.each([
    ['an amplifying gain', { gain: 1e12, octaves: 32 }, 0.7],
    ['a runaway lacunarity', { lacunarity: 1e300 }, 0.7],
    ['an infinite lacunarity', { lacunarity: Infinity }, 3.3],
    ['an infinite frequency', { frequency: Infinity }, 0.7],
    ['a NaN frequency', { frequency: Number.NaN }, 3.3],
    ['an overflowing coordinate', { octaves: 32 }, 1e300],
  ])('falls back to a safe value for %s instead of NaN', (_name, options, x) => {
    // Any non-finite intermediate — from options or from the coordinate itself
    // — must come back as the documented fallback value: finite, in range, and
    // not a silent NaN.
    for (const v of [
      fbm1D(x, options),
      fbm1D(Infinity, options),
      fbm2D(x, x, options),
      fbm3D(x, x, x, options),
      fbm3D(Infinity, Infinity, Infinity, options),
    ]) {
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      expect(v).toBe(0);
    }
  });

  it('offsets the seed per octave, so octaves are not copies of each other', () => {
    // With lacunarity 1 and gain -1, octave 2 samples the same coordinate as
    // octave 1 with the opposite amplitude. Without a per-octave seed offset
    // the two contributions would cancel to exactly 0 everywhere.
    const values = sweep1D(x => fbm1D(x, { gain: -1, lacunarity: 1, octaves: 2 }));
    expect(values.some(v => v !== 0)).toBe(true);
  });
});

describe('edge-case inputs', () => {
  it.each(SAMPLERS_1D)('%s stays in range for a negative or non-integer seed', (_name, fn) => {
    for (const seed of [-1, -9999, 0.5, 2.25]) {
      for (const x of [0.5, 4.25, 11.75])
        expect(Math.abs(fn(x, seed))).toBeLessThanOrEqual(1);
    }
  });

  it.each(SAMPLERS_2D)('%s stays in range for a negative or non-integer seed', (_name, fn) => {
    for (const seed of [-1, -9999, 0.5, 2.25]) {
      for (const x of [0.5, 4.25, 11.75])
        expect(Math.abs(fn(x, x, seed))).toBeLessThanOrEqual(1);
    }
  });

  it.each(SAMPLERS_3D)('%s stays in range for a negative or non-integer seed', (_name, fn) => {
    for (const seed of [-1, -9999, 0.5, 2.25]) {
      for (const x of [0.5, 4.25, 11.75])
        expect(Math.abs(fn(x, x, x, seed))).toBeLessThanOrEqual(1);
    }
  });

  it.each(SAMPLERS_1D)('%s is finite and bounded at very large coordinates', (_name, fn) => {
    // Past 2^31 `Math.imul` wraps, so this is where a naive hash breaks.
    for (const x of [2 ** 31, 2 ** 31 + 0.5, 2 ** 40, -(2 ** 31)]) {
      const v = fn(x, 3);
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    }
  });

  it.each(SAMPLERS_2D)('%s is finite and bounded at very large coordinates', (_name, fn) => {
    for (const x of [2 ** 31, 2 ** 40, -(2 ** 31)]) {
      const v = fn(x, x, 3);
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    }
  });

  it.each(SAMPLERS_3D)('%s is finite and bounded at very large coordinates', (_name, fn) => {
    for (const x of [2 ** 31, 2 ** 40, -(2 ** 31)]) {
      const v = fn(x, x, x, 3);
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    }
  });

  it('never returns a signed zero', () => {
    for (let i = -8; i <= 8; i++) {
      expect(Object.is(perlin1D(i, 42), 0)).toBe(true);
      expect(Object.is(perlin1D(i, 7), 0)).toBe(true);
      expect(Object.is(perlin2D(i, i, 13), 0)).toBe(true);
      expect(Object.is(perlin3D(i, i, i, 13), 0)).toBe(true);
      expect(Object.is(fbm1D(i, { octaves: 1, seed: 5 }), 0)).toBe(true);
    }
  });

  it('is not pinned to zero at integers for value noise or simplex', () => {
    const lattice2D = [[3, 3], [4, 7], [9, 2], [5, 5]] as const;
    expect(lattice2D.some(([i, j]) => valueNoise2D(i, j, 6) !== 0)).toBe(true);
    expect(lattice2D.some(([i, j]) => simplex2D(i, j, 6) !== 0)).toBe(true);
    const lattice3D = [[3, 3, 3], [4, 7, 2], [9, 2, 5], [5, 5, 8]] as const;
    expect(lattice3D.some(([i, j, k]) => valueNoise3D(i, j, k, 6) !== 0)).toBe(true);
    expect(lattice3D.some(([i, j, k]) => simplex3D(i, j, k, 6) !== 0)).toBe(true);
    expect([3, 4, 5, 6].some(i => valueNoise1D(i, 6) !== 0)).toBe(true);
  });

  it('makes valueNoise2D the y = 0 slice of valueNoise1D', () => {
    for (const x of [0.5, 2.25, 7.75, -3.5])
      expect(valueNoise2D(x, 0, 7)).toBe(valueNoise1D(x, 7));
  });

  it('makes valueNoise3D the z = 0 plane of valueNoise2D', () => {
    for (const x of [0.5, 2.25, 7.75, -3.5]) {
      for (const y of [0.25, 3.5, -1.75])
        expect(valueNoise3D(x, y, 0, 7)).toBe(valueNoise2D(x, y, 7));
    }
  });

  it.each([
    ['frequency 0', { frequency: 0 }],
    ['negative frequency', { frequency: -3 }],
    ['gain 0', { gain: 0 }],
    ['gain 1', { gain: 1 }],
    ['lacunarity below 1', { lacunarity: 0.5 }],
    ['lacunarity 1', { lacunarity: 1 }],
  ])('fbm stays in range for %s', (_name, options) => {
    for (const v of sweep1D(x => fbm1D(x, { octaves: 5, ...options })))
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    for (const v of sweep2D((x, y, _s) => fbm2D(x, y, { octaves: 5, ...options })))
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    for (const v of sweep3D((x, y, z, _s) => fbm3D(x, y, z, { octaves: 5, ...options }), 2))
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('fbm stays in range across negative coordinates', () => {
    for (const i of [0, 1, 2, 3]) {
      for (const j of [0, 1, 2, 3]) {
        const v = fbm2D(i - 8.5, j - 8.5, { octaves: 6, seed: -4 });
        expect(Math.abs(v)).toBeLessThanOrEqual(1);
        const v3 = fbm3D(i - 8.5, j - 8.5, i - j - 3.5, { octaves: 6, seed: -4 });
        expect(Math.abs(v3)).toBeLessThanOrEqual(1);
      }
    }
    for (const v of sweep1D(x => fbm1D(x - 50, { octaves: 6, seed: -4 })))
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });
});

/** Options a fractal accepts, dimension-free, for the reference loop below. */
interface ReferenceOptions {
  frequency?: number;
  gain?: number;
  lacunarity?: number;
  octaves?: number;
  seed?: number;
  strength?: number;
  weightedStrength?: number;
}

/**
 * A hand-written reference loop of the fractal formulas, built differently from
 * the implementation on purpose: amplitudes come from `gain ** i`, the weight
 * from a clamped `lerp`, the triangle wave from a modulo.
 */
function referenceFractal(
  kind: 'fbm' | 'pingPong' | 'ridged',
  sample: (freq: number, seed: number) => number,
  options: ReferenceOptions = {},
): number {
  const {
    frequency = 1,
    gain = 0.5,
    lacunarity = 2,
    octaves = 4,
    seed = 0,
    strength = 2,
    weightedStrength = 0,
  } = options;
  const w = Math.min(Math.max(weightedStrength, 0), 1);
  let total = 0;
  for (let i = 0; i < octaves; i++)
    total += Math.abs(gain) ** i;
  let amplitude = 1 / total;
  let sum = 0;
  for (let i = 0; i < octaves; i++) {
    const n = sample(frequency * lacunarity ** i, seed + i);
    let term: number;
    let weight: number;
    if (kind === 'ridged') {
      term = 1 - 2 * Math.abs(n);
      weight = 1 - Math.abs(n);
    }
    else if (kind === 'pingPong') {
      const t = (((n + 1) * strength) % 2 + 2) % 2;
      const pp = t < 1 ? t : 2 - t;
      term = (pp - 0.5) * 2;
      weight = pp;
    }
    else {
      term = n;
      weight = (n + 1) / 2;
    }
    sum += term * amplitude;
    amplitude *= (1 + (Math.min(Math.max(weight, 0), 1) - 1) * w) * gain;
  }
  return Math.min(Math.max(sum, -1), 1);
}

const FRACTAL_OPTION_SETS: ReferenceOptions[] = [
  {},
  { frequency: 3.7, octaves: 5, seed: 4 },
  { gain: 0.8, lacunarity: 2.3, octaves: 6 },
  { gain: -0.6, octaves: 4 },
  { gain: 1, octaves: 3 },
  { octaves: 5, weightedStrength: 1 },
  { octaves: 5, seed: 9, weightedStrength: 0.4 },
  { octaves: 4, strength: 3.5 },
  { octaves: 4, strength: -1.5, weightedStrength: 0.7 },
  { octaves: 1 },
];

const REFERENCE_POINTS: Array<[number, number, number]> = [
  [0.3, 1.7, 2.9],
  [-4.25, 0.6, -1.1],
  [7.77, -3.3, 5.55],
  [12.1, 8.8, -9.4],
];

describe('ridged and ping-pong fractals', () => {
  it.each(FRACTAL_OPTION_SETS)('ridged matches the reference loop for %j', (options) => {
    for (const [x, y, z] of REFERENCE_POINTS) {
      expect(ridged1D(x, options))
        .toBeCloseTo(referenceFractal('ridged', (f, s) => perlin1D(x * f, s), options), 12);
      expect(ridged2D(x, y, options))
        .toBeCloseTo(referenceFractal('ridged', (f, s) => perlin2D(x * f, y * f, s), options), 12);
      expect(ridged3D(x, y, z, options))
        .toBeCloseTo(
          referenceFractal('ridged', (f, s) => perlin3D(x * f, y * f, z * f, s), options),
          12,
        );
    }
  });

  it.each(FRACTAL_OPTION_SETS)('ping-pong matches the reference loop for %j', (options) => {
    for (const [x, y, z] of REFERENCE_POINTS) {
      expect(pingPong1D(x, options))
        .toBeCloseTo(referenceFractal('pingPong', (f, s) => perlin1D(x * f, s), options), 12);
      expect(pingPong2D(x, y, options))
        .toBeCloseTo(referenceFractal('pingPong', (f, s) => perlin2D(x * f, y * f, s), options), 12);
      expect(pingPong3D(x, y, z, options))
        .toBeCloseTo(
          referenceFractal('pingPong', (f, s) => perlin3D(x * f, y * f, z * f, s), options),
          12,
        );
    }
  });

  it('is 1 - 2|source| at one octave, for any source and frequency', () => {
    for (const x of [0.4, 2.6, 7.1]) {
      expect(ridged1D(x, { octaves: 1, seed: 3 })).toBeCloseTo(1 - 2 * Math.abs(perlin1D(x, 3)), 12);
      expect(ridged1D(x, { frequency: 4, octaves: 1, source: valueNoise1D }))
        .toBeCloseTo(1 - 2 * Math.abs(valueNoise1D(x * 4, 0)), 12);
      expect(ridged2D(x, 1.3, { octaves: 1, seed: 5, source: simplex2D }))
        .toBeCloseTo(1 - 2 * Math.abs(simplex2D(x, 1.3, 5)), 12);
      expect(ridged3D(x, 1.3, 0.9, { octaves: 1, seed: 5 }))
        .toBeCloseTo(1 - 2 * Math.abs(perlin3D(x, 1.3, 0.9, 5)), 12);
    }
  });

  it('puts the crests on the source\'s zero crossings', () => {
    // perlin is exactly 0 at integers, so ridged is exactly 1 there.
    expect(ridged1D(3, { octaves: 1 })).toBe(1);
    expect(ridged2D(3, 4, { octaves: 1 })).toBe(1);
    expect(ridged3D(3, 4, 5, { octaves: 1 })).toBe(1);
  });

  it('ping-pong strength defaults to 2', () => {
    for (const [x, y, z] of REFERENCE_POINTS) {
      expect(pingPong1D(x)).toBe(pingPong1D(x, { strength: 2 }));
      expect(pingPong2D(x, y)).toBe(pingPong2D(x, y, { strength: 2 }));
      expect(pingPong3D(x, y, z)).toBe(pingPong3D(x, y, z, { strength: 2 }));
    }
  });

  it('ping-pong folds with a triangle wave, negative arguments included', () => {
    // A constant source makes the wave visible: the argument is
    // `(n + 1) * strength`, and the one-octave result is `(wave - 0.5) * 2`.
    const at = (n: number, strength: number) =>
      pingPong1D(0, { octaves: 1, strength, source: () => n });
    expect(at(-1, 2)).toBeCloseTo(-1, 12); // t = 0 -> wave 0
    expect(at(-0.5, 1)).toBeCloseTo(0, 12); // t = 0.5 -> wave 0.5
    expect(at(0, 1)).toBeCloseTo(1, 12); // t = 1 -> wave 1
    expect(at(0.5, 1)).toBeCloseTo(0, 12); // t = 1.5 -> wave 0.5
    expect(at(1, 1)).toBeCloseTo(-1, 12); // t = 2 -> wave 0
    // Negative arguments keep folding inside [0, 1] instead of leaving it.
    expect(at(-2, 1)).toBeCloseTo(1, 12); // t = -1 -> wave 1
    expect(at(-1.75, 1)).toBeCloseTo(0.5, 12); // t = -0.75 -> wave 0.75
  });

  it.each([
    ['default', {}],
    ['a negative gain', { gain: -0.7 }],
    ['gain 1', { gain: 1 }],
    ['an amplifying gain', { gain: 2 }],
    ['a huge strength', { strength: 1e9 }],
    ['a negative strength', { strength: -7.3 }],
    ['strength 0', { strength: 0 }],
    ['full weighting', { weightedStrength: 1 }],
    ['an over-range weighting', { weightedStrength: 5 }],
    ['a negative weighting', { weightedStrength: -2 }],
    ['frequency 0', { frequency: 0 }],
  ])('stays in [-1, 1] for %s', (_name, cases) => {
    // `strength` only means something to ping-pong; ridged ignores it.
    const options: ReferenceOptions = cases;
    const samplers: Array<(x: number, y: number, z: number) => number> = [
      (x, y) => ridged1D(x + y, options),
      (x, y) => ridged2D(x, y, options),
      (x, y, z) => ridged3D(x, y, z, options),
      (x, y) => pingPong1D(x + y, options),
      (x, y) => pingPong2D(x, y, options),
      (x, y, z) => pingPong3D(x, y, z, options),
    ];
    for (const fn of samplers) {
      for (let i = 0; i < 24; i++) {
        for (let j = 0; j < 24; j++) {
          const v = fn(i * 0.37 - 4, j * 0.53 - 6, i * 0.11 + j * 0.07);
          expect(Number.isFinite(v)).toBe(true);
          expect(Math.abs(v)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('floors and caps octaves like fbm', () => {
    for (const x of [0.7, 3.3]) {
      expect(ridged2D(x, x, { octaves: 2.9 })).toBe(ridged2D(x, x, { octaves: 2 }));
      expect(pingPong2D(x, x, { octaves: 2.9 })).toBe(pingPong2D(x, x, { octaves: 2 }));
      expect(ridged1D(x, { octaves: 10_000 })).toBe(ridged1D(x, { octaves: 32 }));
      expect(pingPong3D(x, x, x, { octaves: 10_000 })).toBe(pingPong3D(x, x, x, { octaves: 32 }));
      expect(ridged1D(x, { octaves: 32 })).not.toBe(ridged1D(x, { octaves: 31 }));
      expect(pingPong1D(x, { octaves: 33 })).toBe(pingPong1D(x, { octaves: 32 }));
    }
  });

  it.each([
    ['Infinity', Infinity],
    ['NaN', Number.NaN],
    ['zero', 0],
    ['negative', -3],
  ])('returns 0 for a %s octave count', (_name, octaves) => {
    expect(ridged1D(1.5, { octaves })).toBe(0);
    expect(ridged2D(1.5, 2.5, { octaves })).toBe(0);
    expect(ridged3D(1.5, 2.5, 3.5, { octaves })).toBe(0);
    expect(pingPong1D(1.5, { octaves })).toBe(0);
    expect(pingPong2D(1.5, 2.5, { octaves })).toBe(0);
    expect(pingPong3D(1.5, 2.5, 3.5, { octaves })).toBe(0);
  });

  it.each([
    ['an amplifying gain', { gain: 1e12, octaves: 32 }, 0.7],
    ['a runaway lacunarity', { lacunarity: 1e300 }, 0.7],
    ['an infinite frequency', { frequency: Infinity }, 3.3],
    ['a NaN frequency', { frequency: Number.NaN }, 3.3],
    ['an overflowing coordinate', { octaves: 32 }, 1e300],
    ['an infinite coordinate', {}, Infinity],
    ['a NaN coordinate', { weightedStrength: 1 }, Number.NaN],
  ])('falls back to 0 for %s instead of NaN', (_name, options, x) => {
    for (const v of [
      ridged1D(x, options),
      ridged2D(x, x, options),
      ridged3D(x, x, x, options),
      pingPong1D(x, options),
      pingPong2D(x, x, options),
      pingPong3D(x, x, x, options),
    ])
      expect(v).toBe(0);
  });

  it.each([Infinity, -Infinity, Number.NaN])('ping-pong falls back to 0 for strength %s', (strength) => {
    expect(pingPong1D(0.7, { strength })).toBe(0);
    expect(pingPong2D(0.7, 1.3, { strength })).toBe(0);
    expect(pingPong3D(0.7, 1.3, 2.9, { strength })).toBe(0);
  });

  it('ridged reaches crests near 1 and valleys below 0, but its valleys are rare', () => {
    // `1 - 2|source|` only reaches -1 where `source` reaches ±1, which gradient
    // noise barely does, so the shape is mostly crests.
    const values = sweep2D((x, y, _s) => ridged2D(x, y));
    const { max, min } = minMax(values);
    expect(max).toBeGreaterThan(0.8);
    expect(min).toBeLessThan(0);
    expect(values.filter(v => v > 0).length).toBeGreaterThan(values.length / 2);
  });

  it('1D ping-pong at one octave still spans most of the range', () => {
    // The shared range sweep skips pingPong1D (four octaves rarely align), so
    // this keeps a flattened shape from passing unnoticed.
    const { max, min } = minMax(sweep1D(x => pingPong1D(x, { octaves: 1 })));
    expect(max).toBeGreaterThan(0.5);
    expect(min).toBeLessThan(-0.5);
  });

  it('offsets the seed per octave', () => {
    // lacunarity 1, gain -1: without a per-octave seed the two octaves cancel.
    expect(sweep1D(x => ridged1D(x, { gain: -1, lacunarity: 1, octaves: 2 })).some(v => v !== 0))
      .toBe(true);
    expect(sweep1D(x => pingPong1D(x, { gain: -1, lacunarity: 1, octaves: 2 })).some(v => v !== 0))
      .toBe(true);
  });

  it('accepts a different base sampler', () => {
    expect(ridged3D(1.5, 2.5, 3.5, { octaves: 1, seed: 2, source: valueNoise3D }))
      .toBeCloseTo(1 - 2 * Math.abs(valueNoise3D(1.5, 2.5, 3.5, 2)), 12);
    expect(pingPong2D(1.5, 2.5, { octaves: 3, seed: 2, source: simplex2D }))
      .toBeCloseTo(
        referenceFractal('pingPong', (f, s) => simplex2D(1.5 * f, 2.5 * f, s), { octaves: 3, seed: 2 }),
        12,
      );
  });

  it('weighting keeps the first octave and changes the later ones', () => {
    for (const [x, y] of REFERENCE_POINTS) {
      expect(ridged2D(x, y, { octaves: 1, weightedStrength: 1 })).toBe(ridged2D(x, y, { octaves: 1 }));
      expect(pingPong2D(x, y, { octaves: 1, weightedStrength: 1 }))
        .toBe(pingPong2D(x, y, { octaves: 1 }));
    }
    expect(sweep2D((x, y, _s) => ridged2D(x, y, { weightedStrength: 1 })))
      .not
      .toEqual(sweep2D((x, y, _s) => ridged2D(x, y)));
  });

  it('never returns a signed zero', () => {
    const zero = () => 0.5;
    const quarter = () => -0.75;
    for (const gain of [0.5, -0.5, -1]) {
      expect(Object.is(ridged1D(1, { gain, source: zero }), 0)).toBe(true);
      expect(Object.is(ridged2D(1, 1, { gain, source: zero, weightedStrength: 1 }), 0)).toBe(true);
      expect(Object.is(ridged3D(1, 1, 1, { gain, source: zero }), 0)).toBe(true);
      expect(Object.is(pingPong1D(1, { gain, source: quarter }), 0)).toBe(true);
      expect(Object.is(pingPong2D(1, 1, { gain, source: quarter }), 0)).toBe(true);
      expect(Object.is(pingPong3D(1, 1, 1, { gain, source: quarter }), 0)).toBe(true);
    }
  });
});

describe('weightedStrength on fbm', () => {
  it.each([undefined, 0, -1, Number.NaN])(
    'weightedStrength %s is bit-identical to omitting it',
    (weightedStrength) => {
      for (const [x, y, z] of REFERENCE_POINTS) {
        expect(fbm1D(x, { octaves: 5, weightedStrength })).toBe(fbm1D(x, { octaves: 5 }));
        expect(fbm2D(x, y, { gain: 0.6, octaves: 5, weightedStrength }))
          .toBe(fbm2D(x, y, { gain: 0.6, octaves: 5 }));
        expect(fbm3D(x, y, z, { octaves: 5, weightedStrength })).toBe(fbm3D(x, y, z, { octaves: 5 }));
      }
    },
  );

  it.each(FRACTAL_OPTION_SETS)('matches the reference loop for %j', (options) => {
    const weighted = { ...options, weightedStrength: 0.6 };
    for (const [x, y, z] of REFERENCE_POINTS) {
      expect(fbm1D(x, weighted))
        .toBeCloseTo(referenceFractal('fbm', (f, s) => perlin1D(x * f, s), weighted), 12);
      expect(fbm2D(x, y, weighted))
        .toBeCloseTo(referenceFractal('fbm', (f, s) => perlin2D(x * f, y * f, s), weighted), 12);
      expect(fbm3D(x, y, z, weighted))
        .toBeCloseTo(
          referenceFractal('fbm', (f, s) => perlin3D(x * f, y * f, z * f, s), weighted),
          12,
        );
    }
  });

  it('changes the result, stays in range, and clamps above 1', () => {
    const plain = sweep2D((x, y, _s) => fbm2D(x, y, { octaves: 5 }));
    const weighted = sweep2D((x, y, _s) => fbm2D(x, y, { octaves: 5, weightedStrength: 1 }));
    expect(weighted).not.toEqual(plain);
    for (const v of weighted)
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    expect(fbm2D(1.3, 2.7, { weightedStrength: 3 })).toBe(fbm2D(1.3, 2.7, { weightedStrength: 1 }));
  });

  it('is a no-op at one octave, and returns 0 for non-finite input', () => {
    expect(fbm2D(1.3, 2.7, { octaves: 1, weightedStrength: 1 }))
      .toBeCloseTo(fbm2D(1.3, 2.7, { octaves: 1 }), 12);
    expect(fbm1D(Infinity, { weightedStrength: 1 })).toBe(0);
    expect(fbm3D(1, 2, 3, { octaves: 0, weightedStrength: 1 })).toBe(0);
  });
});
