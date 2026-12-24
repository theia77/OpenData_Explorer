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
import { createDataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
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
const native = vi.hoisted(() => ({ on: false, ask: undefined as undefined | (() => Promise<boolean>) }));
vi.mock('../../src/app/native', async (orig) => ({
  ...(await orig<typeof import('../../src/app/native')>()),
  isNative: () => native.on,
  askBeforeClosing: (ask: () => Promise<boolean>) => { native.ask = ask; return () => { native.ask = undefined; }; },
}));
vi.mock('../../src/engine/browser', () => ({ createBrowserEngine: vi.fn() }));

import { App } from '../../src/ui/App';
import { ReportView } from '../../src/ui/ReportView';

const files = await fixtureFiles('tests/fixtures/parcel');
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
// The first-visit guide counts as already seen here; it has its own tests.
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: (k: string) => (k.startsWith('odx-guide:') ? '1' : null), setItem: () => {} }); });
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

test('homeButtonLeavesAPbipProjectWithoutAsking', async () => {
  const { project, close } = makeProject();
  h.project = project;
  render(<App />);
  fireEvent.click(screen.getByText('Open fixture'));
  expect(document.querySelector('.report-view')).not.toBeNull();
  expect(screen.queryByRole('button', { name: /open another/i })).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Home' })); });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.querySelector('.open-screen')).not.toBeNull();
  expect(document.querySelector('.report-view')).toBeNull();
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
});

test('brandMarkAndNameAreAHomeButton', async () => {
  const { project, close } = makeProject();
  h.project = project;
  render(<App />);
  fireEvent.click(screen.getByText('Open fixture'));
  const brand = screen.getByRole('button', { name: /OpenData Explorer home/i });
  expect(brand.textContent).toContain('OpenData Explorer');
  await act(async () => { fireEvent.click(brand); });
  expect(document.querySelector('.open-screen')).not.toBeNull();
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
});

/** An imported dataset with no tables on a pending engine: enough for the shell, never queried. */
const makeDatasetProject = () => {
  const { project } = makeProject();
  const ds = createDataset(project.engine);
  return { project: datasetProject(ds, 'shop'), close: project.engine.close as ReturnType<typeof vi.fn> };
};

test('closingTheProgramsWindowAsksWhileImportedDataIsOpen', async () => {
  native.on = true;
  try {
    render(<ReportView project={makeProject().project} grouping="indian" />);
    expect(native.ask).toBeUndefined();
    cleanup();
    render(<ReportView project={makeDatasetProject().project} grouping="indian" onHome={() => {}} />);
    let answer!: Promise<boolean>;
    act(() => { answer = native.ask!(); });
    fireEvent.click(await screen.findByRole('button', { name: 'Stay' }));
    expect(await answer).toBe(false);
    act(() => { answer = native.ask!(); });
    fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(await answer).toBe(true);
    cleanup();
    expect(native.ask).toBeUndefined();
  } finally {
    native.on = false;
  }
});

test('refreshingOrClosingTheTabAsksWhileImportedDataIsOpen', () => {
  const leave = () => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };
  // A .pbip project is only read from disk: nothing to lose.
  render(<ReportView project={makeProject().project} grouping="indian" />);
  expect(leave()).toBe(false);
  cleanup();
  render(<ReportView project={makeDatasetProject().project} grouping="indian" onHome={() => {}} />);
  expect(leave()).toBe(true);
  // Once the project is closed (Home, or the view unmounts), leaving is free again.
  cleanup();
  expect(leave()).toBe(false);
});

test('leavingAnImportedDatasetAsksFirst', async () => {
  const { project, close } = makeDatasetProject();
  h.project = project;
  render(<App />);
  fireEvent.click(screen.getByText('Open fixture'));
  fireEvent.click(screen.getByRole('button', { name: 'Home' }));
  const dialog = await screen.findByRole('dialog', { name: 'Leave this project?' });
  expect(dialog.textContent).toMatch(/not saved/);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.querySelector('.report-view')).not.toBeNull();
  expect(close).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: /OpenData Explorer home/i }));
  const again = await screen.findByRole('dialog', { name: 'Leave this project?' });
  await act(async () => { fireEvent.click(within(again).getByRole('button', { name: 'Leave' })); });
  await waitFor(() => expect(document.querySelector('.open-screen')).not.toBeNull());
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
});

test('aReadOnlyProjectHasOnlyFileAndViewInItsRibbon', () => {
  render(<ReportView project={makeProject().project} grouping="indian" />);
  const readOnly = within(screen.getByRole('tablist', { name: 'Ribbon' }));
  expect(readOnly.getAllByRole('tab').map((t) => t.textContent)).toEqual(['View']);
  expect(screen.getByRole('button', { name: 'File' })).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: 'Snap to grid' })).toBeNull();
  cleanup();
  render(<ReportView project={makeDatasetProject().project} grouping="indian" onHome={() => {}} />);
  const ribbon = screen.getByRole('tablist', { name: 'Ribbon' });
  expect(within(ribbon).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Home', 'Insert', 'Modeling', 'Design', 'View']);
  const panel = screen.getByRole('tabpanel', { name: 'Home' });
  expect(within(panel).getByRole('button', { name: 'Add data' })).toBeTruthy();
  expect(within(panel).getByRole('button', { name: 'Export' })).toBeTruthy();
  expect(within(panel).getByRole('button', { name: 'Start page' })).toBeTruthy();
  fireEvent.click(within(ribbon).getByRole('tab', { name: 'View' }));
  const theme = within(screen.getByRole('tabpanel', { name: 'View' })).getByRole('group', { name: 'Theme' });
  expect(within(theme).getAllByRole('button').map((b) => b.textContent)).toEqual(['Light', 'Dark', 'Match system']);
  fireEvent.click(within(theme).getByRole('button', { name: 'Dark' }));
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(within(theme).getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed')).toBe('true');
  // The header's theme menu follows the ribbon's choice.
  expect(screen.getByRole('button', { name: /^Theme: Dark,/ })).toBeTruthy();
});

test('ribbonStartPageAsksBeforeLeavingADataset', async () => {
  const onHome = vi.fn();
  render(<ReportView project={makeDatasetProject().project} grouping="indian" onHome={onHome} />);
  fireEvent.click(screen.getByRole('button', { name: 'Start page' }));
  const dialog = await screen.findByRole('dialog', { name: 'Leave this project?' });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Leave' })); });
  expect(onHome).toHaveBeenCalledTimes(1);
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

test('appChromeUsesTokensOnly', () => {
  const css = readFileSync('src/ui/styles/app.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  expect(css).not.toMatch(/\b(?:rgba?|hsla?)\(/);
  const tokens = readFileSync('src/ui/styles/tokens.css', 'utf8');
  // One accent: teal, in light and dark.
  expect(tokens).toMatch(/--odx-accent:\s*#117865/i);
  expect(tokens).toMatch(/--odx-accent:\s*#4FBFA8/i);
});

test('pageTabsScrollSidewaysOnWheelWhenOverflowing', () => {
  render(<ReportView project={makeProject().project} grouping="indian" />);
  const list = within(screen.getByRole('navigation', { name: 'Pages' })).getByRole('tablist');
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

test('theExportButtonKeepsFocusWhileAnExportRuns', async () => {
  let finish!: () => void;
  exportMock.png.mockReturnValue(new Promise<void>((r) => { finish = r; }));
  render(<ReportView project={makeDatasetProject().project} grouping="indian" />);
  const trigger = screen.getByRole('button', { name: 'Export' });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: /This page as PNG/ }));
  const busy = await screen.findByRole('button', { name: 'Exporting' });
  expect(busy.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(busy);
  await act(async () => { finish(); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Export' })).toBe(document.activeElement));
});
