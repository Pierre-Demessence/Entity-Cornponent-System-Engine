import type { ComponentDef } from '#index';

import { simpleComponent } from '#index';

/** Ties an entity to a scene: the {@link SceneStack} destroys it when that scene exits. */
export interface SceneScoped {
  /** The scene key the entity belongs to. */
  scene: string;
}

/** Component def for {@link SceneScoped}; registered under `'sceneScoped'`. */
export const SceneScopedDef: ComponentDef<SceneScoped> = simpleComponent<SceneScoped>('sceneScoped', {
  scene: 'string',
});
