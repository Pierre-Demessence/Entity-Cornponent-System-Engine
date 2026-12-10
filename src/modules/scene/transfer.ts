import type { EcsWorld, EntityId } from '#index';

/**
 * Transfer a set of entity IDs from one world to another using the world's
 * existing transferEntity semantics: each keeps its id, values are copied, and
 * tags do not travel.
 */
export function transferEntities(
  to: EcsWorld,
  from: EcsWorld,
  ids: readonly EntityId[],
  componentNames?: readonly string[],
): void {
  for (const id of ids)
    to.transferEntity(id, from, componentNames);
}
