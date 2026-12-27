// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import type { Engine } from '../../src/engine/engine';
import { createDataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import { memoryBackend } from '../helpers/memoryBackend';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

import { ReportView } from '../../src/ui/ReportView';
import { AccountContext, type Account } from '../../src/ui/account/context';

const engine: Engine = { exec: () => new Promise(() => {}), query: () => new Promise(() => {}), registerFile: async () => {}, close: async () => {} };
const project = () => {
  const ds = createDataset(engine);
  ds.tables.push({
    name: 'sales', source: 'sales.csv', rawTable: 'raw_sales', raw: [], steps: [], problems: [], notes: [],
    columns: [{ name: 'region', type: 'string' }, { name: 'amount', type: 'int64' }],
  });
  return datasetProject(ds, 'sales');
};
const account = (over: Partial<Account> = {}): Account => ({
  user: { id: 'ann', email: 'ann@x.com' },
  backend: async () => memoryBackend().backend, signIn: vi.fn(), signOut: vi.fn(async () => {}), signOutOthers: vi.fn(async () => {}),
  ask: vi.fn(async () => ({ left: 19, plan: { visuals: [{ type: 'card', table: 'sales', values: [{ column: 'amount', agg: 'sum' }] }] } })),
  ...over,
});
/** As in the app: an edit hands back the changed project, which is drawn again. */
function Harness() {
  const [p, setP] = useState(project);
  return <ReportView project={p} grouping="indian" onProjectChange={setP} />;
}
const view = (a: Account) => render(<Harness />, {
  wrapper: ({ children }: { children: ReactNode }) => <AccountContext.Provider value={a}>{children}</AccountContext.Provider>,
});
const click = (name: string | RegExp, role = 'button') => act(async () => { fireEvent.click(screen.getByRole(role, { name })); });
const visuals = () => document.querySelectorAll('.odx-shell__stage [data-visual]').length;
const ask = async (question: string) => {
  await click('Ask AI');
  const dialog = screen.getByRole('dialog', { name: 'Ask AI' });
  fireEvent.change(within(dialog).getByLabelText('What do you want to see?'), { target: { value: question } });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Create' })); });
};

beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }));
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

test('aQuestionBecomesVisualsAndOneUndoRemovesThem', async () => {
  const a = account();
  view(a);
  await ask('total sales');
  expect(a.ask).toHaveBeenCalledWith({
    question: 'total sales',
    tables: [{ name: 'sales', columns: [{ name: 'region', type: 'string' }, { name: 'amount', type: 'int64' }], measures: [] }], today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), newer: true,
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(visuals()).toBe(1);
  await click('Undo');
  expect(visuals()).toBe(0);
});

test('theDialogSaysWhatIsSentAndWhatWasNotDone', async () => {
  const a = account({ ask: vi.fn(async () => ({ left: 3, plan: { visuals: [{ type: 'card', table: 'sales', values: [{ column: 'amount' }] }], notDone: 'It was not limited to 2025.' } })) });
  view(a);
  await click('Ask AI');
  expect(screen.getByRole('dialog', { name: 'Ask AI' }).textContent).toContain('Your rows are not sent');
  expect(screen.getByRole('dialog', { name: 'Ask AI' }).textContent).toContain('go to Groq');
  await click('Cancel');
  await ask('total sales in 2025');
  const dialog = screen.getByRole('dialog', { name: 'Ask AI' });
  expect(dialog.textContent).toContain('Added 1 visual');
  expect(dialog.textContent).toContain('It was not limited to 2025.');
  expect(dialog.textContent).toContain('3 questions left today');
  expect(visuals()).toBe(1);
});

test('anErrorIsShownAndNothingIsAdded', async () => {
  view(account({ ask: vi.fn(async () => { throw new Error('You have used today’s questions. More tomorrow.'); }) }));
  await ask('total sales');
  expect(screen.getByRole('dialog', { name: 'Ask AI' }).textContent).toContain('More tomorrow');
  expect(visuals()).toBe(0);
});

test('someoneSignedOutIsOfferedSignIn', async () => {
  const a = account({ user: undefined });
  view(a);
  await click('Ask AI');
  const dialog = screen.getByRole('dialog', { name: 'Ask AI' });
  expect(within(dialog).queryByLabelText('What do you want to see?')).toBeNull();
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in with Google' })); });
  expect(a.signIn).toHaveBeenCalledTimes(1);
});
