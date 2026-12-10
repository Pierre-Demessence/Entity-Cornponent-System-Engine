import type { EntityId } from '#entity-id';
import type { FrameStats } from '../stats';
import type { EntityListing } from './inspector';

import { drawStatsOverlay } from '../stats';
import { MAX_ENTITY_ROWS } from './inspector';

/** A section of the debug panel, each folded and unfolded on its own. */
export type DebugPanelSection = 'entities' | 'frame' | 'gizmos' | 'systems';

/** One system's timing, in ms. */
export interface DebugPanelSystem {
  readonly name: string;
  readonly avgMs: number;
  readonly lastMs: number;
  readonly maxMs: number;
}

/** Everything the panel shows at one refresh. */
export interface DebugPanelSnapshot {
  /** The entity listing; `undefined` while the entities section is folded, so the world is not walked. */
  readonly entities: EntityListing | undefined;
  /** Names offered by the entity filter. */
  readonly filterOptions: { readonly components: readonly string[]; readonly tags: readonly string[] };
  /** Frame times, drawn with `drawStatsOverlay`; its counters are listed too. */
  readonly frame: FrameStats;
  readonly groups: readonly { readonly enabled: boolean; readonly name: string }[];
  /** Tick times, drawn as the readout's `logic` line. */
  readonly logic?: FrameStats;
  /** In any order; the panel sorts them by average cost. */
  readonly systems: readonly DebugPanelSystem[];
  /** Sum of each system's last duration. */
  readonly tickMs: number;
}

/** What the panel reports back; every handler is optional. */
export interface DebugPanelHandlers {
  onClose?: () => void;
  onFilter?: (name: string) => void;
  onGroup?: (name: string, enabled: boolean) => void;
  onSearch?: (text: string) => void;
  onSection?: (section: DebugPanelSection, open: boolean) => void;
  onSelect?: (id: EntityId) => void;
}

const STATS_LINE_H = 14;
const STATS_PAD = 6;
const GRAPH_H = 40;

/** Class on the panel's root element; every style rule is scoped under it. */
export const DEBUG_PANEL_CLASS = 'ecs-debug';

/** The panel's styles, scoped under {@link DEBUG_PANEL_CLASS}. */
export const DEBUG_PANEL_CSS = `
.ecs-debug {
  --bg: #0e1118; --line: #2c3342; --text: #d9dee8; --dim: #8992a5;
  --hover: #1f2635; --pick: #24406b; --bar: #2f5d9a; --gone: #ff9a76;
  position: fixed; z-index: 2147483000; box-sizing: border-box; display: flex; flex-direction: column;
  background: var(--bg); color: var(--text); font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  border: 1px solid var(--line); overflow: hidden;
  top: 0; right: 0; bottom: 0; width: 340px; border-width: 0 0 0 1px;
}
@media (max-width: 600px) {
  .ecs-debug { top: auto; left: 0; width: auto; height: 55dvh; border-width: 1px 0 0 0; }
}
.ecs-debug[hidden], .ecs-debug [hidden] { display: none !important; }
.ecs-debug *, .ecs-debug *::before, .ecs-debug *::after { box-sizing: border-box; }
.ecs-debug button, .ecs-debug input, .ecs-debug select { font: inherit; color: inherit; }
.ecs-debug .head { display: flex; align-items: center; justify-content: space-between; padding: 4px 4px 4px 10px; border-bottom: 1px solid var(--line); }
.ecs-debug .head b { font-weight: 600; letter-spacing: 0.04em; }
.ecs-debug .close { background: none; border: 0; padding: 2px 8px; font-size: 16px; line-height: 1; cursor: pointer; color: var(--dim); border-radius: 3px; }
.ecs-debug .close:hover, .ecs-debug .close:focus-visible { color: var(--text); background: var(--hover); }
.ecs-debug .body { flex: 1; overflow: auto; overscroll-behavior: contain; }
.ecs-debug details { border-bottom: 1px solid var(--line); }
.ecs-debug summary { display: flex; justify-content: space-between; gap: 8px; padding: 6px 10px; cursor: pointer; user-select: none; font-weight: 600; }
.ecs-debug summary:hover { background: var(--hover); }
.ecs-debug summary .aside { font-weight: 400; color: var(--dim); font-variant-numeric: tabular-nums; }
.ecs-debug .section { padding: 2px 10px 10px; }
.ecs-debug canvas { display: block; width: 100%; }
.ecs-debug table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.ecs-debug th { color: var(--dim); font-weight: 400; text-align: right; padding: 2px 0 2px 8px; white-space: nowrap; }
.ecs-debug th:first-child { text-align: left; padding-left: 0; }
.ecs-debug td { text-align: right; padding: 2px 0 2px 8px; white-space: nowrap; vertical-align: top; }
.ecs-debug td.name { text-align: left; padding-left: 0; white-space: normal; word-break: break-all; position: relative; }
.ecs-debug td.name span { position: relative; }
.ecs-debug td.name i { position: absolute; left: 0; top: 2px; bottom: 2px; background: var(--bar); opacity: 0.55; border-radius: 2px; }
.ecs-debug .groups { display: flex; flex-wrap: wrap; gap: 2px 14px; }
.ecs-debug .groups label { display: flex; align-items: center; gap: 6px; padding: 3px 0; cursor: pointer; word-break: break-all; }
.ecs-debug .groups input { margin: 0; accent-color: #5b8fd6; }
.ecs-debug .empty { color: var(--dim); }
.ecs-debug .find { display: flex; gap: 6px; margin-bottom: 6px; }
.ecs-debug .find select, .ecs-debug .find input { min-width: 0; background: #0b0e14; border: 1px solid var(--line); border-radius: 3px; padding: 3px 5px; }
.ecs-debug .find select { flex: 3; }
.ecs-debug .find input { flex: 2; }
.ecs-debug .cap { color: var(--dim); margin: 0 0 4px; }
.ecs-debug .rows { max-height: 220px; overflow: auto; border: 1px solid var(--line); border-radius: 3px; }
.ecs-debug .row { display: flex; gap: 10px; width: 100%; text-align: left; background: none; border: 0; padding: 2px 6px; cursor: pointer; }
.ecs-debug .row:hover, .ecs-debug .row:focus-visible { background: var(--hover); outline: none; }
.ecs-debug .row[aria-current="true"] { background: var(--pick); }
.ecs-debug .row .id { flex: none; min-width: 5ch; font-variant-numeric: tabular-nums; }
.ecs-debug .row .of { color: var(--dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ecs-debug .pick { margin-top: 8px; }
.ecs-debug .pick h3 { margin: 0 0 4px; font-size: inherit; display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; }
.ecs-debug .tag { color: var(--dim); border: 1px solid var(--line); border-radius: 3px; padding: 0 4px; font-weight: 400; }
.ecs-debug .gone { color: var(--gone); }
.ecs-debug .comp { color: var(--dim); margin: 4px 0 0; }
.ecs-debug dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 0 10px; }
.ecs-debug dt { padding-left: 10px; }
.ecs-debug dd { margin: 0; word-break: break-all; }
`;

/**
 * Renders {@link DebugPanelSnapshot}s into a panel. It owns its DOM and its
 * `<style>` element, holds no timers and reads no world: the caller decides
 * when to refresh and acts on the {@link DebugPanelHandlers}. All text is set
 * through `textContent`.
 */
/**
 * Renders {@link DebugPanelSnapshot}s into a panel. It owns its DOM and its
 * `<style>` element, holds no timers and reads no world: the caller decides
 * when to refresh and acts on the {@link DebugPanelHandlers}. All text is set
 * through `textContent`. Rows and checkboxes are kept across refreshes, so
 * scrolling, focus and clicks survive a refresh. Set `root.hidden` to hide it.
 */
export class DebugPanelView {
  private readonly canvas: HTMLCanvasElement;
  private readonly cap: HTMLElement;
  private readonly details = new Map<DebugPanelSection, HTMLDetailsElement>();
  private readonly empty: HTMLElement;
  private readonly filter: HTMLSelectElement;
  private filterKey = '';
  private frameSize = '';
  private readonly groupsBody: HTMLElement;
  private readonly handlers: DebugPanelHandlers;
  private readonly pick: HTMLElement;
  private pickKey = '';
  readonly root: HTMLElement;
  private readonly rows: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly style: HTMLStyleElement;
  private readonly systemsAside: HTMLElement;
  private readonly systemsBody: HTMLElement;

  constructor(parent: HTMLElement, handlers: DebugPanelHandlers = {}, open: readonly DebugPanelSection[] = ['frame', 'systems', 'gizmos']) {
    const doc = parent.ownerDocument;
    this.handlers = handlers;
    this.style = el(doc, 'style');
    this.style.textContent = DEBUG_PANEL_CSS;
    doc.head.append(this.style);

    this.root = el(doc, 'div', DEBUG_PANEL_CLASS);
    this.root.setAttribute('role', 'region');
    this.root.setAttribute('aria-label', 'Debug');
    const head = el(doc, 'div', 'head');
    const title = el(doc, 'b');
    title.textContent = 'Debug';
    const close = el(doc, 'button', 'close');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close debug panel');
    close.addEventListener('click', () => this.handlers.onClose?.());
    head.append(title, close);
    const body = el(doc, 'div', 'body');
    this.root.append(head, body);

    const section = (key: DebugPanelSection, label: string): { content: HTMLElement; summary: HTMLElement } => {
      const details = el(doc, 'details');
      const summary = el(doc, 'summary');
      const name = el(doc, 'span');
      name.textContent = label;
      summary.append(name);
      const content = el(doc, 'div', 'section');
      details.append(summary, content);
      details.open = open.includes(key);
      // Browsers fire 'toggle' for the initial open state too; report only real changes.
      let reported = details.open;
      details.addEventListener('toggle', () => {
        if (details.open === reported)
          return;
        reported = details.open;
        this.handlers.onSection?.(key, details.open);
      });
      body.append(details);
      this.details.set(key, details);
      return { content, summary };
    };
    const frame = section('frame', 'Frame');
    const systems = section('systems', 'Systems');
    const gizmos = section('gizmos', 'Gizmos');
    const entities = section('entities', 'Entities');

    this.canvas = el(doc, 'canvas');
    frame.content.append(this.canvas);
    this.systemsAside = el(doc, 'span', 'aside');
    systems.summary.append(this.systemsAside);
    this.systemsBody = systems.content;
    this.groupsBody = el(doc, 'div', 'groups');
    gizmos.content.append(this.groupsBody);
    this.groupsBody.addEventListener('change', (event) => {
      const box = event.target as HTMLInputElement;
      if (box.dataset.group !== undefined)
        this.handlers.onGroup?.(box.dataset.group, box.checked);
    });

    const find = el(doc, 'div', 'find');
    this.filter = el(doc, 'select');
    this.filter.setAttribute('aria-label', 'Filter by component or tag');
    this.filter.addEventListener('change', () => this.handlers.onFilter?.(this.filter.value));
    this.search = el(doc, 'input');
    this.search.type = 'search';
    this.search.placeholder = 'id';
    this.search.setAttribute('aria-label', 'Find by id');
    this.search.addEventListener('input', () => this.handlers.onSearch?.(this.search.value));
    find.append(this.filter, this.search);
    this.cap = el(doc, 'p', 'cap');
    this.empty = el(doc, 'p', 'empty');
    this.rows = el(doc, 'div', 'rows');
    this.rows.addEventListener('click', (event) => {
      const row = (event.target as Element).closest<HTMLElement>('.row');
      if (row?.dataset.id !== undefined)
        this.handlers.onSelect?.(Number(row.dataset.id) as EntityId);
    });
    this.pick = el(doc, 'div', 'pick');
    for (const part of [this.cap, this.empty, this.rows, this.pick]) part.hidden = true;
    entities.content.append(find, this.cap, this.empty, this.rows, this.pick);

    parent.append(this.root);
  }

  /** Removes the panel and its `<style>` element. */
  dispose(): void {
    this.root.remove();
    this.style.remove();
  }

  private drawFrame(snapshot: DebugPanelSnapshot): void {
    const cssW = this.canvas.clientWidth || 318;
    const lines = 3 + (snapshot.logic ? 1 : 0) + (hasHeapReadout() ? 1 : 0) + snapshot.frame.counters.size;
    const cssH = lines * STATS_LINE_H + GRAPH_H + STATS_PAD * 3;
    const dpr = globalThis.devicePixelRatio || 1;
    const size = `${cssW}x${cssH}@${dpr}`;
    if (size !== this.frameSize) {
      this.frameSize = size;
      this.canvas.style.height = `${cssH}px`;
      this.canvas.width = Math.round(cssW * dpr);
      this.canvas.height = Math.round(cssH * dpr);
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx)
      return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    drawStatsOverlay(ctx, snapshot.frame, {
      graphHeight: GRAPH_H,
      graphWidth: cssW - STATS_PAD * 2,
      logic: snapshot.logic,
      x: 0,
      y: 0,
    });
  }

  /** Whether a section is unfolded. */
  isOpen(section: DebugPanelSection): boolean {
    return this.details.get(section)?.open ?? false;
  }

  private renderEntities(listing: EntityListing | undefined): void {
    const doc = this.root.ownerDocument;
    if (!listing) {
      for (const part of [this.cap, this.empty, this.rows, this.pick]) part.hidden = true;
      this.pickKey = '';
      return;
    }
    this.cap.hidden = listing.total <= MAX_ENTITY_ROWS;
    this.cap.textContent = this.cap.hidden ? '' : `First ${MAX_ENTITY_ROWS} of ${listing.total.toLocaleString('en')}`;
    this.empty.hidden = listing.rows.length > 0;
    this.empty.textContent = this.filter.value === '' && this.search.value.trim() === '' ? 'No entities' : 'No match';
    this.rows.hidden = listing.rows.length === 0;

    const rows = this.rows.children;
    listing.rows.forEach((entity, i) => {
      let row = rows[i] as HTMLButtonElement | undefined;
      if (!row) {
        row = el(doc, 'button', 'row');
        row.type = 'button';
        row.append(el(doc, 'span', 'id'), el(doc, 'span', 'of'));
        this.rows.append(row);
      }
      row.dataset.id = String(entity.id);
      row.setAttribute('aria-current', String(entity.id === listing.selection?.id));
      setText(row.firstElementChild, entity.label);
      setText(row.lastElementChild, entity.summary);
    });
    while (rows.length > listing.rows.length) this.rows.lastElementChild?.remove();

    const pick = listing.selection;
    const key = pick ? JSON.stringify(pick) : '';
    if (key === this.pickKey)
      return;
    this.pickKey = key;
    this.pick.hidden = !pick;
    if (!pick) {
      this.pick.replaceChildren();
      return;
    }
    const h = el(doc, 'h3');
    const id = el(doc, 'span');
    id.textContent = pick.label;
    h.append(id);
    if (!pick.alive) {
      const gone = el(doc, 'span', 'gone');
      gone.textContent = 'destroyed';
      h.append(gone);
      this.pick.replaceChildren(h);
      return;
    }
    for (const tag of pick.tags) {
      const chip = el(doc, 'span', 'tag');
      chip.textContent = tag;
      h.append(chip);
    }
    const parts: HTMLElement[] = [h];
    for (const component of pick.components) {
      const name = el(doc, 'div', 'comp');
      name.textContent = component.name;
      const dl = el(doc, 'dl');
      for (const [field, value] of component.fields) {
        const dt = el(doc, 'dt');
        dt.textContent = field;
        const dd = el(doc, 'dd');
        dd.textContent = value;
        dl.append(dt, dd);
      }
      parts.push(name, dl);
    }
    this.pick.replaceChildren(...parts);
  }

  private renderFilter(snapshot: DebugPanelSnapshot): void {
    const { components, tags } = snapshot.filterOptions;
    const key = `${components.join('\n')}\n\n${tags.join('\n')}`;
    if (key === this.filterKey)
      return;
    this.filterKey = key;
    const doc = this.root.ownerDocument;
    const current = this.filter.value;
    const all = el(doc, 'option');
    all.value = '';
    all.textContent = 'All entities';
    const groups: HTMLElement[] = [all];
    for (const [label, names] of [['Components', components], ['Tags', tags]] as const) {
      if (names.length === 0)
        continue;
      const group = el(doc, 'optgroup');
      group.label = label;
      for (const name of names) {
        const option = el(doc, 'option');
        option.value = name;
        option.textContent = name;
        group.append(option);
      }
      groups.push(group);
    }
    this.filter.replaceChildren(...groups);
    this.filter.value = current;
    if (this.filter.value !== current) {
      this.filter.value = '';
      this.handlers.onFilter?.('');
    }
  }

  private renderGroups(snapshot: DebugPanelSnapshot): void {
    const doc = this.root.ownerDocument;
    if (snapshot.groups.length === 0) {
      const empty = el(doc, 'span', 'empty');
      empty.textContent = 'No groups yet';
      this.groupsBody.replaceChildren(empty);
      return;
    }
    const labels = this.groupsBody.querySelectorAll('label');
    if (labels.length === 0)
      this.groupsBody.replaceChildren();
    snapshot.groups.forEach((group, i) => {
      let label = labels[i];
      if (!label) {
        label = el(doc, 'label');
        const box = el(doc, 'input');
        box.type = 'checkbox';
        label.append(box, el(doc, 'span'));
        this.groupsBody.append(label);
      }
      const box = label.firstElementChild as HTMLInputElement;
      box.checked = group.enabled;
      box.dataset.group = group.name;
      setText(label.lastElementChild, group.name);
    });
    for (let i = labels.length - 1; i >= snapshot.groups.length; i--) labels[i]?.remove();
  }

  private renderSystems(snapshot: DebugPanelSnapshot): void {
    const doc = this.root.ownerDocument;
    const sorted = [...snapshot.systems].sort((a, b) => b.avgMs - a.avgMs);
    const first = sorted[0];
    this.systemsAside.textContent = first ? `${snapshot.tickMs.toFixed(2)} ms` : '';
    if (!first) {
      const empty = el(doc, 'span', 'empty');
      empty.textContent = 'No scheduler';
      this.systemsBody.replaceChildren(empty);
      return;
    }
    // A plain table without controls: rebuilding it each refresh loses nothing the user holds.
    const top = Math.max(first.avgMs, 1e-9);
    const table = el(doc, 'table');
    const head = el(doc, 'tr');
    for (const text of ['system', 'avg ms', 'max ms']) {
      const th = el(doc, 'th');
      th.textContent = text;
      head.append(th);
    }
    table.append(head);
    for (const system of sorted) {
      const tr = el(doc, 'tr');
      const name = el(doc, 'td', 'name');
      const bar = el(doc, 'i');
      bar.style.width = `${(system.avgMs / top) * 100}%`;
      const text = el(doc, 'span');
      text.textContent = system.name;
      name.append(bar, text);
      const avg = el(doc, 'td');
      avg.textContent = system.avgMs.toFixed(3);
      const max = el(doc, 'td');
      max.textContent = system.maxMs.toFixed(3);
      tr.append(name, avg, max);
      table.append(tr);
    }
    this.systemsBody.replaceChildren(table);
  }

  /** Redraws every section from `snapshot`; the filter and search fields keep what the user typed. */
  update(snapshot: DebugPanelSnapshot): void {
    if (this.isOpen('frame'))
      this.drawFrame(snapshot);
    this.renderSystems(snapshot);
    this.renderGroups(snapshot);
    this.renderFilter(snapshot);
    this.renderEntities(snapshot.entities);
  }
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className)
    node.className = className;
  return node;
}

function setText(node: Element | null, text: string): void {
  if (node && node.textContent !== text)
    node.textContent = text;
}

/** Whether `drawStatsOverlay` adds its heap line, which it does when `performance.memory` is set. */
function hasHeapReadout(): boolean {
  return typeof performance !== 'undefined' && Boolean((performance as { memory?: unknown }).memory);
}
