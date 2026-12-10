// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import { makeXlsx } from '../helpers/makeXlsx';
import type { Engine } from '../../src/engine/engine';
import { OpenScreen } from '../../src/ui/OpenScreen';

beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// jsdom's File has no arrayBuffer(); give each test file one.
function fileOf(parts: BlobPart[], name: string): File {
  const f = new File(parts, name);
  const bytes = parts[0] instanceof Uint8Array ? parts[0] : new TextEncoder().encode(String(parts[0]));
  Object.defineProperty(f, 'arrayBuffer', { value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  return f;
}
const csv = (name = 'shop.csv') => fileOf(['a,b\n1,x\n2,y\n'], name);

async function twoSheets() {
  const rows = '<row r="1"><c r="A1" t="inlineStr"><is><t>h</t></is></c></row><row r="2"><c r="A2"><v>1</v></c></row>';
  const bytes = await makeXlsx({ sheets: [{ name: 'One', rows }, { name: 'Two', rows }] });
  return fileOf([bytes as Uint8Array<ArrayBuffer>], 'book.xlsx');
}

function setup() {
  const engines: (Engine & { close: ReturnType<typeof vi.fn> })[] = [];
  const createEngine = vi.fn(async () => {
    const e = await createNodeEngine();
    const close = vi.fn(e.close.bind(e));
    const wrapped = Object.assign(Object.create(e), { close }) as Engine & { close: ReturnType<typeof vi.fn> };
    engines.push(wrapped);
    return wrapped;
  });
  const onLoaded = vi.fn();
  const view = render(<OpenScreen createEngine={createEngine} onLoaded={onLoaded} />);
  return { createEngine, onLoaded, engines, view };
}

const chooseFiles = (view: ReturnType<typeof render>, files: File[]) => {
  const input = view.container.querySelector('input[type=file]') as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
};

test('landingHasImportCard', () => {
  const { view } = setup();
  expect(screen.getByText('Import Excel or CSV')).toBeTruthy();
  expect(screen.getByText('Start from your own .xlsx or .csv files.')).toBeTruthy();
  expect(screen.getByText('Runs entirely in your browser. Your files are never uploaded.')).toBeTruthy();
  const input = view.container.querySelector('input[type=file]') as HTMLInputElement;
  expect(input.accept).toBe('.csv,.xlsx');
  expect(input.multiple).toBe(true);
  const click = vi.spyOn(input, 'click');
  fireEvent.click(screen.getByRole('button', { name: /Import Excel or CSV/ }));
  expect(click).toHaveBeenCalled();
});

test('csvOpensWorkspace', async () => {
  const { view, onLoaded } = setup();
  chooseFiles(view, [csv()]);
  await waitFor(() => expect(onLoaded).toHaveBeenCalled());
  const loaded = onLoaded.mock.calls[0][0];
  expect(loaded.dataset.tables.length).toBe(1);
  expect(loaded.project.name).toBe('shop');
  await loaded.engine.close();
});

test('sheetChooser', async () => {
  const { view, onLoaded } = setup();
  chooseFiles(view, [await twoSheets()]);
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Choose sheets from book.xlsx')).toBeTruthy();
  const one = within(dialog).getByLabelText('One (1 rows)') as HTMLInputElement;
  const two = within(dialog).getByLabelText('Two (1 rows)') as HTMLInputElement;
  expect(one.checked && two.checked).toBe(true);
  fireEvent.click(two);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Load' }));
  await waitFor(() => expect(onLoaded).toHaveBeenCalled());
  const loaded = onLoaded.mock.calls[0][0];
  expect(loaded.dataset.tables.map((t: { name: string }) => t.name)).toEqual(['One']);
  await loaded.engine.close();
});

test('sheetChooserCancelClosesEngine', async () => {
  const { view, onLoaded, engines } = setup();
  chooseFiles(view, [await twoSheets()]);
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(engines[0].close).toHaveBeenCalledTimes(1));
  expect(onLoaded).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('rejectsOtherFiles', async () => {
  const { view, onLoaded } = setup();
  chooseFiles(view, [fileOf(['x'], 'notes.txt')]);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Only .xlsx and .csv files can be imported.');
  expect(onLoaded).not.toHaveBeenCalled();
});

test('dropImports', async () => {
  const { view, onLoaded } = setup();
  const root = view.container.querySelector('.open-screen') as HTMLElement;
  fireEvent.dragEnter(root, { dataTransfer: { types: ['Files'], files: [csv()] } });
  expect(screen.getByText('Drop .xlsx or .csv files to import')).toBeTruthy();
  fireEvent.drop(root, { dataTransfer: { types: ['Files'], files: [csv()] } });
  await waitFor(() => expect(onLoaded).toHaveBeenCalled());
  expect(onLoaded.mock.calls[0][0].dataset.tables.length).toBe(1);
  await onLoaded.mock.calls[0][0].engine.close();
});

const oneSheetBook = async (name: string, sheets: { name: string; rows?: string }[]) =>
  fileOf([(await makeXlsx({ sheets })) as Uint8Array<ArrayBuffer>], name);

test('statusShowsWhileChooserIsOpen', async () => {
  const { view } = setup();
  chooseFiles(view, [await twoSheets()]);
  await screen.findByRole('dialog');
  expect(screen.getByText('Reading book.xlsx…')).toBeTruthy();
});

test('cancelReturnsFocusToImportCard', async () => {
  const { view } = setup();
  chooseFiles(view, [await twoSheets()]);
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  const card = screen.getByRole('button', { name: /Import Excel or CSV/ });
  await waitFor(() => expect(document.activeElement).toBe(card));
});

test('escReturnsFocusToImportCard', async () => {
  const { view } = setup();
  chooseFiles(view, [await twoSheets()]);
  const dialog = await screen.findByRole('dialog');
  fireEvent.keyDown(dialog, { key: 'Escape' });
  const card = screen.getByRole('button', { name: /Import Excel or CSV/ });
  await waitFor(() => expect(document.activeElement).toBe(card));
});

test('loadDisabledWhenNoneCheckedAndEmptySheetDisabled', async () => {
  const rows = '<row r="1"><c r="A1" t="inlineStr"><is><t>h</t></is></c></row><row r="2"><c r="A2"><v>1</v></c></row>';
  const { view } = setup();
  chooseFiles(view, [await oneSheetBook('b.xlsx', [{ name: 'Full', rows }, { name: 'Blank' }])]);
  const dialog = await screen.findByRole('dialog');
  const blank = within(dialog).getByLabelText('Blank (empty)') as HTMLInputElement;
  expect(blank.disabled).toBe(true);
  expect(blank.checked).toBe(false);
  const load = within(dialog).getByRole('button', { name: 'Load' }) as HTMLButtonElement;
  expect(load.disabled).toBe(false);
  fireEvent.click(within(dialog).getByLabelText('Full (1 rows)'));
  expect(load.disabled).toBe(true);
});

test('dropOfOnlyTxtCreatesNoEngine', async () => {
  const { view, createEngine, onLoaded } = setup();
  const root = view.container.querySelector('.open-screen') as HTMLElement;
  fireEvent.drop(root, { dataTransfer: { types: ['Files'], files: [fileOf(['x'], 'notes.txt')] } });
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Only .xlsx and .csv files can be imported.');
  expect(createEngine).not.toHaveBeenCalled();
  expect(onLoaded).not.toHaveBeenCalled();
});

test('mixedDropImportsSupportedAndReportsRest', async () => {
  const { view, onLoaded } = setup();
  const root = view.container.querySelector('.open-screen') as HTMLElement;
  fireEvent.drop(root, { dataTransfer: { types: ['Files'], files: [csv('good.csv'), fileOf(['x'], 'notes.txt')] } });
  await waitFor(() => expect(onLoaded).toHaveBeenCalled());
  expect(onLoaded.mock.calls[0][0].dataset.tables.length).toBe(1);
  expect(screen.getByRole('alert').textContent).toContain('Only .xlsx and .csv files can be imported.');
  await onLoaded.mock.calls[0][0].engine.close();
});

test('projectNameComesFromFirstFileThatImported', async () => {
  const { view, onLoaded } = setup();
  const root = view.container.querySelector('.open-screen') as HTMLElement;
  const bad = fileOf([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0])], 'bad.xls');
  fireEvent.drop(root, { dataTransfer: { types: ['Files'], files: [bad, csv('good.csv')] } });
  await waitFor(() => expect(onLoaded).toHaveBeenCalled());
  expect(onLoaded.mock.calls[0][0].project.name).toBe('good');
  await onLoaded.mock.calls[0][0].engine.close();
});

test('dragEventsAreIgnoredWhileBusy', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const createEngine = vi.fn(async () => { await gate; return createNodeEngine(); });
  const onLoaded = vi.fn();
  const view = render(<OpenScreen createEngine={createEngine} onLoaded={onLoaded} />);
  chooseFiles(view, [csv()]);
  await screen.findByText(/Starting the engine/);
  const root = view.container.querySelector('.open-screen') as HTMLElement;
  fireEvent.dragEnter(root, { dataTransfer: { types: ['Files'], files: [csv('two.csv')] } });
  expect(screen.queryByText('Drop .xlsx or .csv files to import')).toBeNull();
  fireEvent.drop(root, { dataTransfer: { types: ['Files'], files: [csv('two.csv')] } });
  release();
  await waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
  expect(createEngine).toHaveBeenCalledTimes(1);
  await onLoaded.mock.calls[0][0].engine.close();
});
