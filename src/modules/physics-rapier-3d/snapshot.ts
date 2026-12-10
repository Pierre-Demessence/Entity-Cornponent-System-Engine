/**
 * The keys that hold a big flat geometry array (`points`, `vertices`,
 * `indices`, `heights`). A snapshot keeps these arrays by reference and
 * compares them by identity, so a step never copies or walks a mesh of
 * thousands of triangles.
 */
const GEOMETRY_KEYS: ReadonlySet<string> = new Set(['heights', 'indices', 'points', 'vertices']);

function copy(value: unknown, key: string | undefined): unknown {
  if (typeof value !== 'object' || value === null)
    return value;
  if (key !== undefined && GEOMETRY_KEYS.has(key))
    return value;
  if (Array.isArray(value))
    return value.map(item => copy(item, undefined));
  const out: Record<string, unknown> = {};
  for (const [name, item] of Object.entries(value))
    out[name] = copy(item, name);
  return out;
}

/**
 * A deep copy of plain data (numbers, strings, booleans, arrays, objects) that
 * keeps the geometry arrays of a collider shape by reference.
 */
export function snapshot<T>(value: T): T {
  return copy(value, undefined) as T;
}

function equal(a: unknown, b: unknown, key: string | undefined): boolean {
  if (a === b)
    return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null)
    return false;
  // Same key, different array: the geometry was replaced, even if the numbers match.
  if (key !== undefined && GEOMETRY_KEYS.has(key))
    return false;
  if (Array.isArray(a) !== Array.isArray(b))
    return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length)
    return false;
  return keys.every(name => name in right && equal(left[name], right[name], Array.isArray(a) ? undefined : name));
}

/**
 * Whether two plain-data values hold the same content, with the geometry
 * arrays of a collider shape compared by identity instead of by content.
 */
export function structurallyEqual(a: unknown, b: unknown): boolean {
  return equal(a, b, undefined);
}
