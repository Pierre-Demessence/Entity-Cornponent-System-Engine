import type { EntityId } from '#entity-id';
import type { EcsWorld } from '#world';

import { ENTITY_GENERATION_MAX, entityGeneration, entityIndex, formatEntityId, packEntityId } from '#entity-id';

/** Most rows {@link listEntities} returns; the listing's `total` counts the rest. */
export const MAX_ENTITY_ROWS = 200;

const GENERATIONS = ENTITY_GENERATION_MAX + 1;
const MAX_DEPTH = 3;
const MAX_ITEMS = 8;
const MAX_STRING = 80;

/** One row of an entity listing. */
export interface EntityRow {
  readonly id: EntityId;
  /** The id as `formatEntityId` prints it, e.g. `5v1`. */
  readonly label: string;
  /** The entity's component and tag names, space-separated. */
  readonly summary: string;
}

/** One component of the selected entity, its fields printed as text. */
export interface InspectedComponent {
  readonly name: string;
  readonly fields: readonly (readonly [key: string, value: string])[];
}

/** The selected entity: its components and tags, or the fact that it is gone. */
export type EntitySelection
  = | { readonly alive: false; readonly id: EntityId; readonly label: string }
    | { readonly alive: true; readonly components: readonly InspectedComponent[]; readonly id: EntityId; readonly label: string; readonly tags: readonly string[] };

/** What {@link listEntities} looks for. */
export interface EntityQuery {
  /** A component or tag name; only entities holding it are listed. */
  readonly filter?: string;
  /** Only ids whose printed form starts with this text are listed. */
  readonly search?: string;
  readonly selected?: EntityId;
}

/** The entities matching an {@link EntityQuery}. */
export interface EntityListing {
  /** At most {@link MAX_ENTITY_ROWS}, by entity index. */
  readonly rows: readonly EntityRow[];
  readonly selection: EntitySelection | undefined;
  /** Every match, including those past the row cap. */
  readonly total: number;
}

/** Lists the live entities matching `query`, and reads the selected one's component values. */
export function listEntities(world: EcsWorld, query: EntityQuery = {}): EntityListing {
  const search = query.search?.trim() ?? '';
  // Sorting packed numbers natively keeps a refresh cheap in a world of 100k entities.
  const keys: number[] = [];
  for (const id of candidates(world, query.filter)) {
    if (search === '' || formatEntityId(id).startsWith(search))
      keys.push(entityIndex(id) * GENERATIONS + entityGeneration(id));
  }
  const sorted = Float64Array.from(keys).sort();
  const rows: EntityRow[] = [];
  for (const key of sorted.subarray(0, MAX_ENTITY_ROWS)) {
    const id = packEntityId(Math.floor(key / GENERATIONS), key % GENERATIONS);
    const held = world.inspectEntity(id);
    rows.push({ id, label: formatEntityId(id), summary: held ? [...held.components, ...held.tags].join(' ') : '' });
  }
  return {
    rows,
    selection: query.selected === undefined ? undefined : inspectSelection(world, query.selected),
    total: keys.length,
  };
}

function candidates(world: EcsWorld, filter: string | undefined): Iterable<EntityId> {
  if (filter === undefined || filter === '')
    return world.liveEntities();
  const store = world.getStoreByName(filter);
  if (store)
    return store.keys();
  return world.getTagByName(filter) ?? [];
}

function inspectSelection(world: EcsWorld, id: EntityId): EntitySelection {
  const label = formatEntityId(id);
  const held = world.inspectEntity(id);
  if (!held)
    return { id, alive: false, label };
  const components = held.components.map(name => ({ name, fields: readFields(world, name, id) }));
  return { id, alive: true, components, label, tags: held.tags };
}

function readFields(world: EcsWorld, name: string, id: EntityId): [string, string][] {
  try {
    const value = world.getStoreByName(name)?.get(id);
    if (value !== null && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value))
      return Object.entries(value).map(([key, field]) => [key, formatValue(field, 1)]);
    return [['value', formatValue(value, 1)]];
  }
  catch (error) {
    // A getter or a store can throw; the inspector shows it instead of breaking the panel.
    return [['error', error instanceof Error ? error.message : String(error)]];
  }
}

/** Prints any value on one line, nested objects to a depth of 3 and at most 8 items per level. */
export function formatValue(value: unknown, depth = 0): string {
  switch (typeof value) {
    case 'number':
      if (Number.isInteger(value) || !Number.isFinite(value))
        return String(value);
      return Math.abs(value) < 0.001 ? value.toExponential(2) : String(Number(value.toFixed(3)));
    case 'string':
      return JSON.stringify(value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value);
    case 'function':
      return 'ƒ';
    case 'object':
      return value === null ? 'null' : formatObject(value, depth);
    default:
      return String(value);
  }
}

function formatObject(value: object, depth: number): string {
  if (value instanceof Map || value instanceof Set)
    return `${value.constructor.name}(${value.size})`;
  const list = Array.isArray(value) || ArrayBuffer.isView(value);
  if (depth >= MAX_DEPTH)
    return list ? '[…]' : '{…}';
  if (list) {
    const items = Array.from(value as ArrayLike<unknown>);
    const shown = items.slice(0, MAX_ITEMS).map(item => formatValue(item, depth + 1));
    if (items.length > MAX_ITEMS)
      shown.push(`… ${items.length} items`);
    return `[${shown.join(', ')}]`;
  }
  const entries = Object.entries(value);
  const shown = entries.slice(0, MAX_ITEMS).map(([key, field]) => `${key}: ${formatValue(field, depth + 1)}`);
  if (entries.length > MAX_ITEMS)
    shown.push(`… ${entries.length} keys`);
  return shown.length === 0 ? '{}' : `{ ${shown.join(', ')} }`;
}
