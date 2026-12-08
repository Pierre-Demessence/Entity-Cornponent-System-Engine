import type * as RAPIER from '@dimforge/rapier2d-compat';

import type { RapierApi2D } from './rapier-api';

import { describe, expectTypeOf, it } from 'vitest';

describe('rapierApi2D', () => {
  it('is satisfied by the @dimforge/rapier2d-compat namespace, so a Rapier upgrade that drifts fails typecheck', () => {
    expectTypeOf<typeof RAPIER>().toExtend<RapierApi2D>();
  });
});
