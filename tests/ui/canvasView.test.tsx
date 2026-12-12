// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Canvas, type CanvasEditing, type CanvasView } from '../../src/ui/Canvas';
import { ZoomControl } from '../../src/ui/shell/ZoomControl';
import type { LoadedProject } from '../../src/app/loadProject';
import { emptyInteractionState } from '../../src/ui/interaction';
import type { Page, Report, Visual } from '../../src/report/types';

const visual: Visual = {
  name: 'a', type: 'textbox', x: 100, y: 100, width: 200, height: 100, z: 1,
  roles: {}, sort: [], filters: [], objects: {}, vcObjects: {}, raw: {},
};
const page: Page = { name: 'p', displayName: 'P', width: 1000, height: 500, filters: [], visuals: [visual], noFilter: [] } as unknown as Page;
const report = { pages: [page], filters: [], theme: { name: 't', dataColors: [], foreground: '#000', background: '#fff', textClasses: {}, raw: {} } } as unknown as Report;
const project = { report } as unknown as LoadedProject;

let box = { width: 500, height: 500 };
beforeEach(() => {
  box = { width: 500, height: 500 };
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => box.width });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => box.height });
});
afterEach(async () => {
  await new Promise((r) => setTimeout(r)); // lets a finished drag stop swallowing clicks
  cleanup();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
});

const editing = (): CanvasEditing => ({
  onRect: vi.fn(), onRemove: vi.fn(), onDuplicate: vi.fn(), onDropField: vi.fn(), describe: () => 'Text box',
});

function show(view: CanvasView, e?: CanvasEditing, selected?: string) {
  return render(
    <Canvas
      project={project} page={page} state={emptyInteractionState(report)} dispatch={() => {}} grouping="indian"
      editing={e} view={view} selected={selected}
    />,
  );
}
const canvas = () => document.querySelector<HTMLElement>('.canvas')!;
const item = () => document.querySelector<HTMLElement>('[data-visual="a"]')!;

test('pageViewsAndZoomSetTheScale', () => {
  const scales: number[] = [];
  const onScale = (s: number) => scales.push(s);
  show({ onScale });
  expect(scales.at(-1)).toBe(0.5);
  cleanup();
  box = { width: 500, height: 100 };
  show({ onScale });
  expect(scales.at(-1)).toBe(0.2);
  cleanup();
  show({ fit: 'width', onScale });
  expect(scales.at(-1)).toBe(0.5);
  cleanup();
  show({ fit: 'actual', onScale });
  expect(scales.at(-1)).toBe(1);
  cleanup();
  show({ fit: 'width', zoom: 2, onScale });
  expect(scales.at(-1)).toBe(2);
  expect(canvas().style.transform).toBe('scale(2)');
  // The room the page takes (what scrolls) is its scaled size.
  expect(canvas().parentElement!.style.width).toBe('2000px');
  expect(canvas().parentElement!.style.height).toBe('1000px');
});

test('lockedObjectsDoNotMoveButCanStillBeDeleted', () => {
  const e = editing();
  show({ lock: true, fit: 'actual' }, e, 'a');
  expect(document.querySelector('.odx-handle')).toBeNull();
  fireEvent.keyDown(item(), { key: 'ArrowRight' });
  fireEvent(item(), new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
  fireEvent(window, new MouseEvent('pointermove', { clientX: 60, clientY: 60 }));
  fireEvent(window, new MouseEvent('pointerup'));
  expect(e.onRect).not.toHaveBeenCalled();
  fireEvent.keyDown(item(), { key: 'Delete' });
  expect(e.onRemove).toHaveBeenCalledWith('a');
});

test('snapPutsADragOnTheGridButArrowsStillMoveOnePixel', () => {
  const e = editing();
  show({ snap: true, fit: 'actual' }, e, 'a');
  fireEvent(item(), new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
  fireEvent(window, new MouseEvent('pointermove', { clientX: 43, clientY: 14 }));
  fireEvent(window, new MouseEvent('pointerup'));
  expect(e.onRect).toHaveBeenLastCalledWith('a', { x: 130, y: 100, width: 200, height: 100 });
  fireEvent.keyDown(item(), { key: 'ArrowRight' });
  expect(e.onRect).toHaveBeenLastCalledWith('a', { x: 101, y: 100, width: 200, height: 100 });
});

test('gridlinesShowOnScreenOnly', () => {
  show({});
  expect(document.querySelector('.odx-gridlines')).toBeNull();
  cleanup();
  show({ gridlines: true });
  expect(document.querySelector('.odx-gridlines')!.hasAttribute('data-export-ignore')).toBe(true);
});

test('zoomControlStepsAndStaysInBounds', () => {
  const onZoom = vi.fn();
  const onFit = vi.fn();
  const { rerender } = render(<ZoomControl percent={54} onZoom={onZoom} onFit={onFit} />);
  expect(screen.getByText('54%')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  expect(onZoom).toHaveBeenLastCalledWith(60);
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
  expect(onZoom).toHaveBeenLastCalledWith(50);
  fireEvent.change(screen.getByRole('slider', { name: 'Zoom' }), { target: { value: '200' } });
  expect(onZoom).toHaveBeenLastCalledWith(200);
  fireEvent.click(screen.getByRole('button', { name: 'Fit to page' }));
  expect(onFit).toHaveBeenCalled();
  rerender(<ZoomControl percent={25} onZoom={onZoom} onFit={onFit} />);
  expect((screen.getByRole('button', { name: 'Zoom out' }) as HTMLButtonElement).disabled).toBe(true);
  rerender(<ZoomControl percent={400} onZoom={onZoom} onFit={onFit} />);
  expect((screen.getByRole('button', { name: 'Zoom in' }) as HTMLButtonElement).disabled).toBe(true);
});
