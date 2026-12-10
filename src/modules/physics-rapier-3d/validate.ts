import type { Quat, Vec3 } from '../math';

import { asArray, asBoolean, asNumber, asObject, asString } from '#validation';

/** Parse `raw` with `parse`, or return `undefined` when the field is absent. */
export function optional<T>(
  raw: unknown,
  label: string,
  parse: (raw: unknown, label: string) => T,
): T | undefined {
  return raw === undefined ? undefined : parse(raw, label);
}

/** A finite number that is zero or more. */
export function asNonNegative(raw: unknown, label: string): number {
  const value = asNumber(raw, label);
  if (value < 0)
    throw new RangeError(`${label} must not be negative, got ${value}.`);
  return value;
}

/** A finite integer within `[min, max]`. */
export function asIntegerInRange(min: number, max: number): (raw: unknown, label: string) => number {
  return (raw, label) => {
    const value = asNumber(raw, label);
    if (!Number.isInteger(value) || value < min || value > max)
      throw new RangeError(`${label} must be an integer from ${min} to ${max}, got ${value}.`);
    return value;
  };
}

/** One of `allowed`, as a string. */
export function asOneOf<T extends string>(raw: unknown, label: string, allowed: readonly T[]): T {
  const value = asString(raw, label);
  if (!(allowed as readonly string[]).includes(value))
    throw new TypeError(`${label} must be one of ${allowed.map(a => `'${a}'`).join(', ')}, got '${value}'.`);
  return value as T;
}

/** An `{ x, y, z }` object of finite numbers. */
export function asVec3(raw: unknown, label: string): Vec3 {
  const obj = asObject(raw, label);
  return { x: asNumber(obj.x, `${label}.x`), y: asNumber(obj.y, `${label}.y`), z: asNumber(obj.z, `${label}.z`) };
}

/** A `{ w, x, y, z }` object of finite numbers. It need not be a unit quaternion; the module normalises it. */
export function asQuat(raw: unknown, label: string): Quat {
  const obj = asObject(raw, label);
  return {
    w: asNumber(obj.w, `${label}.w`),
    x: asNumber(obj.x, `${label}.x`),
    y: asNumber(obj.y, `${label}.y`),
    z: asNumber(obj.z, `${label}.z`),
  };
}

/** An array of finite numbers. Loops by index rather than mapping: geometry arrays can hold millions of entries. */
export function asNumberArray(raw: unknown, label: string): number[] {
  const source = asArray(raw, label);
  const out: number[] = Array.from({ length: source.length });
  for (let i = 0; i < source.length; i++)
    out[i] = asNumber(source[i], `${label}[${i}]`);
  return out;
}

/** Copy of `obj` without the keys whose value is `undefined`, so a round trip compares equal. */
export function compact<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined)) as T;
}

/** An optional boolean field of `obj`. */
export function optionalBoolean(obj: Record<string, unknown>, key: string, label: string): boolean | undefined {
  return optional(obj[key], `${label}.${key}`, asBoolean);
}

/** An optional finite-number field of `obj`. */
export function optionalNumber(obj: Record<string, unknown>, key: string, label: string): number | undefined {
  return optional(obj[key], `${label}.${key}`, asNumber);
}

/** An optional non-negative number field of `obj`. */
export function optionalNonNegative(obj: Record<string, unknown>, key: string, label: string): number | undefined {
  return optional(obj[key], `${label}.${key}`, asNonNegative);
}
