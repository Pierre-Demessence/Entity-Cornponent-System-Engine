import type { EcsWorld, EntityId } from '#index';
import type { Camera3D, CameraPose } from '../camera-3d';
import type { ThreeCamera, ThreeOrthographicCamera, ThreePerspectiveCamera } from './three-types';

import { camera3DAspect, Camera3DDef, getCameraPose } from '../camera-3d';
import { radToDeg } from '../math';

function isPerspectiveCamera(camera: ThreeCamera): camera is ThreePerspectiveCamera {
  return 'isPerspectiveCamera' in camera && camera.isPerspectiveCamera;
}

function isOrthographicCamera(camera: ThreeCamera): camera is ThreeOrthographicCamera {
  return 'isOrthographicCamera' in camera && camera.isOrthographicCamera;
}

/**
 * Copy a {@link Camera3D} lens and a {@link CameraPose} onto a three.js camera,
 * so its `projectionMatrix` and `matrixWorldInverse` equal
 * `camera3DProjectionMatrix(lens)` and `camera3DViewMatrix(pose)`.
 *
 * Sets position, rotation, near and far, then either `fov` (degrees) and
 * `aspect` or the orthographic view box, and refreshes the projection and world
 * matrices so anything reading `matrixWorld` before the draw sees this frame's
 * pose. Leave `zoom` at 1 and the camera unparented, or the picture stops
 * matching `worldToScreen` and `screenPointToRay`.
 *
 * @throws when the lens projection does not match the camera's class; nothing is
 * changed first.
 */
export function copyCamera3DToThree(camera: ThreeCamera, lens: Camera3D, pose: CameraPose): void {
  const perspectiveCamera = isPerspectiveCamera(camera);
  const orthographicCamera = isOrthographicCamera(camera);
  const matches = lens.projection === 'perspective' ? perspectiveCamera : orthographicCamera;
  if (!matches) {
    const cameraKind = perspectiveCamera ? 'perspective' : orthographicCamera ? 'orthographic' : 'unknown';
    const expected = lens.projection === 'perspective' ? 'THREE.PerspectiveCamera' : 'THREE.OrthographicCamera';
    throw new Error(`copyCamera3DToThree: the lens is ${lens.projection} but the three.js camera is ${cameraKind} (${expected} expected)`);
  }

  const { position: p, rotation: q } = pose;
  camera.position.set(p.x, p.y, p.z);
  camera.quaternion.set(q.x, q.y, q.z, q.w);
  camera.near = lens.near;
  camera.far = lens.far;
  const aspect = camera3DAspect(lens);
  if (isPerspectiveCamera(camera)) {
    camera.fov = radToDeg(lens.fovY);
    camera.aspect = aspect;
  }
  else {
    const halfHeight = lens.orthoSize;
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
  }
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

/**
 * The per-frame call: copy `entity`'s `Camera3D` lens and its pose (a missing
 * `Position3D` / `Rotation3D` means origin / unrotated, as {@link getCameraPose}
 * says) onto `camera`. Returns `false`, changing nothing, when the entity has no
 * `Camera3D`.
 *
 * @throws as {@link copyCamera3DToThree} does.
 */
export function syncThreeCamera(world: EcsWorld, entity: EntityId, camera: ThreeCamera): boolean {
  const lens = world.getStoreByName(Camera3DDef.name)?.get(entity) as Camera3D | undefined;
  if (!lens)
    return false;
  copyCamera3DToThree(camera, lens, getCameraPose(world, entity));
  return true;
}
