// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VISUAL_TYPES } from '../../src/builder/roles';
import { OpenScreen } from '../../src/ui/OpenScreen';
import { byRegion, totals } from '../../src/ui/story/data';
import { Picture, QUESTION } from '../../src/ui/story/Picture';
import { Story } from '../../src/ui/story/Story';

const media = (matching: string) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes(matching), addEventListener() {}, removeEventListener() {} }));
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const values = () => [...document.querySelectorAll('.odx-pic__value')].map((e) => e.textContent);
const number = (n: number) => n.toLocaleString('en-US');

test('thePictureShowsTheSumsOfItsOwnRows', () => {
  const all = totals();
  const west = totals(3);
  expect(all.sales).toBe(byRegion.reduce((a, b) => a + b, 0));
  const { rerender } = render(<Picture t={1.95} />);
  expect(values()).toEqual([number(all.sales), number(all.orders), (all.sales / all.orders).toFixed(1)]);
  rerender(<Picture t={2.6} />); // West is clicked
  expect(values()).toEqual([number(west.sales), number(west.orders), (west.sales / west.orders).toFixed(1)]);
  rerender(<Picture t={3.5} />); // and let go of, before the question
  expect(values()[0]).toBe(number(all.sales));
  expect(document.querySelector('svg')!.textContent).toContain(QUESTION);
});

test('withReducedMotionTheFinishedReportIsShownAndNothingFollowsTheScroll', () => {
  media('nothing');
  const listen = vi.spyOn(window, 'addEventListener');
  render(<Story ask busy={false} onOpen={() => {}} />);
  expect(listen.mock.calls.some(([type]) => type === 'scroll')).toBe(false);
  expect(values()[0]).toBe(number(totals().sales));
  expect(document.querySelectorAll('.odx-story__step--on').length).toBe(5);
  listen.mockRestore();
});

test('scrollingMovesThePictureAndLeavingStopsListening', () => {
  media('no-preference');
  let next: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { next = f; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { next = undefined; });
  let top = 5000;
  const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
    return { top, height: 4000 } as DOMRect;
  });
  const settle = () => act(() => { for (let i = 0; next && i < 400; i += 1) { const f = next; next = undefined; f(i * 16); } });
  const { unmount } = render(<Story ask busy={false} onOpen={() => {}} />);
  settle();
  expect(document.querySelector('.odx-pic__head')).not.toBeNull(); // still the spreadsheet
  top = -5000;
  fireEvent.scroll(window);
  settle();
  expect(next).toBeUndefined(); // it comes to rest
  expect(document.querySelector('.odx-pic__head')).toBeNull();
  expect(document.querySelector('.odx-story__step--on')!.textContent).toContain(`${VISUAL_TYPES.length} kinds of visual`);
  expect(document.querySelector('.odx-pic')!.textContent).toContain('Waterfall chart');
  unmount();
  fireEvent.scroll(window);
  expect(next).toBeUndefined();
  box.mockRestore();
});

test('theTourIsOnTheWebsiteOnlyAndMentionsAskAiOnlyWhereItExists', () => {
  render(<OpenScreen createEngine={vi.fn()} onLoaded={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'See how it works' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Open your own file' })).toBeTruthy();
  expect(screen.queryByText('Or just ask')).toBeNull(); // no account service here
  cleanup();
  media('standalone');
  render(<OpenScreen createEngine={vi.fn()} onLoaded={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'See how it works' })).toBeNull();
});
