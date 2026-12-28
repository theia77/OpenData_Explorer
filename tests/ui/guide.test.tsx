// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Guide } from '../../src/ui/guide/Guide';
import chapters from '../../src/ui/shell/demoChapters.json';
import { OPEN_A_FILE, TRIES, TRY_EVENT } from '../../src/ui/guide/tries';
import { placeCard } from '../../src/ui/guide/place';

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  document.body.innerHTML = '';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const page = () => {
  for (const name of ['Data', 'Visualizations']) {
    const aside = document.createElement('aside');
    aside.setAttribute('aria-label', name);
    document.body.appendChild(aside);
  }
};
const title = () => screen.getByRole('heading').textContent;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

test('walksThroughOnlyThePartsOnScreen', () => {
  page();
  render(<Guide stage="build" />);
  expect(title()).toBe('Your fields');
  expect(screen.getByText('1 of 2')).toBeTruthy();
  press('Next');
  expect(title()).toBe('Chart types');
  press('Back');
  expect(title()).toBe('Your fields');
  press('Next');
  press('Done');
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('isShownOnceAndCanBeAskedForAgain', () => {
  page();
  render(<Guide stage="build" />);
  press('Skip');
  cleanup();
  render(<Guide stage="build" />);
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => void window.dispatchEvent(new Event('odx-guide')));
  expect(title()).toBe('Your fields');
});

test('escapeClosesItAndFocusStaysInsideWhileOpen', () => {
  page();
  render(<Guide stage="build" />);
  const dialog = screen.getByRole('dialog');
  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('theCardStaysOnScreenBesideWhatItPointsAt', () => {
  const view = { width: 1200, height: 700 };
  const card = { width: 320, height: 180 };
  // room below
  expect(placeCard({ left: 100, top: 40, width: 80, height: 30 }, card, view)).toEqual({ left: 100, top: 82 });
  // a full-height pane at the right edge: beside it
  expect(placeCard({ left: 980, top: 60, width: 220, height: 620 }, card, view)).toEqual({ left: 648, top: 60 });
  // nothing to point at: centred
  expect(placeCard(null, card, view)).toEqual({ left: 440, top: 260 });
  // a narrow screen never pushes it off the edge
  expect(placeCard({ left: 0, top: 0, width: 360, height: 640 }, card, { width: 360, height: 640 })).toEqual({ left: 20, top: 448 });
});

test('scrollingAwayEndsIt', () => {
  page();
  render(<Guide stage="build" />);
  vi.stubGlobal('scrollY', 30);
  fireEvent.scroll(window);
  expect(screen.queryByRole('dialog')).not.toBeNull(); // a nudge is not leaving
  vi.stubGlobal('scrollY', 200);
  fireEvent.scroll(window);
  expect(screen.queryByRole('dialog')).toBeNull();
});

const tryChapter = (detail: string) => act(() => void window.dispatchEvent(new CustomEvent(TRY_EVENT, { detail })));
const button = (name: string) => { const b = document.createElement('button'); b.textContent = name; document.body.appendChild(b); };

test('everyChapterOfTheVideoCanBeTried', () => {
  expect(chapters.map((c) => c.title).sort()).toEqual(Object.keys(TRIES).sort());
  expect(chapters[0].title).toBe(OPEN_A_FILE);
});

test('tryingAChapterPointsAtItsButton', () => {
  localStorage.setItem('odx-guide:build', '1');
  button('Ask AI');
  render(<Guide stage="build" />);
  tryChapter('Ask AI');
  expect(title()).toBe('Ask AI');
  expect(screen.getByRole('dialog').textContent).not.toContain('1 of 1');
  press('Done');
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('withoutAFileTheChapterWaitsUntilOneIsOpen', () => {
  localStorage.setItem('odx-guide:start', '1');
  const tiles = document.body.appendChild(document.createElement('div'));
  tiles.className = 'odx-tiles';
  const { rerender } = render(<Guide stage="start" />);
  tryChapter('Export and save');
  expect(title()).toBe('First, open a file');
  press('Done');
  button('Export');
  rerender(<Guide stage="build" />);
  expect(title()).toBe('Export and save');
  press('Done');
  // It took the place of the guide for a first report, which is still to come.
  expect(localStorage.getItem('odx-guide:build')).toBeNull();
});
