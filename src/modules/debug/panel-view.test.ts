import type { EntityId } from '#entity-id';
import type { EntityListing } from './inspector';
import type { DebugPanelSnapshot } from './panel-view';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FrameStats } from '../stats';
import { MAX_ENTITY_ROWS } from './inspector';
import { DEBUG_PANEL_CLASS, DebugPanelView } from './panel-view';

const id = (n: number): EntityId => n as EntityId;

function snapshot(overrides: Partial<DebugPanelSnapshot> = {}): DebugPanelSnapshot {
  return {
    entities: undefined,
    filterOptions: { components: ['position'], tags: ['player'] },
    frame: new FrameStats(),
    groups: [],
    systems: [],
    tickMs: 0,
    ...overrides,
  };
}

function listing(overrides: Partial<EntityListing> = {}): EntityListing {
  return {
    rows: [{ id: id(0), label: '0v0', summary: 'position' }, { id: id(1), label: '1v0', summary: 'player' }],
    selection: undefined,
    total: 2,
    ...overrides,
  };
}

let view: DebugPanelView | undefined;
// jsdom has no 2D context; the panel skips the frame graph without one.
beforeEach(() => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null));
afterEach(() => {
  view?.dispose();
  vi.restoreAllMocks();
});

describe('debugPanelView', () => {
  it('adds its root and style, and dispose removes both', () => {
    view = new DebugPanelView(document.body);
    expect(document.querySelectorAll(`.${DEBUG_PANEL_CLASS}`)).toHaveLength(1);
    expect(document.head.querySelectorAll('style')).toHaveLength(1);
    view.dispose();
    expect(document.querySelector(`.${DEBUG_PANEL_CLASS}`)).toBeNull();
    expect(document.head.querySelector('style')).toBeNull();
    view = undefined;
  });

  it('lists systems by average cost, highest first, with the tick total', () => {
    view = new DebugPanelView(document.body);
    view.update(snapshot({
      tickMs: 1.1,
      systems: [
        { name: 'cheap', avgMs: 0.1, lastMs: 0.1, maxMs: 0.2 },
        { name: 'costly', avgMs: 0.9, lastMs: 1, maxMs: 2 },
      ],
    }));
    const names = [...view.root.querySelectorAll('td.name')].map(td => td.textContent);
    expect(names).toEqual(['costly', 'cheap']);
    expect(view.root.textContent).toContain('1.10 ms');
  });

  it('shows names as text, never as markup', () => {
    view = new DebugPanelView(document.body);
    view.update(snapshot({ systems: [{ name: '<img src=x onerror=alert(1)>', avgMs: 1, lastMs: 1, maxMs: 1 }] }));
    expect(view.root.querySelector('img')).toBeNull();
    expect(view.root.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('reports gizmo group switches', () => {
    const onGroup = vi.fn();
    view = new DebugPanelView(document.body, { onGroup });
    view.update(snapshot({ groups: [{ name: 'physics', enabled: true }] }));
    const box = view.root.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    box.click();
    expect(onGroup).toHaveBeenCalledWith('physics', false);
  });

  it('reports a picked row and marks the selection', () => {
    const onSelect = vi.fn();
    view = new DebugPanelView(document.body, { onSelect }, ['entities']);
    view.update(snapshot({ entities: listing({ selection: { id: id(1), alive: true, components: [{ name: 'position', fields: [['x', '1']] }], label: '1v0', tags: ['player'] } }) }));
    const rows = view.root.querySelectorAll<HTMLButtonElement>('.row');
    expect(rows[1]!.getAttribute('aria-current')).toBe('true');
    rows[0]!.click();
    expect(onSelect).toHaveBeenCalledWith(0);
    expect(view.root.querySelector('.pick')!.textContent).toBe('1v0playerpositionx1');
  });

  it('says when the selection is destroyed', () => {
    view = new DebugPanelView(document.body, {}, ['entities']);
    view.update(snapshot({ entities: listing({ selection: { id: id(7), alive: false, label: '7v0' } }) }));
    expect(view.root.querySelector('.gone')!.textContent).toBe('destroyed');
  });

  it('states the cap only when rows were left out', () => {
    view = new DebugPanelView(document.body, {}, ['entities']);
    view.update(snapshot({ entities: listing() }));
    expect(view.root.querySelector('.cap:not([hidden])')).toBeNull();
    view.update(snapshot({ entities: listing({ total: MAX_ENTITY_ROWS + 1 }) }));
    expect(view.root.querySelector('.cap')!.textContent).toBe(`First ${MAX_ENTITY_ROWS} of ${MAX_ENTITY_ROWS + 1}`);
  });

  it('keeps the chosen filter across refreshes and reports changes', () => {
    const onFilter = vi.fn();
    const onSearch = vi.fn();
    view = new DebugPanelView(document.body, { onFilter, onSearch }, ['entities']);
    view.update(snapshot({ entities: listing() }));
    const select = view.root.querySelector('select')!;
    select.value = 'player';
    select.dispatchEvent(new Event('change'));
    expect(onFilter).toHaveBeenCalledWith('player');
    view.update(snapshot({ entities: listing(), filterOptions: { components: ['position', 'velocity'], tags: ['player'] } }));
    expect(select.value).toBe('player');
    const search = view.root.querySelector('input[type=search]') as HTMLInputElement;
    search.value = '1';
    search.dispatchEvent(new Event('input'));
    expect(onSearch).toHaveBeenCalledWith('1');
  });

  it('reports folding and closing', () => {
    const onSection = vi.fn();
    const onClose = vi.fn();
    view = new DebugPanelView(document.body, { onClose, onSection });
    expect(view.isOpen('entities')).toBe(false);
    view.root.querySelector<HTMLButtonElement>('.close')!.click();
    expect(onClose).toHaveBeenCalledOnce();
    const details = view.root.querySelectorAll('details')[3]!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    expect(onSection).toHaveBeenCalledWith('entities', true);
  });

  it('keeps rows, checkboxes and the list scroll across refreshes', () => {
    view = new DebugPanelView(document.body, {}, ['gizmos', 'entities']);
    const snap = snapshot({ entities: listing(), groups: [{ name: 'a', enabled: true }] });
    view.update(snap);
    const row = view.root.querySelector('.row');
    const box = view.root.querySelector('input[type=checkbox]');
    const list = view.root.querySelector<HTMLElement>('.rows')!;
    list.scrollTop = 40;
    view.update(snapshot({ entities: listing({ rows: [{ id: id(0), label: '0v0', summary: 'velocity' }] }), groups: [{ name: 'a', enabled: false }] }));
    expect(view.root.querySelector('.row')).toBe(row);
    expect(row!.textContent).toBe('0v0velocity');
    expect(view.root.querySelectorAll('.row')).toHaveLength(1);
    expect(view.root.querySelector('input[type=checkbox]')).toBe(box);
    expect((box as HTMLInputElement).checked).toBe(false);
    expect(view.root.querySelector('.rows')).toBe(list);
    expect(list.scrollTop).toBe(40);
  });

  it('tells an empty world from an empty match, and shows empty sections', () => {
    view = new DebugPanelView(document.body, {}, ['entities']);
    view.update(snapshot({ entities: listing({ rows: [], total: 0 }) }));
    const empty = (): string | null => view!.root.querySelector<HTMLElement>('p.empty:not([hidden])')?.textContent ?? null;
    expect(empty()).toBe('No entities');
    const search = view.root.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = '9';
    view.update(snapshot({ entities: listing({ rows: [], total: 0 }) }));
    expect(empty()).toBe('No match');
    expect(search.value).toBe('9');
    expect(view.root.textContent).toContain('No scheduler');
    expect(view.root.textContent).toContain('No groups yet');
  });

  it('falls back to all entities, and says so, when the chosen filter disappears', () => {
    const onFilter = vi.fn();
    view = new DebugPanelView(document.body, { onFilter }, ['entities']);
    view.update(snapshot());
    const select = view.root.querySelector('select')!;
    select.value = 'player';
    view.update(snapshot({ filterOptions: { components: ['position'], tags: [] } }));
    expect(select.value).toBe('');
    expect(onFilter).toHaveBeenCalledWith('');
  });

  it('can be hidden', () => {
    view = new DebugPanelView(document.body);
    expect(getComputedStyle(view.root).display).toBe('flex');
    view.root.hidden = true;
    expect(getComputedStyle(view.root).display).toBe('none');
  });
});
