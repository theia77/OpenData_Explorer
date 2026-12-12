// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { SelectionPane } from '../../src/ui/view/SelectionPane';
import type { Page, Visual } from '../../src/report/types';

afterEach(cleanup);

const v = (name: string, z: number, raw: unknown = {}, type = 'card'): Visual => ({
  name, type, x: 0, y: 0, width: 10, height: 10, z, roles: {}, sort: [], filters: [], objects: {}, vcObjects: {}, raw,
});
const page = {
  name: 'p', displayName: 'P', width: 100, height: 100, filters: [],
  visuals: [v('back', 1), v('front', 3), v('mid', 2, { isHidden: true }), v('grp', 4, {}, 'visualGroup')],
} as unknown as Page;
const describe_ = (x: Visual) => `Visual ${x.name}`;
const rows = () => screen.getAllByRole('listitem');

test('listsFrontMostFirstWithoutGroupContainersAndSelects', () => {
  const onSelect = vi.fn();
  render(<SelectionPane page={page} selected="mid" describe={describe_} onSelect={onSelect} />);
  expect(rows().map((r) => r.textContent)).toEqual(['Visual front', 'Visual mid', 'Visual back']);
  fireEvent.click(screen.getByRole('button', { name: 'Visual back' }));
  expect(onSelect).toHaveBeenCalledWith('back');
  expect(screen.getByRole('button', { name: 'Visual mid' }).getAttribute('aria-current')).toBe('true');
  // Read-only: nothing to hide or reorder with.
  expect(within(rows()[0]).getAllByRole('button')).toHaveLength(1);
});

test('hidesShowsAndReordersWhenAllowed', () => {
  const hide = vi.fn();
  const move = vi.fn();
  render(<SelectionPane page={page} describe={describe_} onSelect={() => {}} onToggleHidden={hide} onMove={move} />);
  fireEvent.click(screen.getByRole('button', { name: 'Hide Visual front' }));
  expect(hide).toHaveBeenLastCalledWith('front', true);
  fireEvent.click(screen.getByRole('button', { name: 'Show Visual mid' }));
  expect(hide).toHaveBeenLastCalledWith('mid', false);
  fireEvent.click(screen.getByRole('button', { name: 'Send Visual front backward' }));
  expect(move).toHaveBeenLastCalledWith('front', 'backward');
  expect((screen.getByRole('button', { name: 'Bring Visual front forward' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Send Visual back backward' }) as HTMLButtonElement).disabled).toBe(true);
});

test('saysSoWhenThePageHasNothing', () => {
  render(<SelectionPane page={{ ...page, visuals: [] }} describe={describe_} onSelect={() => {}} />);
  expect(screen.getByText('This page has no visuals.')).toBeTruthy();
});
