import type * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';

import type { ThreeOrthographicCamera, ThreePerspectiveCamera, ThreeRenderer } from './three-types';

import { describe, expectTypeOf, it } from 'vitest';

describe('three.js structural types', () => {
  it('are satisfied by the real classes, so a three.js upgrade that drifts fails typecheck', () => {
    expectTypeOf<THREE.PerspectiveCamera>().toExtend<ThreePerspectiveCamera>();
    expectTypeOf<THREE.OrthographicCamera>().toExtend<ThreeOrthographicCamera>();
    expectTypeOf<THREE.WebGLRenderer>().toExtend<ThreeRenderer>();
    expectTypeOf<WebGPURenderer>().toExtend<ThreeRenderer>();
  });
});
