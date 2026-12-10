import type { EcsWorld } from '@pierre/ecs';
import type { Collider3D } from '@pierre/ecs/modules/physics-rapier-3d';
import type { Viewport } from '@pierre/ecs/modules/viewport';

import type { Look } from './components';
import type { GameState } from './game';

import { Camera3DDef, getCameraPose } from '@pierre/ecs/modules/camera-3d';
import { radToDeg } from '@pierre/ecs/modules/math';
import { SceneGraphRenderer } from '@pierre/ecs/modules/render-scene-graph';
import * as THREE from 'three';

import {
  Collider3DDef,
  FLASH_SECONDS,
  FlashDef,
  LookDef,
  Position3DDef,
  RodDef,
  Rotation3DDef,
} from './components';
import { FLASH_COLOR } from './game';

export interface Renderer3D {
  dispose: () => void;
  render: (state: GameState) => void;
  /** Forget every mesh; call after the world's entities were replaced, since their ids start again. */
  reset: () => void;
}

const SKY = 0x26324D;

/** A grid of heights, lying on the x-z plane, with its first row at the far-z end like the collider's. */
function heightfieldGeometry(shape: Extract<Collider3D['shape'], { kind: 'heightfield' }>): THREE.BufferGeometry {
  const { cols, depth, height, heights, rows, width } = shape;
  const positions = new Float32Array(rows * cols * 3);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = (r * cols + c) * 3;
      positions[i] = (c / (cols - 1) - 0.5) * width;
      positions[i + 1] = (heights[r * cols + c] ?? 0) * height;
      positions[i + 2] = (r / (rows - 1) - 0.5) * depth;
    }
  }
  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i = r * cols + c;
      indices.push(i, i + cols, i + 1, i + 1, i + cols, i + cols + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function geometryOf(shape: Collider3D['shape']): THREE.BufferGeometry {
  switch (shape.kind) {
    case 'box':
      return new THREE.BoxGeometry(shape.w, shape.h, shape.d);
    case 'sphere':
      return new THREE.SphereGeometry(shape.radius, 28, 18);
    case 'heightfield':
      return heightfieldGeometry(shape);
    default:
      throw new Error(`The sandbox draws no ${shape.kind} collider.`);
  }
}

/**
 * three.js adapter: one mesh per entity with a collider and a look, one thin
 * bar per rod. The world is the source of truth; the meshes only mirror it.
 */
export function makeRenderer(vp: Viewport): Renderer3D {
  const renderer = new THREE.WebGLRenderer({ antialias: true, canvas: vp.canvas });
  renderer.setClearColor(SKY, 1);
  renderer.shadowMap.enabled = true;
  const fit = (): void => {
    renderer.setPixelRatio(vp.pixelRatio);
    // `false` leaves the canvas's CSS size to the viewport.
    renderer.setSize(vp.width * vp.scale, vp.height * vp.scale, false);
  };
  fit();
  const unsubscribeResize = vp.onResize(fit);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(SKY, 30, 70);
  scene.add(new THREE.AmbientLight(0xFFFFFF, 1));
  const sun = new THREE.DirectionalLight(0xFFFFFF, 1.6);
  sun.position.set(8, 16, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { bottom: -16, far: 50, left: -16, near: 1, right: 16, top: 16 });
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera();

  const white = new THREE.Color(FLASH_COLOR);
  const paint = (mesh: THREE.Mesh, look: Look, flash: number): void => {
    const material = mesh.material as THREE.MeshStandardMaterial;
    material.color.setHex(look.color).lerp(white, flash);
    material.opacity = look.opacity;
  };
  const dispose = (mesh: THREE.Mesh): void => {
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  };

  const bodies = new SceneGraphRenderer({
    remove: dispose,
    select: (world: EcsWorld) => world.query(Position3DDef, Rotation3DDef, Collider3DDef, LookDef),
    create: ([, , , collider, look]) => {
      const mesh = new THREE.Mesh(
        geometryOf(collider.shape),
        new THREE.MeshStandardMaterial({
          flatShading: collider.shape.kind === 'heightfield',
          opacity: look.opacity,
          // The hill's rim lies in the ground's plane; without the offset the two z-fight along it.
          polygonOffset: collider.shape.kind === 'heightfield',
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
          roughness: 0.8,
          transparent: look.opacity < 1,
        }),
      );
      // A sensor zone is a volume to see through, not an object to shade.
      mesh.castShadow = !collider.sensor;
      mesh.receiveShadow = !collider.sensor;
      return mesh;
    },
    sync: (mesh, [id, position, rotation, , look], world) => {
      mesh.position.set(position.x, position.y, position.z);
      mesh.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
      const seconds = world.getStore(FlashDef).get(id)?.seconds ?? 0;
      paint(mesh, look, seconds / FLASH_SECONDS);
    },
  });

  const rodGeometry = new THREE.BoxGeometry(0.1, 0.1, 1);
  const rods = new SceneGraphRenderer({
    create: ([, , , , look]) => new THREE.Mesh(rodGeometry, new THREE.MeshStandardMaterial({ color: look.color })),
    remove: mesh => (mesh.material as THREE.Material).dispose(),
    select: (world: EcsWorld) => world.query(Position3DDef, Rotation3DDef, RodDef, LookDef),
    sync: (mesh, [, position, rotation, rod]) => {
      mesh.position.set(position.x, position.y, position.z);
      mesh.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
      mesh.scale.set(1, 1, rod.length);
    },
  });

  function poseCamera(state: GameState): void {
    if (state.camera === null)
      return;
    const lens = state.world.getStore(Camera3DDef).get(state.camera);
    if (!lens)
      return;
    const { position: p, rotation: q } = getCameraPose(state.world, state.camera);
    camera.position.set(p.x, p.y, p.z);
    camera.quaternion.set(q.x, q.y, q.z, q.w);
    camera.fov = radToDeg(lens.fovY);
    camera.aspect = lens.viewportW / lens.viewportH;
    camera.near = lens.near;
    camera.far = lens.far;
    camera.updateProjectionMatrix();
  }

  return {
    dispose() {
      unsubscribeResize();
      bodies.dispose(scene);
      rods.dispose(scene);
      rodGeometry.dispose();
      sun.dispose();
      renderer.dispose();
      // The canvas is the viewport's and may be collected late; free the GPU context now.
      renderer.forceContextLoss();
    },
    render(state) {
      bodies.render({ graph: scene, world: state.world });
      rods.render({ graph: scene, world: state.world });
      poseCamera(state);
      renderer.render(scene, camera);
    },
    reset() {
      bodies.dispose(scene);
      rods.dispose(scene);
    },
  };
}
