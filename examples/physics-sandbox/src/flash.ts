import type { ComponentDef } from '@pierre/ecs';

import { simpleComponent } from '@pierre/ecs';

/** Seconds left of a crate's white flash after a hard hit; 0 when it is not flashing. */
export interface Flash { seconds: number }

export const FlashDef: ComponentDef<Flash> = simpleComponent<Flash>('flash', { seconds: 'number' });

export const FLASH_SECONDS = 0.35;
