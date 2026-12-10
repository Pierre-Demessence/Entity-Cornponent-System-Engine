import type { LdtkEntityRef, LdtkFields, LdtkTileRect } from './ldtk';

/** A grid cell, as a `Point` field holds it. */
export interface LdtkPoint {
  /** Grid column. */
  cx: number;
  /** Grid row. */
  cy: number;
}

/** The value `ldtkField` returns for each field kind. */
export interface LdtkFieldValues {
  /** A checkbox. */
  Bool: boolean;
  /** A colour, `#rrggbb`. */
  Color: string;
  /** The reference to another entity. */
  EntityRef: LdtkEntityRef;
  /** The selected value of a `LocalEnum.*` or `ExternEnum.*` field. */
  Enum: string;
  /** A path, relative to the project file. */
  FilePath: string;
  /** A decimal number. */
  Float: number;
  /** An integer. */
  Int: number;
  /** A grid cell. */
  Point: LdtkPoint;
  /** Text, single-line or multi-line. */
  String: string;
  /** A rectangle of a tileset image. */
  Tile: LdtkTileRect;
}

/** The kinds of field value, as the editor names them (`Multilines` reads as `String`, `LocalEnum.*` and `ExternEnum.*` as `Enum`). */
export type LdtkFieldKind = keyof LdtkFieldValues;

function kindOf(type: string): LdtkFieldKind | undefined {
  switch (type) {
    case 'Bool':
    case 'Color':
    case 'EntityRef':
    case 'FilePath':
    case 'Float':
    case 'Int':
    case 'Point':
    case 'String':
    case 'Tile':
      return type;
    case 'Multilines':
      return 'String';
    default:
      return type.startsWith('LocalEnum.') || type.startsWith('ExternEnum.') ? 'Enum' : undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumberKeys(value: unknown, keys: readonly string[]): boolean {
  return isRecord(value) && keys.every(key => typeof value[key] === 'number');
}

function isValue(kind: LdtkFieldKind, value: unknown): boolean {
  switch (kind) {
    case 'Bool':
      return typeof value === 'boolean';
    case 'Float':
      return typeof value === 'number' && Number.isFinite(value);
    case 'Int':
      return Number.isInteger(value);
    case 'Color':
    case 'Enum':
    case 'FilePath':
    case 'String':
      return typeof value === 'string';
    case 'Point':
      return isNumberKeys(value, ['cx', 'cy']);
    case 'Tile':
      return isNumberKeys(value, ['tilesetUid', 'x', 'y', 'w', 'h']);
    case 'EntityRef':
      return isRecord(value) && ['entityIid', 'layerIid', 'levelIid', 'worldIid'].every(key => typeof value[key] === 'string');
  }
}

/** Looks the field up and checks its type; `expectArray` says which of `X` and `Array<X>` the caller wants. */
function lookup(fields: LdtkFields, name: string, kind: LdtkFieldKind, expectArray: boolean): unknown {
  const wanted = expectArray ? `Array<${kind}>` : kind;
  const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
  if (field === undefined)
    throw new Error(`ldtk: field '${name}' not found (expected ${wanted})`);
  const isArray = field.type.startsWith('Array<') && field.type.endsWith('>');
  const actual = kindOf(isArray ? field.type.slice(6, -1) : field.type);
  if (actual !== kind || isArray !== expectArray)
    throw new Error(`ldtk: field '${name}' is ${field.type}, not ${wanted}`);
  return field.value;
}

function malformed(name: string, wanted: string): Error {
  return new Error(`ldtk: field '${name}' has a malformed ${wanted} value`);
}

/**
 * Reads a field of a level or an entity as `kind`, or `null` when the editor
 * left it empty. `kind` is `String` for single- and multi-line text and `Enum`
 * for any local or external enum.
 *
 * @throws When the field is missing, is of another kind (also when it is an
 * array: use {@link ldtkArrayField}), or holds a value of the wrong shape. The
 * message names the field and both kinds.
 */
export function ldtkField<K extends LdtkFieldKind>(fields: LdtkFields, name: string, kind: K): LdtkFieldValues[K] | null {
  const value = lookup(fields, name, kind, false);
  if (value === null)
    return null;
  if (!isValue(kind, value))
    throw malformed(name, kind);
  return value as LdtkFieldValues[K];
}

/**
 * Reads an `Array<...>` field of a level or an entity whose elements are
 * `kind`, or `null` when the editor left it empty; an array with no element
 * is `[]`. An element the editor left unset is `null`.
 *
 * @throws When the field is missing, is not an array of `kind`, or holds an
 * element of the wrong shape. The message names the field and both kinds.
 */
export function ldtkArrayField<K extends LdtkFieldKind>(fields: LdtkFields, name: string, kind: K): (LdtkFieldValues[K] | null)[] | null {
  const value = lookup(fields, name, kind, true);
  if (value === null)
    return null;
  if (!Array.isArray(value) || !value.every(item => item === null || isValue(kind, item)))
    throw malformed(name, `Array<${kind}>`);
  return value as (LdtkFieldValues[K] | null)[];
}
