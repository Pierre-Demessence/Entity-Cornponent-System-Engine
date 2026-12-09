/**
 * The slice of three.js the module touches, typed structurally so `three` is
 * never imported at runtime and a game that does not use three.js needs no
 * install. The real `THREE.PerspectiveCamera`, `THREE.OrthographicCamera` and
 * `THREE.WebGLRenderer` satisfy these; `WebGPURenderer` satisfies
 * {@link ThreeRenderer} too.
 */

/** A `THREE.PerspectiveCamera`: lens in degrees, plus the pose and matrix hooks the copy drives. */
export interface ThreePerspectiveCamera {
  aspect: number;
  far: number;
  /** Vertical field of view in **degrees**. */
  fov: number;
  readonly isPerspectiveCamera: boolean;
  near: number;
  position: { set: (x: number, y: number, z: number) => unknown };
  /** Components in three.js order: `x, y, z, w`. */
  quaternion: { set: (x: number, y: number, z: number, w: number) => unknown };
  updateMatrixWorld: (force?: boolean) => void;
  updateProjectionMatrix: () => void;
}

/** A `THREE.OrthographicCamera`: the view box in world units, plus the same pose and matrix hooks. */
export interface ThreeOrthographicCamera {
  bottom: number;
  far: number;
  readonly isOrthographicCamera: boolean;
  left: number;
  near: number;
  position: { set: (x: number, y: number, z: number) => unknown };
  quaternion: { set: (x: number, y: number, z: number, w: number) => unknown };
  right: number;
  top: number;
  updateMatrixWorld: (force?: boolean) => void;
  updateProjectionMatrix: () => void;
}

/** Either three.js camera class {@link copyCamera3DToThree} can drive. */
export type ThreeCamera = ThreeOrthographicCamera | ThreePerspectiveCamera;

/** The renderer calls {@link resizeThreeRenderer} makes: `WebGLRenderer` and `WebGPURenderer` both have them. */
export interface ThreeRenderer {
  setPixelRatio: (value: number) => unknown;
  setSize: (width: number, height: number, updateStyle?: boolean) => unknown;
}
