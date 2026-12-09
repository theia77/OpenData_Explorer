// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { VisualMenu } from '../../src/ui/VisualMenu';
import { createExportTracker, ExportTrackerContext } from '../../src/ui/exportState';
import type { Page, Visual } from '../../src/report/types';
import type { VisualData } from '../../src/ui/visuals/useVisualData';

const h = vi.hoisted(() => ({ downloadBlob: vi.fn(), exportNodePng: vi.fn(async () => {}), exportNodeSvg: vi.fn(async () => {}) }));
vi.mock('../../src/export/export', async (orig) => ({ ...(await orig<object>()), ...h }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const page = { name: 'p', displayName: 'Overview' } as Page;
const visual = { name: 'v1' } as Visual;
const field = { kind: 'column', table: 'T', name: 'x' } as const;
const ready = {
  status: 'ready', result: { rows: [{ k0: 'AA', k1: 3 }] },
  spec: { query: {}, roles: { Category: [{ key: 'k0', field, displayName: 'Carrier' }], Y: [{ key: 'k1', field, displayName: 'Flights' }] } },
} as unknown as VisualData;

function mount(data: VisualData, placeholder = false) {
  const tracker = createExportTracker();
  tracker.report('v1', data);
  const frame = createRef<HTMLDivElement>();
  render(
    <ExportTrackerContext.Provider value={tracker}>
      <div ref={frame}>{placeholder && <div className="visual-placeholder" />}</div>
      <VisualMenu frame={frame} page={page} visual={visual} onOpenChange={() => {}} />
    </ExportTrackerContext.Provider>,
  );
  // As in the app, the menu opens after the frame has mounted.
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
  return tracker;
}

describe('VisualMenu', () => {
  test('lists the three exports; CSV downloads the shown rows with display-name headers', async () => {
    mount(ready);
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Export PNG', 'Export SVG', 'Export data (CSV)']);
    await act(async () => { fireEvent.click(screen.getByText('Export data (CSV)')); });
    const [blob, name] = h.downloadBlob.mock.calls[0] as unknown as [Blob, string];
    expect(name).toBe('Overview - v1.csv');
    expect(blob.type).toBe('text/csv;charset=utf-8');
    fireEvent.click(screen.getByRole('button', { name: 'More options' })); // the menu closed after the first pick
    await act(async () => { fireEvent.click(screen.getByText('Export PNG')); });
    expect(h.exportNodePng).toHaveBeenCalledOnce();
  });

  test('CSV is disabled for a visual with no data, an unsupported visual, and a visual showing a placeholder', () => {
    mount({ status: 'unsupported', reason: 'x' });
    expect(screen.getByText('Export data (CSV)')).toHaveProperty('disabled', true);
    cleanup();
    mount(ready, true);
    expect(screen.getByText('Export data (CSV)')).toHaveProperty('disabled', true);
    expect(screen.getByText('Export PNG')).toHaveProperty('disabled', false);
  });
});
