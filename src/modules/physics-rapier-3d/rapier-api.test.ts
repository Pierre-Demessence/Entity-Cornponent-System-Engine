import type * as RAPIER from '@dimforge/rapier3d-compat';

import type { RapierApi3D } from './rapier-api';

import { describe, expectTypeOf, it } from 'vitest';

describe('rapierApi3D', () => {
  it('is satisfied by the @dimforge/rapier3d-compat namespace, so a Rapier upgrade that drifts fails typecheck', () => {
    expectTypeOf<typeof RAPIER>().toExtend<RapierApi3D>();
  });
});
