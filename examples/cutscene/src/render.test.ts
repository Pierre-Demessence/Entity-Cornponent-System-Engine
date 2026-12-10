import { describe, expect, it } from 'vitest';

import { layoutFor } from './render';

describe('layoutFor', () => {
  it('stacks the phone layout below 640 px and overlays above', () => {
    expect(layoutFor(639)).toBe('narrow');
    expect(layoutFor(640)).toBe('wide');
  });
});
