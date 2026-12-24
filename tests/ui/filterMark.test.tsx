// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { LoadedProject } from '../../src/app/loadProject';
import { EXPORT_IGNORE_ATTR } from '../../src/export/export';
import type { Condition, FilterDef, Page, Report, Visual } from '../../src/report/types';
import { Canvas } from '../../src/ui/Canvas';
import { emptyInteractionState, reduceInteraction } from '../../src/ui/interaction';

vi.mock('../../src/ui/visuals/registry', () => ({ visualRegistry: { card: () => <span>42</span>, textbox: () => <span>Hello</span> } }));
afterEach(cleanup);

const filter = (name: string, column: string, condition: Condition | null): FilterDef => ({ name, field: { kind: 'column', table: 'sales', name: column }, condition });
const visual = (name: string, filters: FilterDef[], type = 'card'): Visual => ({
  name, type, x: 0, y: 0, width: 200, height: 100, z: 1, sort: [], filters, objects: {}, vcObjects: {}, raw: {},
  roles: type === 'textbox' ? {} : { Values: [{ field: { kind: 'aggregation', table: 'sales', name: 'amount', fn: 'sum' }, queryRef: 'q' }] },
});
const north = filter('f1', 'region', { op: 'in', values: ['North'] });
function show(visuals: Visual[], more: { page?: FilterDef[]; report?: FilterDef[]; built?: boolean; cleared?: string } = {}) {
  const page: Page = { name: 'p', displayName: 'P', width: 1000, height: 500, filters: more.page ?? [], visuals };
  const report = { pages: [page], filters: more.report ?? [], theme: { dataColors: [], foreground: '#000', background: '#fff', textClasses: {}, raw: {} } } as Report;
  const project = { report, ...(more.built === false ? {} : { dataset: {} }) } as unknown as LoadedProject;
  let state = emptyInteractionState(report);
  if (more.cleared) state = reduceInteraction(state, { type: 'filter', name: more.cleared, condition: null });
  render(<Canvas project={project} page={page} state={state} dispatch={() => {}} grouping="indian" />);
}
const marks = () => screen.queryAllByRole('button', { name: 'Filtered' });

test('aFilteredVisualHasAnIconThatListsItsFilters', () => {
  show([visual('a', [north, filter('f2', 'product', null)])], { page: [filter('f3', 'amount', { op: 'cmp', cmp: '>', value: 5 })], report: [filter('f4', 'year', { op: 'in', values: [2025] })] });
  expect(screen.queryByRole('tooltip')).toBeNull();
  fireEvent.mouseEnter(marks()[0]);
  const tip = screen.getByRole('tooltip').textContent!;
  expect(tip).toBe('Filters on this visualregion is "North"Filters on this pageamount is greater than 5Filters on all pagesyear is 2025');
  fireEvent.mouseLeave(marks()[0]);
  expect(screen.queryByRole('tooltip')).toBeNull();
  fireEvent.focus(marks()[0]);
  expect(marks()[0].getAttribute('aria-describedby')).toBe(screen.getByRole('tooltip').id);
  fireEvent.keyDown(marks()[0], { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).toBeNull();
});

test('onlyFiltersInForceCount', () => {
  show([visual('a', []), visual('b', [filter('f2', 'product', null)]), visual('c', [], 'textbox')]);
  expect(marks()).toHaveLength(0);
  cleanup();
  show([visual('a', [north])], { cleared: 'f1' });
  expect(marks()).toHaveLength(0);
  cleanup();
  show([visual('a', []), visual('c', [], 'textbox')], { page: [north] });
  expect(marks()).toHaveLength(1);
});

test('theIconIsInPicturesOfABuiltReportOnly', () => {
  show([visual('a', [north])]);
  expect(marks()[0].closest(`[${EXPORT_IGNORE_ATTR}]`)).toBeNull();
  cleanup();
  show([visual('a', [north])], { built: false });
  expect(marks()[0].closest(`[${EXPORT_IGNORE_ATTR}]`)).not.toBeNull();
});
