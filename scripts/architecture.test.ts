import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const srcDir = join(root, 'src');
const modulesDir = join(srcDir, 'modules');

/**
 * Sanctioned core → module edges. Empty: core names no module, so any core →
 * module import is a layering violation. Kept as a table so an edge, if one is
 * ever justified, is added deliberately and in one visible place.
 */
const CORE_MODULE_EDGES: readonly (readonly [file: string, specifier: string])[] = [];

function walkTs(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory())
      found.push(...walkTs(full));
    else if (entry.name.endsWith('.ts'))
      found.push(full);
  }
  return found;
}

/**
 * Drop comments before scanning for specifiers. Prose quotes real import lines
 * (a "reach for it like this" example in JSDoc), and those must not read as
 * dependencies. Only line-leading comment blocks and line comments are removed,
 * which is how every comment in `src/` is written.
 */
function stripComments(text: string): string {
  return text
    .replaceAll(/^[ \t]*\/\*[\s\S]*?\*\//gm, '')
    .replaceAll(/^[ \t]*\/\/[^\n]*/gm, '');
}

/** Every static import/re-export specifier in a file, in source order. */
function importSpecifiers(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\b(?:from|import)\s+'([^']+)'/g)) found.push(match[1]!);
  return found;
}

/** Path of `file` relative to `src/`, always with `/` separators. */
function relFromSrc(file: string): string {
  return relative(srcDir, file).replaceAll(sep, '/');
}

/** A core primitive sits directly in `src/`; a module sits under `src/modules/`. */
function isCorePath(path: string): boolean {
  return !path.includes('/');
}

/** Every `.ts` file under `src/`, with its `src/`-relative path and specifiers. */
function sourceFiles(): { rel: string; specifiers: string[] }[] {
  return walkTs(srcDir).map(file => ({
    rel: relFromSrc(file),
    specifiers: importSpecifiers(stripComments(readFileSync(file, 'utf8'))),
  }));
}

interface SourceFile {
  rel: string;
  specifiers: string[];
}

/**
 * Rule 1 — inside the package, never import through the published package
 * specifier.
 *
 * `#index` (the internal barrel, `src/index.ts`) is deliberately *allowed* even
 * though `exports["."]` publishes that same file, because it resolves by alias
 * to one absolute path and so cannot identify a file twice; roughly fifty
 * modules use it for core types. What is forbidden is the package specifier:
 * it resolves through the `exports` map, so the same file can arrive under two
 * identities when the package is symlinked into a workspace.
 */
function packageSpecifierOffenders(files: readonly SourceFile[]): string[] {
  const offenders: string[] = [];
  for (const { rel, specifiers } of files) {
    for (const specifier of specifiers) {
      if (specifier === '@pierre/ecs' || specifier.startsWith('@pierre/ecs/'))
        offenders.push(`${rel} → ${specifier}`);
    }
  }
  return offenders;
}

/** Rule 2 — core primitives do not reach into module implementations. */
function coreModuleOffenders(files: readonly SourceFile[]): string[] {
  const allowed = new Set(CORE_MODULE_EDGES.map(([file, specifier]) => `${file}\u0000${specifier}`));
  const offenders: string[] = [];
  for (const { rel, specifiers } of files) {
    if (!isCorePath(rel))
      continue;
    for (const specifier of specifiers) {
      if (specifier.startsWith('#modules/') && !allowed.has(`${rel}\u0000${specifier}`))
        offenders.push(`${rel} → ${specifier}`);
    }
  }
  return offenders;
}

/**
 * Rule 3 — a cross-module import is documented in the importing module's
 * README.
 *
 * That is AGENTS.md's "no module imports from another module unless that
 * dependency is documented in the module's own README" — the half that applies
 * to every spelling. The barrel requirement (`#modules/<name>/index`) is
 * enforced only for the `#`-alias spelling: relative `../<name>/<file>` deep
 * imports are the older, dominant form and normalizing those is a migration,
 * not a guard.
 *
 * Test files are exempt: a test may build fixtures from any module without
 * that becoming shipped surface the README has to advertise.
 */
function siblingImportOffenders(
  files: readonly SourceFile[],
  readReadme: (owner: string) => string,
): string[] {
  const offenders: string[] = [];
  for (const { rel, specifiers } of files) {
    if (isCorePath(rel) || rel.endsWith('.test.ts'))
      continue;
    const owner = rel.split('/')[1]!;
    for (const specifier of specifiers) {
      const other = siblingTarget(owner, specifier);
      if (other === undefined)
        continue;
      if (specifier.startsWith('#modules/') && specifier !== `#modules/${other}/index`) {
        offenders.push(`${rel} → ${specifier} (reach the module through #modules/${other}/index)`);
        continue;
      }
      if (!new RegExp(`modules/${other}(?![\\w-])`).test(readReadme(owner)))
        offenders.push(`${rel} → ${specifier} (${other} not documented in modules/${owner}/README.md)`);
    }
  }
  return offenders;
}

/** The sibling module a specifier targets, or `undefined` if it is not one. */
function siblingTarget(owner: string, specifier: string): string | undefined {
  const match = /^#modules\/([^/]+)/.exec(specifier) ?? /^\.\.\/([^/]+)/.exec(specifier);
  const other = match?.[1];
  return other === undefined || other === owner ? undefined : other;
}

/**
 * Rule 4 — an adapter's external library is imported only inside its own
 * module. `pixi.js` is the render-pixi adapter's library, so core and every
 * other module stay free of it and a game that never uses the adapter never
 * loads it.
 */
function externalLibraryOffenders(
  files: readonly SourceFile[],
  library: string,
  ownerDir: string,
): string[] {
  const offenders: string[] = [];
  for (const { rel, specifiers } of files) {
    if (rel.startsWith(`${ownerDir}/`))
      continue;
    for (const specifier of specifiers) {
      if (specifier === library || specifier.startsWith(`${library}/`))
        offenders.push(`${rel} → ${specifier}`);
    }
  }
  return offenders;
}

/**
 * Rule 5 — an adapter module types its library structurally, so only its own
 * tests import the real package.
 *
 * A type import from `src/` resolves from the engine's folder, so a game that
 * links the engine by `file:` without installing the library would fail to
 * type-check. The tests are not shipped surface, and the compile tests of
 * `RapierApi2D` and `RapierApi3D` need the real namespaces to pin the
 * structural types against.
 */
const LIBRARY_IMPORT_ALLOWED: readonly (readonly [specifier: string, testDir: string])[] = [
  // One pattern per library, so neither physics module's tests may import the other's package.
  ['@dimforge/rapier2d[^\']*', 'modules/physics-rapier/'],
  ['@dimforge/rapier3d[^\']*', 'modules/physics-rapier-3d/'],
  // `three` or `three/…` only: a bare prefix would also match an unrelated `threeX` package.
  ['three(?:/[^\']*)?', 'modules/render-three/'],
];

/**
 * Scans the comment-stripped text rather than the import specifiers, so the
 * dynamic and type-query forms (`typeof import('@dimforge/…')`) count too.
 */
function libraryImportOffenders(files: readonly { rel: string; text: string }[]): string[] {
  const offenders: string[] = [];
  for (const { rel, text } of files) {
    for (const [specifier, testDir] of LIBRARY_IMPORT_ALLOWED) {
      if (rel.startsWith(testDir) && rel.endsWith('.test.ts'))
        continue;
      for (const match of text.matchAll(new RegExp(`'(${specifier})'`, 'g')))
        offenders.push(`${rel} → ${match[1]}`);
    }
  }
  return offenders;
}

/** Every `.ts` file under `src/` with its `src/`-relative path and its text without comments. */
function sourceTexts(): { rel: string; text: string }[] {
  return walkTs(srcDir).map(file => ({ rel: relFromSrc(file), text: stripComments(readFileSync(file, 'utf8')) }));
}

function readReadme(owner: string): string {
  const file = join(modulesDir, owner, 'README.md');
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

describe('architecture boundaries', () => {
  it('src/ never imports through the published package specifier', () => {
    expect(packageSpecifierOffenders(sourceFiles())).toEqual([]);
  });

  it('core (src/*.ts) does not import module implementations', () => {
    expect(coreModuleOffenders(sourceFiles())).toEqual([]);
  });

  it('module sibling imports use the module barrel and are documented in its README', () => {
    expect(siblingImportOffenders(sourceFiles(), readReadme)).toEqual([]);
  });

  // Like rules 1-3, this reads static single-quoted `from` / `import` specifiers: a dynamic `import('pixi.js')` is not seen.
  it('pixi.js is imported only under src/modules/render-pixi/', () => {
    expect(externalLibraryOffenders(sourceFiles(), 'pixi.js', 'modules/render-pixi')).toEqual([]);
    expect(sourceFiles().some(file => file.specifiers.includes('pixi.js'))).toBe(true);
  });

  it('pixi.js is an optional peer dependency, not a runtime dependency', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    expect(pkg.peerDependencies).toHaveProperty('pixi.js');
    expect(pkg.peerDependenciesMeta?.['pixi.js']?.optional).toBe(true);
    expect(pkg.dependencies ?? {}).not.toHaveProperty('pixi.js');
  });

  it('rule 4 catches an import of the library outside its module', () => {
    expect(externalLibraryOffenders([
      { rel: 'modules/render-pixi/pixi-renderer.ts', specifiers: ['pixi.js'] },
      { rel: 'modules/render-canvas2d/canvas2d-renderer.ts', specifiers: ['pixi.js'] },
      { rel: 'world.ts', specifiers: ['pixi.js/extras', '#entity-id'] },
    ], 'pixi.js', 'modules/render-pixi')).toEqual([
      'modules/render-canvas2d/canvas2d-renderer.ts → pixi.js',
      'world.ts → pixi.js/extras',
    ]);
  });

  it('only the physics-rapier tests import @dimforge packages, and only the render-three tests import three', () => {
    expect(libraryImportOffenders(sourceTexts())).toEqual([]);
  });

  it.each(['@dimforge/rapier2d-compat', '@dimforge/rapier3d-compat'])('%s is an optional peer, and a dev dependency for the tests', (library) => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    expect(pkg.peerDependencies?.[library]).toBeDefined();
    expect(pkg.peerDependenciesMeta?.[library]?.optional).toBe(true);
    expect(pkg.devDependencies?.[library]).toBeDefined();
  });

  it('three is an optional peer, and a dev dependency for the tests', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    expect(pkg.peerDependencies?.three).toBeDefined();
    expect(pkg.peerDependenciesMeta?.three?.optional).toBe(true);
    expect(pkg.devDependencies?.three).toBeDefined();
    expect(pkg.devDependencies?.['@types/three']).toBeDefined();
    expect(pkg.dependencies ?? {}).not.toHaveProperty('three');
  });

  it('rule 5 catches three imports outside the render-three tests, and not look-alike packages', () => {
    expect(libraryImportOffenders([
      { rel: 'modules/render-three/three-camera.test.ts', text: 'import * as THREE from \'three\';' },
      { rel: 'modules/render-three/three-camera.ts', text: 'import * as THREE from \'three\';' },
      { rel: 'modules/camera-3d/camera3d.ts', text: 'import { Scene } from \'three/src/scenes/Scene.js\';' },
      { rel: 'world.ts', text: 'import \'three-mesh-bvh\'; import \'threeX\';' },
    ])).toEqual([
      'modules/render-three/three-camera.ts → three',
      'modules/camera-3d/camera3d.ts → three/src/scenes/Scene.js',
    ]);
  });

  it('rule 5 allows each physics-rapier module its own tests and catches every other file', () => {
    expect(libraryImportOffenders([
      { rel: 'modules/physics-rapier/rapier-api.test.ts', text: 'import type * as R from \'@dimforge/rapier2d-compat\';' },
      { rel: 'modules/physics-rapier-3d/rapier-api.test.ts', text: 'import type * as R from \'@dimforge/rapier3d-compat\';' },
      { rel: 'modules/physics-rapier/rapier-physics.ts', text: 'import R from \'@dimforge/rapier2d-compat\';' },
      { rel: 'modules/physics-rapier-3d/rapier-physics.ts', text: 'import R from \'@dimforge/rapier3d-compat\';' },
      { rel: 'modules/physics-rapier/api.ts', text: 'type N = typeof import(\'@dimforge/rapier2d\');' },
      { rel: 'modules/physics-rapier-3d/api.test.ts', text: 'await import(\'@dimforge/rapier2d-compat\');' },
      { rel: 'modules/physics-rapier/api.test.ts', text: 'await import(\'@dimforge/rapier3d\');' },
      { rel: 'modules/collision/collision.test.ts', text: 'await import(\'@dimforge/rapier3d\');' },
      { rel: 'world.ts', text: 'import \'#entity-id\';' },
    ])).toEqual([
      'modules/physics-rapier/rapier-physics.ts → @dimforge/rapier2d-compat',
      'modules/physics-rapier-3d/rapier-physics.ts → @dimforge/rapier3d-compat',
      'modules/physics-rapier/api.ts → @dimforge/rapier2d',
      'modules/physics-rapier-3d/api.test.ts → @dimforge/rapier2d-compat',
      'modules/physics-rapier/api.test.ts → @dimforge/rapier3d',
      'modules/collision/collision.test.ts → @dimforge/rapier3d',
    ]);
  });

  it('rule 1 catches the shape it replaced', () => {
    expect(packageSpecifierOffenders([
      { rel: 'modules/tilemap/spawn.ts', specifiers: ['@pierre/ecs', '@pierre/ecs/modules/tmx', '#index'] },
    ])).toEqual([
      'modules/tilemap/spawn.ts → @pierre/ecs',
      'modules/tilemap/spawn.ts → @pierre/ecs/modules/tmx',
    ]);
  });

  it('rule 2 catches every core → module edge', () => {
    expect(coreModuleOffenders([{ rel: 'world.ts', specifiers: ['#modules/spatial/hash-grid-2d'] }]))
      .toEqual(['world.ts → #modules/spatial/hash-grid-2d']);
    expect(coreModuleOffenders([{ rel: 'query.ts', specifiers: ['#world'] }])).toEqual([]);
  });

  it('the specifier scanner reads multi-line, side-effect and re-export forms, and drops comments', () => {
    const source = [
      'import type {',
      '  A,',
      '} from \'#index\';',
      'import \'./side-effect\';',
      'export { b } from \'#modules/tmx/index\';',
      '// import { c } from \'@pierre/ecs\';',
      '/**',
      ' * import { d } from \'@pierre/ecs/modules/tmx\';',
      ' */',
    ].join('\n');
    expect(importSpecifiers(stripComments(source))).toEqual([
      '#index',
      './side-effect',
      '#modules/tmx/index',
    ]);
  });

  it('rule 3 catches a non-barrel alias import, and an undocumented sibling in either spelling', () => {
    const readme = (owner: string): string => (owner === 'tilemap' ? 'Composes with `modules/tmx`.' : '');
    expect(siblingImportOffenders([
      { rel: 'modules/tilemap/spawn.ts', specifiers: ['#modules/tmx/index'] },
      { rel: 'modules/tilemap/atlas.ts', specifiers: ['../tmx/index'] },
      { rel: 'modules/collision/trigger.test.ts', specifiers: ['../transform/position'] },
    ], readme)).toEqual([]);
    expect(siblingImportOffenders([
      { rel: 'modules/tilemap/spawn.ts', specifiers: ['#modules/tmx/tmx'] },
      { rel: 'modules/audio/audio.ts', specifiers: ['#modules/tmx/index'] },
      { rel: 'modules/audio/audio-system.ts', specifiers: ['../tmx/index'] },
    ], readme)).toEqual([
      'modules/tilemap/spawn.ts → #modules/tmx/tmx (reach the module through #modules/tmx/index)',
      'modules/audio/audio.ts → #modules/tmx/index (tmx not documented in modules/audio/README.md)',
      'modules/audio/audio-system.ts → ../tmx/index (tmx not documented in modules/audio/README.md)',
    ]);
  });
});
