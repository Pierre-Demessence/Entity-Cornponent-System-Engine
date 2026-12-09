import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { Camera3DDef, camera3DProjectionMatrix, camera3DViewMatrix, makeCamera3D } from '#modules/camera-3d/index';
import { quatFromAxisAngle } from '#modules/math/index';
import { Position3DDef, Rotation3DDef } from '#modules/transform-3d/index';
import { EcsWorld } from '#world';

import { copyCamera3DToThree, syncThreeCamera } from './three-camera';

const POSE = {
  position: { x: 4, y: 2, z: -3 },
  rotation: quatFromAxisAngle({ x: 1, y: 2, z: 0.5 }, 0.9),
};

function expectMatrixClose(actual: ArrayLike<number>, expected: ArrayLike<number>): void {
  expect(actual).toHaveLength(16);
  for (let i = 0; i < 16; i++)
    expect(actual[i]).toBeCloseTo(expected[i]!, 9);
}

describe('copyCamera3DToThree', () => {
  it('makes a real PerspectiveCamera project and view like the engine camera', () => {
    const lens = makeCamera3D({ far: 300, fovY: 1.1, near: 0.05, viewportH: 540, viewportW: 960 });
    const camera = new THREE.PerspectiveCamera();
    copyCamera3DToThree(camera, lens, POSE);
    expectMatrixClose(camera.projectionMatrix.elements, camera3DProjectionMatrix(lens));
    expectMatrixClose(camera.matrixWorldInverse.elements, camera3DViewMatrix(POSE));
  });

  it('makes a real OrthographicCamera project and view like the engine camera', () => {
    const lens = makeCamera3D({ far: 80, near: 0.5, orthoSize: 7, projection: 'orthographic', viewportH: 400, viewportW: 700 });
    const camera = new THREE.OrthographicCamera();
    copyCamera3DToThree(camera, lens, POSE);
    expectMatrixClose(camera.projectionMatrix.elements, camera3DProjectionMatrix(lens));
    expectMatrixClose(camera.matrixWorldInverse.elements, camera3DViewMatrix(POSE));
  });

  it('refreshes matrixWorld so a reader before the draw sees this frame\'s pose', () => {
    const camera = new THREE.PerspectiveCamera();
    copyCamera3DToThree(camera, makeCamera3D({ viewportH: 1, viewportW: 1 }), POSE);
    const origin = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    expect([origin.x, origin.y, origin.z]).toEqual([4, 2, -3]);
  });

  it('follows a changed viewport on the next copy', () => {
    const lens = makeCamera3D({ viewportH: 100, viewportW: 100 });
    const camera = new THREE.PerspectiveCamera();
    copyCamera3DToThree(camera, lens, POSE);
    lens.viewportW = 300;
    copyCamera3DToThree(camera, lens, POSE);
    expect(camera.aspect).toBe(3);
    expectMatrixClose(camera.projectionMatrix.elements, camera3DProjectionMatrix(lens));
  });

  it('throws naming both when an orthographic lens meets a perspective camera, and changes nothing', () => {
    const camera = new THREE.PerspectiveCamera(33, 2, 1, 9);
    const lens = makeCamera3D({ projection: 'orthographic', viewportH: 10, viewportW: 10 });
    expect(() => copyCamera3DToThree(camera, lens, POSE)).toThrow(/lens is orthographic.*camera is perspective/);
    expect(camera.position.toArray()).toEqual([0, 0, 0]);
    expect([camera.fov, camera.aspect, camera.near, camera.far]).toEqual([33, 2, 1, 9]);
  });

  it('throws naming both when a perspective lens meets an orthographic camera, and changes nothing', () => {
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 9);
    const lens = makeCamera3D({ viewportH: 10, viewportW: 10 });
    expect(() => copyCamera3DToThree(camera, lens, POSE)).toThrow(/lens is perspective.*camera is orthographic/);
    expect(camera.position.toArray()).toEqual([0, 0, 0]);
    expect([camera.left, camera.right, camera.near, camera.far]).toEqual([-1, 1, 1, 9]);
  });
});

describe('syncThreeCamera', () => {
  function makeWorld(): EcsWorld {
    const world = new EcsWorld();
    world.registerComponent(Position3DDef);
    world.registerComponent(Rotation3DDef);
    world.registerComponent(Camera3DDef);
    return world;
  }

  it('copies the entity\'s lens and pose and returns true', () => {
    const world = makeWorld();
    const entity = world.createEntity();
    const lens = makeCamera3D({ viewportH: 360, viewportW: 640 });
    world.getStore(Camera3DDef).set(entity, lens);
    world.getStore(Position3DDef).set(entity, POSE.position);
    world.getStore(Rotation3DDef).set(entity, POSE.rotation);
    const camera = new THREE.PerspectiveCamera();
    expect(syncThreeCamera(world, entity, camera)).toBe(true);
    expectMatrixClose(camera.projectionMatrix.elements, camera3DProjectionMatrix(lens));
    expectMatrixClose(camera.matrixWorldInverse.elements, camera3DViewMatrix(POSE));
  });

  it('treats a missing Position3D and Rotation3D as the origin, unrotated', () => {
    const world = makeWorld();
    const entity = world.createEntity();
    world.getStore(Camera3DDef).set(entity, makeCamera3D({ viewportH: 1, viewportW: 1 }));
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(9, 9, 9);
    expect(syncThreeCamera(world, entity, camera)).toBe(true);
    expect(camera.position.toArray()).toEqual([0, 0, 0]);
    expect(camera.quaternion.toArray()).toEqual([0, 0, 0, 1]);
  });

  it('returns false and changes nothing when the entity has no Camera3D', () => {
    const world = makeWorld();
    const entity = world.createEntity();
    world.getStore(Position3DDef).set(entity, POSE.position);
    const camera = new THREE.PerspectiveCamera(33, 2, 1, 9);
    expect(syncThreeCamera(world, entity, camera)).toBe(false);
    expect(camera.position.toArray()).toEqual([0, 0, 0]);
    expect([camera.fov, camera.aspect, camera.near, camera.far]).toEqual([33, 2, 1, 9]);
  });

  it('throws, changing nothing, when the entity\'s lens does not match the camera class', () => {
    const world = makeWorld();
    const entity = world.createEntity();
    world.getStore(Camera3DDef).set(entity, makeCamera3D({ projection: 'orthographic', viewportH: 1, viewportW: 1 }));
    const camera = new THREE.PerspectiveCamera(33, 2, 1, 9);
    expect(() => syncThreeCamera(world, entity, camera)).toThrow(/lens is orthographic.*camera is perspective/);
    expect([camera.fov, camera.aspect, camera.near, camera.far]).toEqual([33, 2, 1, 9]);
  });

  it('returns false when Camera3D is not registered in the world', () => {
    const world = new EcsWorld();
    const entity = world.createEntity();
    expect(syncThreeCamera(world, entity, new THREE.PerspectiveCamera())).toBe(false);
  });
});
