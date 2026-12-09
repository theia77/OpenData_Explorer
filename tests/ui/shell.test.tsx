// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { findPbipProjects } from '../../src/project/pbip';
import { loadModel } from '../../src/model/load';
import { loadReport } from '../../src/report/load';
import type { LoadedProject } from '../../src/app/loadProject';
import type { Engine } from '../../src/engine/engine';
import { outspaceColor, pageBackground } from '../../src/ui/theme';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

// App's open screen, reduced to a button that "opens" the fixture project.
const h = vi.hoisted(() => ({ project: null as unknown }));
vi.mock('../../src/ui/OpenScreen', () => ({
  OpenScreen: ({ onLoaded }: { onLoaded: (p: unknown) => void }) => (
    <main className="open-screen"><button onClick={() => onLoaded(h.project)}>Open fixture</button></main>
  ),
}));
const exportMock = vi.hoisted(() => ({ png: vi.fn<() => Promise<void>>() }));
vi.mock('../../src/export/export', async (orig) => ({
  ...(await orig<typeof import('../../src/export/export')>()),
  exportNodePng: () => exportMock.png(),
}));
vi.mock('../../src/engine/browser', () => ({ createBrowserEngine: vi.fn() }));

import { App } from '../../src/ui/App';
import { ReportView } from '../../src/ui/ReportView';

const files = await fixtureFiles('tests/fixtures/flight');
const [pbip] = await findPbipProjects(files);
const model = await loadModel(files, pbip.modelDir);
const report = await loadReport(files, pbip.reportDir);
const makeProject = () => {
  const close = vi.fn(async () => {});
  // A pending engine: the visuals stay loading, which is all these layout tests need.
  const engine: Engine = {
    exec: () => new Promise(() => {}),
    query: () => new Promise(() => {}),
    registerFile: async () => {},
    close,
  };
  const project: LoadedProject = { project: pbip, model, report, engine, issues: [], layoutOnly: false };
  return { project, close };
};

function setNarrow(narrow: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (q: string) => ({ matches: narrow && q === '(max-width: 899px)', media: q, addEventListener() {}, removeEventListener() {} }),
  });
}

// The header's theme toggle reads storage; Node's own experimental localStorage would warn, so bring a quiet one.
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as { matchMedia?: unknown }).matchMedia;
  delete document.documentElement.dataset.theme;
});

const tabs = () => within(screen.getByRole('navigation', { name: 'Pages' })).getAllByRole('tab');

test('pageTabsArrowKeysChangePage', () => {
  render(<ReportView project={makeProject().project} grouping="indian" />);
  expect(tabs().map((t) => t.textContent)).toEqual(report.pages.map((p) => p.displayName));
  const first = tabs()[0];
  expect(first.getAttribute('aria-selected')).toBe('true');
  expect(first.tabIndex).toBe(0);
  expect(tabs()[1].tabIndex).toBe(-1);
  first.focus();
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(tabs()[1]);
  fireEvent.keyDown(tabs()[1], { key: 'ArrowLeft' });
  expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(tabs()[0], { key: 'ArrowLeft' }); // wraps to the last page
  expect(tabs().at(-1)!.getAttribute('aria-selected')).toBe('true');
});

test('filtersPaneToggles', () => {
  render(<ReportView project={makeProject().project} grouping="indian" />);
  expect(document.querySelector('.filter-pane')).not.toBeNull();
  expect(document.activeElement).toBe(document.body); // no focus stolen on first mount
  fireEvent.click(screen.getByRole('button', { name: 'Collapse Filters' }));
  expect(document.querySelector('.filter-pane')).toBeNull();
  const expand = screen.getByRole('button', { name: 'Expand Filters' });
  expect(expand.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(expand);
  fireEvent.click(expand);
  expect(document.querySelector('.filter-pane')).not.toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Collapse Filters' }));
});

test('filtersPaneStartsCollapsedWhenNarrow', () => {
  setNarrow(true);
  render(<ReportView project={makeProject().project} grouping="indian" />);
  expect(document.querySelector('.filter-pane')).toBeNull();
  expect(screen.getByRole('button', { name: 'Expand Filters' })).toBeTruthy();
  cleanup();
  setNarrow(false);
  render(<ReportView project={makeProject().project} grouping="indian" />);
  expect(document.querySelector('.filter-pane')).not.toBeNull();
});

test('statusBarShowsPageNofM', () => {
  render(<ReportView project={makeProject().project} grouping="indian" />);
  const bar = document.querySelector('.odx-statusbar') as HTMLElement;
  const n = report.pages.length;
  expect(bar.textContent).toContain(`Page 1 of ${n}`);
  fireEvent.click(tabs()[2]);
  expect(bar.textContent).toContain(`Page 3 of ${n}`);
});

test('openAnotherReturnsToOpenScreen', async () => {
  const { project, close } = makeProject();
  h.project = project;
  render(<App />);
  fireEvent.click(screen.getByText('Open fixture'));
  expect(document.querySelector('.report-view')).not.toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /open another/i })); });
  expect(document.querySelector('.open-screen')).not.toBeNull();
  expect(document.querySelector('.report-view')).toBeNull();
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
});

test('canvasKeepsReportBackgroundInDarkMode', () => {
  document.documentElement.dataset.theme = 'dark';
  render(<ReportView project={makeProject().project} grouping="indian" />);
  const canvas = document.querySelector('.report-view .canvas') as HTMLElement;
  // Normalise the expected colour the way the DOM does.
  const probe = document.createElement('div');
  probe.style.background = pageBackground(report.theme);
  expect(canvas.style.background).toBe(probe.style.background);
  expect(canvas.style.background).not.toBe('');
});

test('outspaceKeepsReportWallpaperElseUsesAppBackground', () => {
  document.documentElement.dataset.theme = 'dark';
  const wallpaper = outspaceColor(report.theme);
  expect(wallpaper).toBeTruthy(); // the fixture's theme defines one
  render(<ReportView project={makeProject().project} grouping="indian" />);
  const main = document.querySelector('.odx-shell__main') as HTMLElement;
  const probe = document.createElement('div');
  probe.style.background = wallpaper!;
  expect(main.style.background).toBe(probe.style.background);
  cleanup();

  // A theme without an outspace colour: no inline background, so the CSS token (--odx-bg) applies.
  const raw = structuredClone(report.theme.raw) as { visualStyles?: { page?: { '*'?: { outspace?: unknown } } } };
  delete raw.visualStyles?.page?.['*']?.outspace;
  const plain = { ...makeProject().project, report: { ...report, theme: { ...report.theme, raw } } };
  expect(outspaceColor(plain.report.theme)).toBeUndefined();
  render(<ReportView project={plain} grouping="indian" />);
  expect((document.querySelector('.odx-shell__main') as HTMLElement).style.background).toBe('');
});

test('canvasKeepsReportStylingInDarkMode', () => {
  document.documentElement.dataset.theme = 'dark';
  render(<ReportView project={makeProject().project} grouping="indian" />);
  expect(document.querySelector('.report-view .canvas')).not.toBeNull();
  // jsdom does not compute color-scheme, line-height inheritance or scrollbar properties, so assert the rules themselves:
  // the app's global rules (dark colour-scheme, 14px/1.4 body text, thin scrollbars, border-box) must be undone on .canvas.
  const css = readFileSync('src/ui/styles/app.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const declarationsFor = (selector: RegExp) => Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    .filter((m) => selector.test(m[1].trim())).map((m) => m[2]).join(';');
  const onCanvas = declarationsFor(/^(?:\.report-view\s+)?\.canvas$/);
  expect(onCanvas).toMatch(/color-scheme:\s*light/);
  expect(onCanvas).toMatch(/line-height:\s*normal/);
  expect(onCanvas).toMatch(/font-size:\s*16px/);
  expect(onCanvas).toMatch(/scrollbar-width:\s*auto/);
  expect(onCanvas).toMatch(/scrollbar-color:\s*auto/);
  expect(declarationsFor(/\.canvas\s+\*/)).toMatch(/box-sizing:\s*content-box/);
  // Descendants are matched by the global `*` scrollbar rule directly, so that rule must skip the canvas.
  expect(declarationsFor(/^\*:not\(.*\.canvas/)).toMatch(/scrollbar-width:\s*thin/);
});

test('pageTabsScrollSidewaysOnWheelWhenOverflowing', () => {
  render(<ReportView project={makeProject().project} grouping="indian" />);
  const list = screen.getByRole('tablist');
  Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 800 });
  Object.defineProperty(list, 'clientWidth', { configurable: true, value: 300 });
  list.scrollLeft = 0;
  const wheel = new WheelEvent('wheel', { deltaY: 120, cancelable: true, bubbles: true });
  list.dispatchEvent(wheel);
  expect(list.scrollLeft).toBe(120);
  expect(wheel.defaultPrevented).toBe(true);
  // Not overflowing: leave the wheel alone so the page can scroll.
  Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 300 });
  list.scrollLeft = 0;
  const second = new WheelEvent('wheel', { deltaY: 120, cancelable: true, bubbles: true });
  list.dispatchEvent(second);
  expect(list.scrollLeft).toBe(0);
  expect(second.defaultPrevented).toBe(false);
});

test('exportTriggerRegainsFocusWhenAnExportFinishes', async () => {
  let finish!: () => void;
  exportMock.png.mockReturnValue(new Promise<void>((r) => { finish = r; }));
  render(<ReportView project={makeProject().project} grouping="indian" />);
  const trigger = screen.getByRole('button', { name: 'Export' });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: /This page as PNG/ }));
  const busy = await screen.findByRole('button', { name: 'Exporting' });
  expect((busy as HTMLButtonElement).disabled).toBe(true);
  // Browsers drop focus from a control that becomes disabled; jsdom does not, so do it by hand.
  busy.removeAttribute('disabled');
  busy.blur();
  busy.setAttribute('disabled', '');
  expect(document.activeElement).toBe(document.body);
  await act(async () => { finish(); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Export' })).toBe(document.activeElement));
});
