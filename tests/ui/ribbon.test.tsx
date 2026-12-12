// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Ribbon, type RibbonTab } from '../../src/ui/shell/Ribbon';

afterEach(cleanup);

const icon = <svg aria-hidden="true" />;

function tabs(over: Partial<Record<'add' | 'dark', () => void>> = {}): RibbonTab[] {
  return [
    {
      id: 'home', label: 'Home', groups: [
        { id: 'data', label: 'Data', commands: [{ id: 'add', label: 'Add data', icon, onSelect: over.add ?? (() => {}) }] },
        {
          id: 'export', label: 'Export', commands: [{
            id: 'export', label: 'Export', icon, menu: [
              { label: 'This page as PNG', onSelect: () => {} },
              { label: 'Report as PDF', onSelect: () => {} },
            ],
          }],
        },
      ],
    },
    { id: 'insert', label: 'Insert', groups: [] },
    {
      id: 'view', label: 'View', groups: [{
        id: 'theme', label: 'Theme', commands: [
          { id: 'light', label: 'Light', icon, size: 'small', pressed: true, onSelect: () => {} },
          { id: 'dark', label: 'Dark', icon, size: 'small', pressed: false, onSelect: over.dark ?? (() => {}) },
        ],
      }],
    },
  ];
}

test('ribbonTabsAreAnAccessibleTablist', () => {
  render(<Ribbon tabs={tabs()} />);
  const list = screen.getByRole('tablist', { name: 'Ribbon' });
  const all = within(list).getAllByRole('tab');
  // A tab with no groups yet is not shown.
  expect(all.map((t) => t.textContent)).toEqual(['Home', 'View']);
  expect(all[0].getAttribute('aria-selected')).toBe('true');
  expect(all[0].tabIndex).toBe(0);
  expect(all[1].tabIndex).toBe(-1);
  const panel = screen.getByRole('tabpanel');
  expect(panel.getAttribute('aria-labelledby')).toBe(all[0].id);
  expect(all[0].getAttribute('aria-controls')).toBe(panel.id);
  expect(within(panel).getByRole('group', { name: 'Data' })).toBeTruthy();
  expect(within(panel).getByRole('group', { name: 'Export' })).toBeTruthy();
});

test('ribbonArrowKeysMoveBetweenTabs', () => {
  render(<Ribbon tabs={tabs()} />);
  const [home, view] = screen.getAllByRole('tab');
  home.focus();
  fireEvent.keyDown(home, { key: 'ArrowRight' });
  expect(view.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(view);
  expect(screen.getByRole('group', { name: 'Theme' })).toBeTruthy();
  fireEvent.keyDown(view, { key: 'ArrowRight' }); // wraps
  expect(home.getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(home, { key: 'End' });
  expect(view.getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(view, { key: 'Home' });
  expect(home.getAttribute('aria-selected')).toBe('true');
  fireEvent.click(view);
  expect(view.getAttribute('aria-selected')).toBe('true');
});

test('ribbonCommandsRunAndShowState', () => {
  const add = vi.fn();
  const dark = vi.fn();
  render(<Ribbon tabs={tabs({ add, dark })} />);
  fireEvent.click(screen.getByRole('button', { name: 'Add data' }));
  expect(add).toHaveBeenCalledTimes(1);

  const exp = screen.getByRole('button', { name: 'Export' });
  expect(exp.getAttribute('aria-haspopup')).toBe('menu');
  fireEvent.click(exp);
  expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['This page as PNG', 'Report as PDF']);
  fireEvent.keyDown(screen.getAllByRole('menuitem')[0], { key: 'Escape' });

  fireEvent.click(screen.getByRole('tab', { name: 'View' }));
  expect(screen.getByRole('button', { name: 'Light' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
  expect(dark).toHaveBeenCalledTimes(1);
});

test('busyCommandKeepsFocusAndIgnoresClicks', () => {
  const add = vi.fn();
  const busy: RibbonTab[] = [{
    id: 'home', label: 'Home', groups: [{
      id: 'data', label: 'Data', commands: [{ id: 'add', label: 'Add data', icon, onSelect: add, busy: true, busyLabel: 'Adding data' }],
    }],
  }];
  render(<Ribbon tabs={busy} />);
  const btn = screen.getByRole('button', { name: 'Adding data' }) as HTMLButtonElement;
  expect(btn.disabled).toBe(false); // still focusable
  expect(btn.getAttribute('aria-disabled')).toBe('true');
  expect(btn.getAttribute('aria-busy')).toBe('true');
  fireEvent.click(btn);
  expect(add).not.toHaveBeenCalled();
});

test('selectedTabFallsBackWhenItDisappears', () => {
  const { rerender } = render(<Ribbon tabs={tabs()} />);
  fireEvent.click(screen.getByRole('tab', { name: 'View' }));
  rerender(<Ribbon tabs={tabs().filter((t) => t.id !== 'view')} />);
  expect(screen.getByRole('tab', { name: 'Home' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('group', { name: 'Data' })).toBeTruthy();
});

test('fileButtonOpensItsMenu', () => {
  const save = vi.fn();
  render(<Ribbon tabs={tabs()} file={[{ label: 'Save', onSelect: save }]} />);
  fireEvent.click(screen.getByRole('button', { name: 'File' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Save' }));
  expect(save).toHaveBeenCalled();
});

test('collapsesToTheTabsAndATabClickReopensIt', () => {
  const change = vi.fn();
  const { rerender } = render(<Ribbon tabs={tabs()} collapsed={false} onCollapsedChange={change} />);
  fireEvent.click(screen.getByRole('button', { name: 'Collapse ribbon' }));
  expect(change).toHaveBeenLastCalledWith(true);
  rerender(<Ribbon tabs={tabs()} collapsed onCollapsedChange={change} />);
  expect(screen.queryByRole('tabpanel')).toBeNull();
  expect(screen.getByRole('button', { name: 'Expand ribbon' })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'View' }));
  expect(change).toHaveBeenLastCalledWith(false);
});

test('aCheckedCommandIsACheckbox', () => {
  const toggle = vi.fn();
  render(
    <Ribbon tabs={[{ id: 'view', label: 'View', groups: [{ id: 'o', label: 'Page options', commands: [
      { id: 'grid', label: 'Gridlines', icon, size: 'small', checked: true, onSelect: toggle },
    ] }] }]} />,
  );
  const box = screen.getByRole('checkbox', { name: 'Gridlines' });
  expect(box.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(box);
  expect(toggle).toHaveBeenCalled();
});
