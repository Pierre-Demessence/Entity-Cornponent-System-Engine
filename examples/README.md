# ECS Engine Examples

This folder hosts small example projects built on top of `@pierre/ecs`.
They exist to **validate** the engine's claim of being domain-neutral — if
an example needs to modify `src/`, the engine has a layering
bug and the example is on hold until the bug is fixed.

## Examples

Each subfolder of this directory is one runnable example. Open the folder
to read its code; what each one proves (the engine assumption it breaks)
is in its `examples/manifest.ts` entry; the games still to build are in the
[roadmap](../docs/roadmap.md), which follows the
[20 Games Challenge](https://20_games_challenge.gitlab.io/) game list in order.

Engine gaps surfaced while building these examples are recorded centrally
in the backlog's [untriaged engine gaps](../docs/backlog.md#untriaged-engine-gaps).

## The catalogue and the mount contract

[`manifest.ts`](manifest.ts) is the one list of prototypes — id, title, summary,
controls, group, the modules each imports — and [`loaders.ts`](loaders.ts) holds
the literal `import()` for each. The hub and the documentation site's
[Examples section](../website/src/components/ExampleStage.astro) both read them,
and `scripts/examples.test.ts` fails when they disagree with the directories
here. To add a prototype: add its manifest entry, its loader, and its workspace
dependency in `hub/package.json`.

Every prototype's `src/main.ts` exports `start(container: HTMLElement): () => void`:
it mounts into the element it is given and returns a teardown that stops every
loop and listener it started. That contract is what lets a foreign page host a
prototype, so keep to it:

- mount only into `container` — never `document.body` or a hard-coded id;
- ship no global CSS (a stylesheet is fine if every rule is scoped to a class the
  prototype owns; global `html, body` rules belong in its own `index.html`);
- start on being called — the host decides when — and clean up completely when
  the teardown runs, because the site starts and stops a prototype as the reader
  scrolls, switches tabs and presses Restart.

The standalone shell (`index.html` plus its Vite app) still works on its own; it
is one more host of the same contract.

## Rules for examples

These mirror the guiding rules from the prototype roadmap. They are
non-negotiable:

1. **The engine stays byte-identical.** An example imports `@pierre/ecs`
   unchanged. If it can't, stop the example, land the engine change
   through a normal plan/review loop, resume.

2. **One mechanic, one screen.** No menus, no save system, minimal
   polish. Add audio only when it is part of the mechanic being proven.
   Target: < 500–1000 lines of app code per example (see the per-rung
   targets in the roadmap).

3. **Each example must break at least one engine assumption.** Otherwise
   it proves nothing. See the roadmap's "ladder" section for which
   assumption each planned example breaks.

4. **Consumable via the public import path.** Examples depend on
   `@pierre/ecs` via the same path external users would use, not via a
   relative path into `../../src`. This catches packaging mistakes
   before any public release.

5. **Log engine gaps.** After each example, record anything `@pierre/ecs`
   lacked (or an existing surface that had to be extended) in the
   backlog's [untriaged engine gaps](../docs/backlog.md#untriaged-engine-gaps) — symptom
   only. A separate triage pass decides which gaps become modules.

## Layout (once examples start landing)

```text
packages/ecs/examples/
├── README.md                 ← this file
├── snake/                    ← Rung 1
│   ├── package.json          ← name: @pierre/ecs-example-snake
│   ├── index.html
│   ├── vite.config.ts
│   └── src/
│       └── main.ts
├── asteroids/                ← Rung 2
│   └── ...
└── platformer-3d/            ← Rung 7
    └── ...
```

## Running an example

Workspaces are configured (root `package.json` has
`"workspaces": ["packages/*", "packages/ecs/examples/*"]`).

### Hub mode (single dev server)

Run every example from one page, grouped like the site's Examples
section, with a filter by name or module. Clicking a module tag on an
example lists every example that uses it (`module:<name>` in the filter):

```sh
# From repository root
npm run dev -w @pierre/ecs-examples-hub
```

This serves `examples/hub/` at <http://localhost:5177>.

### Standalone mode (per example)

```sh
# Install workspace dependencies (first time only)
npm install

# Run a specific example's dev server
npm run dev -w @pierre/ecs-example-<name>

# Build-check a specific example
npm run build -w @pierre/ecs-example-<name>
```

## Related documents

- [`../docs/roadmap.md`](../docs/roadmap.md) — the games built next.
- [`../docs/backlog.md`](../docs/backlog.md) — open engine work and untriaged gaps.
- [`../docs/extending-the-engine.md`](../docs/extending-the-engine.md) —
  Rule-of-Three promotion policy and failure modes to avoid.
