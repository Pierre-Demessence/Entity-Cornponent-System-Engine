import type { ExampleEntry, ExampleId } from '../../manifest';

import { LOADERS } from '../../loaders';
import { EXAMPLE_GROUPS, EXAMPLES } from '../../manifest';
import { bestMatch, filterWords, matchesFilter, moduleQuery } from './filter';

import './style.css';

type Teardown = () => void;

const REPO_TREE = 'https://github.com/Pierre-Demessence/Entity-Cornponent-System-Engine/tree/main';
const HUB_TITLE = 'ECS Examples';
/** Keys the browser would use to scroll the page, which a game wants for itself. */
const SCROLL_KEYS = new Set([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown']);
/** Elements whose own keyboard handling must keep working inside a prototype's UI. */
const NATIVE_KEY_TARGETS = 'input, select, textarea, button, a';
/** iPhone Safari cannot put an element other than a video in fullscreen. */
const canFullscreen = document.fullscreenEnabled && 'requestFullscreen' in HTMLElement.prototype;

const examplesById = new Map<string, ExampleEntry>(EXAMPLES.map(spec => [spec.id, spec]));

const root = document.getElementById('root');
if (!root)
  throw new Error('Hub root element is missing');

let currentTeardown: Teardown | null = null;
let loadToken = 0;
let filterQuery: string[] = [];
let overviewScroll = 0;
/** Set by a module tag, whose button the page change destroys, so focus has somewhere to land. */
let focusFilterOnRender = false;

function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&#39;');
}

/** The manifest's prose uses Markdown code spans; render those and escape the rest. */
function inlineCode(input: string): string {
  return escapeHtml(input).replace(/`([^`]+)`/g, '<code>$1</code>');
}

function membersOf(groupId: string): ExampleEntry[] {
  return EXAMPLES.filter(entry => entry.group === groupId);
}

function isShown(entry: ExampleEntry): boolean {
  return matchesFilter(entry, filterQuery);
}

function readRoute(): ExampleEntry | null {
  return examplesById.get(window.location.hash.slice(1).trim()) ?? null;
}

root.innerHTML = `
  <div class="shell">
    <aside class="sidebar">
      <div class="sidebar-head">
        <a class="brand" href="#">${HUB_TITLE}</a>
        <button class="menu-button" type="button" aria-expanded="false" aria-controls="exampleNav">Examples</button>
      </div>
      <div class="sidebar-body" id="exampleNav">
        <input class="filter" type="search" placeholder="Filter by name or module" aria-label="Filter examples by name or module" />
        <nav aria-label="Examples">
          ${EXAMPLE_GROUPS.map(group => `
            <section class="nav-group" data-group="${group.id}">
              <h2>${escapeHtml(group.title)}</h2>
              <ul>
                ${membersOf(group.id).map(entry => `
                  <li data-entry="${entry.id}"><a href="#${entry.id}">${escapeHtml(entry.title)}</a></li>
                `).join('')}
              </ul>
            </section>
          `).join('')}
          <p class="empty" hidden>No example matches.</p>
        </nav>
      </div>
    </aside>
    <main class="main"></main>
  </div>
`;

const shell = root.querySelector<HTMLElement>('.shell')!;
const main = root.querySelector<HTMLElement>('.main')!;
const nav = root.querySelector<HTMLElement>('nav')!;
const menuButton = root.querySelector<HTMLButtonElement>('.menu-button')!;
const filterInput = root.querySelector<HTMLInputElement>('.filter')!;

function setMenuOpen(open: boolean): void {
  shell.classList.toggle('nav-open', open);
  menuButton.setAttribute('aria-expanded', String(open));
}

menuButton.addEventListener('click', () => setMenuOpen(!shell.classList.contains('nav-open')));
// The hash does not change when the current example is picked again, so close the menu here.
nav.addEventListener('click', (event) => {
  if ((event.target as Element).closest('a'))
    setMenuOpen(false);
});

/** Hide what the filter rules out, in the sidebar and on the overview alike. */
function applyFilter(): void {
  for (const group of root!.querySelectorAll<HTMLElement>('[data-group]')) {
    let visible = 0;
    for (const item of group.querySelectorAll<HTMLElement>('[data-entry]')) {
      const entry = examplesById.get(item.dataset.entry!);
      item.hidden = !entry || !isShown(entry);
      if (!item.hidden)
        visible++;
    }
    group.hidden = visible === 0;
  }
  nav.querySelector<HTMLElement>('.empty')!.hidden = EXAMPLES.some(isShown);
  const activeFilter = main.querySelector<HTMLElement>('.active-filter');
  if (activeFilter) {
    activeFilter.hidden = filterQuery.length === 0;
    activeFilter.querySelector('code')!.textContent = filterInput.value.trim();
  }
}

function setFilter(value: string): void {
  filterInput.value = value;
  filterQuery = filterWords(value);
  applyFilter();
}

filterInput.addEventListener('input', () => setFilter(filterInput.value));

// The prototypes read keys from `window`; typing a filter must not drive the running game.
// A release is swallowed only when its press was, so a key held while clicking here still lets go.
const swallowedCodes = new Set<string>();
filterInput.addEventListener('keydown', (event) => {
  event.stopPropagation();
  swallowedCodes.add(event.code);
  if (event.key === 'Escape') {
    setFilter('');
  }
  else if (event.key === 'Enter') {
    const best = bestMatch(EXAMPLES, filterQuery);
    if (best)
      window.location.hash = best.id;
  }
});
filterInput.addEventListener('keyup', (event) => {
  if (swallowedCodes.delete(event.code))
    event.stopPropagation();
});

function markCurrent(id: string | null): void {
  for (const link of nav.querySelectorAll<HTMLAnchorElement>('a')) {
    if (id !== null && link.hash === `#${id}`)
      link.setAttribute('aria-current', 'page');
    else
      link.removeAttribute('aria-current');
  }
}

function cleanupRunningExample(): void {
  loadToken++;
  try {
    currentTeardown?.();
  }
  catch (error) {
    console.error('Failed to teardown running example', error);
  }
  currentTeardown = null;
}

function renderOverview(): void {
  cleanupRunningExample();
  document.title = HUB_TITLE;
  main.innerHTML = `
    <div class="overview">
      <p class="active-filter" hidden>Showing <code></code> <button type="button">Clear</button></p>
      ${EXAMPLE_GROUPS.map(group => `
        <section class="group" data-group="${group.id}">
          <h2>${escapeHtml(group.title)}</h2>
          <p class="blurb">${escapeHtml(group.blurb)}</p>
          <div class="cards">
            ${membersOf(group.id).map(entry => `
              <a class="card" href="#${entry.id}" data-entry="${entry.id}">
                <h3>${entry.challenge === undefined ? '' : `<span class="rung">#${entry.challenge}</span>`}${escapeHtml(entry.title)}</h3>
                <p>${inlineCode(entry.summary)}</p>
              </a>
            `).join('')}
          </div>
        </section>
      `).join('')}
    </div>
  `;
  const clear = main.querySelector<HTMLButtonElement>('.active-filter button')!;
  clear.addEventListener('click', () => setFilter(''));
  applyFilter();
  main.scrollTop = overviewScroll;
  if (focusFilterOnRender) {
    focusFilterOnRender = false;
    // On a phone the filter box is folded away in the menu; its Clear button stands in.
    (filterInput.checkVisibility() ? filterInput : clear).focus();
  }
}

function renderExample(spec: ExampleEntry): void {
  cleanupRunningExample();
  document.title = `${spec.title} · ${HUB_TITLE}`;
  main.innerHTML = `
    <article class="example">
      <header class="example-head">
        <h1>${escapeHtml(spec.title)}</h1>
        <div class="actions">
          <button class="button" type="button" data-action="restart">Restart</button>
          ${canFullscreen ? '<button class="button" type="button" data-action="fullscreen" aria-label="Fullscreen">⛶</button>' : ''}
        </div>
      </header>
      <p class="summary">${inlineCode(spec.summary)}</p>
      <p class="controls"><span>Controls</span> ${escapeHtml(spec.controls)}</p>
      ${spec.isolation ? `<p class="caution">${inlineCode(spec.isolation)}</p>` : ''}
      <div class="stage" tabindex="0" role="application" aria-label="${escapeHtml(spec.title)}"></div>
      <footer class="meta">
        <ul class="modules" aria-label="Modules used">
          ${spec.modules.map(name => `<li><button type="button" data-module="${escapeHtml(name)}" aria-label="Show examples using ${escapeHtml(name)}">${escapeHtml(name)}</button></li>`).join('')}
        </ul>
        <a href="${REPO_TREE}/examples/${spec.id}" target="_blank" rel="noopener">Source ↗</a>
      </footer>
    </article>
  `;

  const stage = main.querySelector<HTMLElement>('.stage')!;
  main.querySelector('[data-action="restart"]')!.addEventListener('click', () => void start(spec, stage));
  main.querySelector('[data-action="fullscreen"]')?.addEventListener('click', () => {
    const change = document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen();
    change.catch((error: unknown) => console.error('Fullscreen request failed', error));
  });
  // A module tag shows every example that uses the module.
  for (const tag of main.querySelectorAll<HTMLButtonElement>('[data-module]')) {
    tag.addEventListener('click', () => {
      setFilter(moduleQuery(tag.dataset.module!));
      overviewScroll = 0;
      focusFilterOnRender = true;
      window.location.hash = '';
    });
  }
  void start(spec, stage);
}

async function start(spec: ExampleEntry, stage: HTMLElement): Promise<void> {
  cleanupRunningExample();
  const token = loadToken;
  stage.replaceChildren();
  // Focus the game, not the link or button that started it, so Space and arrows reach it.
  stage.focus({ preventScroll: true });
  try {
    const module = await LOADERS[spec.id as ExampleId]();
    if (token !== loadToken)
      return;
    currentTeardown = module.start(stage);
  }
  catch (error) {
    if (token !== loadToken)
      return;
    console.error(`Failed to load or start ${spec.title}`, error);
    stage.replaceChildren();
    const message = document.createElement('p');
    message.className = 'stage-error';
    message.textContent = 'Could not start this example. See the console for details.';
    stage.append(message);
  }
}

function renderFromRoute(): void {
  if (main.querySelector('.overview'))
    overviewScroll = main.scrollTop;
  const spec = readRoute();
  setMenuOpen(false);
  markCurrent(spec?.id ?? null);
  if (spec) {
    main.scrollTop = 0;
    renderExample(spec);
  }
  else {
    renderOverview();
  }
}

// Keyboard input prevents every key's default on `window`, Tab included; stopping Tab
// before it gets there keeps the page navigable by keyboard while a game runs.
window.addEventListener('keydown', (event) => {
  if (event.key === 'Tab')
    event.stopPropagation();
}, { capture: true });
window.addEventListener('keydown', (event) => {
  if (!currentTeardown || !SCROLL_KEYS.has(event.key))
    return;
  const target = event.target as Element | null;
  if (!target?.closest?.('.stage') || target.closest(NATIVE_KEY_TARGETS))
    return;
  event.preventDefault();
});
window.addEventListener('hashchange', renderFromRoute);
window.addEventListener('beforeunload', cleanupRunningExample);

renderFromRoute();
