import { afterEach, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { createDataset, datasetModel, importCsv, type Dataset } from '../../src/data/dataset';
import { columnFormat, columnStyle, isFormats, setColumnFormat, setDefaultFormats } from '../../src/data/formats';
import { addMeasure } from '../../src/data/measures';
import { openOdx, saveOdx } from '../../src/data/odx';
import { addField, addVisual, changeType, renameColumns } from '../../src/builder/report';
import { formatDateText, formatValue, formatWithUnits, GROUPED } from '../../src/format/format';
import { toXlsx } from '../../src/export/xlsxWrite';
import { fieldFormat } from '../../src/ui/visuals/useVisualData';
import { createWasmEngine } from '../helpers/wasmEngine';
import JSZip from 'jszip';

const engines: Engine[] = [];
const createEngine = async () => { const e = await createWasmEngine(); engines.push(e); return e; };
afterEach(async () => { for (const e of engines.splice(0)) await e.close().catch(() => {}); });

const RUPEE = '[$₹]#,0.00';

test('lakhAndCroreShortenBigNumbers', () => {
  const short = (v: number, f: string | undefined = '#,0') => formatWithUnits(v, f, 'auto', undefined, 'lakh', v);
  expect(short(1234567)).toMatch(/^12\.3\d?L$/);
  expect(short(12345678)).toMatch(/^1\.23?Cr$/);
  expect(short(99999)).toMatch(/K$/);
  expect(formatWithUnits(1234567, '#,0', 'auto', undefined, 'indian', 1234567)).toMatch(/M$/); // a device's own grouping keeps M
  expect(formatValue(1234567, '#,0', 'lakh')).toBe('12,34,567');
});

test('aCurrencyKeepsItsSymbolLongAndShort', () => {
  expect(formatValue(1234567.5, RUPEE, 'lakh')).toBe('₹12,34,567.50');
  expect(formatWithUnits(-1234567, RUPEE, 'auto', undefined, 'lakh', 1234567)).toMatch(/^-₹12\.3\d?L$/);
  expect(() => formatWithUnits(5000, '"₹"#,0', 'auto', undefined, 'lakh', 5000)).toThrow(/display units/); // as before
});

test('totalsGetSeparatorsAndKeepTheirDecimals', () => {
  expect(formatValue(1234567.891, GROUPED, 'indian')).toBe('12,34,567.89'); // rounded as every total without a format is
  expect(formatValue(-1234, GROUPED, 'international')).toBe('-1,234');
  expect(formatValue(0.1 + 0.2, GROUPED, 'international')).toBe('0.3');
});

test('aDateFormatNeverHidesATimeOfDay', () => {
  const f = columnFormat({ date: 'dd/mm/yyyy' }, 't', 'd', 'dateTime')!;
  expect(formatDateText('2025-04-09', f)).toBe('09/04/2025');
  expect(formatDateText('2025-04-09 00:00:00', f)).toBe('09/04/2025');
  expect(formatDateText('2025-04-09 13:05:00', f)).toBe('09/04/2025 13:05');
  expect(formatDateText('2025-04-09 13:05:07', f)).toBe('09/04/2025 13:05:07');
});

test('aChoiceForAnotherTypeIsNotUsed', () => {
  const f = { columns: [{ table: 't', column: 'x', as: 'currency' }, { table: 't', column: 'y', as: 'dd/mm/yyyy' }] };
  expect(columnFormat(f, 'T', 'X', 'double')).toBe('[$$]#,0.00');
  expect(columnFormat(f, 't', 'x', 'string')).toBeUndefined();
  expect(columnFormat(f, 't', 'x', 'dateTime')).toBeUndefined();
  expect(columnFormat(f, 't', 'y', 'int64')).toBeUndefined();
});

test('onlySensibleFormatsAreAccepted', () => {
  expect(isFormats({ digits: 'indian', currency: '₹', date: 'dd/mm/yyyy', columns: [] })).toBe(true);
  for (const bad of [null, [], { digits: 'roman' }, { currency: '"]' }, { date: '<b>' }, { columns: [{ table: 't' }] }]) expect(isFormats(bad)).toBe(false);
});

const shop = async (): Promise<Dataset> => {
  const ds = createDataset(await createEngine());
  await importCsv(ds, 'sales.csv', new TextEncoder().encode('day,year,amount\n2025-04-09,2025,1500.5\n2025-04-10,2024,2500\n'));
  return ds;
};

test('theModelShowsColumnsInTheChosenFormats', async () => {
  const ds = await shop();
  const sum = { kind: 'aggregation', table: 'sales', name: 'amount', fn: 'sum' } as const;
  expect(fieldFormat(datasetModel(ds), sum)).toBeUndefined(); // nothing chosen: as before
  ds.report = setDefaultFormats(ds.report, { digits: 'indian', currency: '₹', date: 'dd/mm/yyyy' });
  let model = datasetModel(ds);
  expect(fieldFormat(model, sum)).toBe(GROUPED);
  expect(fieldFormat(model, { kind: 'column', table: 'sales', name: 'year' })).toBeUndefined();
  expect(fieldFormat(model, { kind: 'aggregation', table: 'sales', name: 'year', fn: 'max' })).toBeUndefined(); // 2025, not 2,025
  expect(fieldFormat(model, { kind: 'column', table: 'sales', name: 'day' })).toBe('dd/mm/yyyy[t]');
  ds.report = setColumnFormat(ds.report, 'sales', 'amount', 'currency', '$');
  model = datasetModel(ds);
  expect(fieldFormat(model, sum)).toBe(RUPEE); // the report's symbol, not the one offered
  expect(fieldFormat(model, { ...sum, fn: 'count' })).toBe(GROUPED); // a count is not money
  ds.report = renameColumns(ds.report, 'sales', new Map([['amount', 'Revenue']]));
  expect(columnStyle(ds.report.formats, 'sales', 'Revenue')).toBe('currency');
  ds.report = setColumnFormat(ds.report, 'sales', 'Revenue', undefined, '₹');
  expect(ds.report.formats?.columns).toBeUndefined();
  expect(setDefaultFormats(ds.report, {}).formats).toBeUndefined();
});

const versionOf = async (d: Dataset) => {
  const zip = await JSZip.loadAsync(await saveOdx(d, { slicers: [], filters: [] }));
  const json = await Promise.all(Object.values(zip.files).filter((f) => f.name.endsWith('.json')).map((f) => f.async('string')));
  return Math.max(...json.map((t) => (JSON.parse(t) as { version?: number }).version ?? 0));
};

test('formatsAreSavedInANewerFileAndComeBack', async () => {
  const ds = await shop();
  expect(await versionOf(ds)).toBeLessThan(9); // older apps still open a report without formats
  ds.report = setDefaultFormats(ds.report, { digits: 'indian', currency: '₹' });
  expect(await versionOf(ds)).toBe(9);
  const back = await openOdx(await saveOdx(ds, { slicers: [], filters: [] }), createEngine);
  expect(back.ds.report.formats).toEqual({ digits: 'indian', currency: '₹' });
});

test('aMeasureTypedWithASymbolCanBeShortened', async () => {
  const ds = await shop();
  await addMeasure(ds, { table: 'sales', name: 'Total', expression: 'SUM(sales[amount])', formatString: '₹#,0' });
  expect(ds.measures[0].formatString).toBe('[$₹]#,0');
});

test('excelGetsTheCurrencyAndTheDateFormat', async () => {
  const bytes = await toXlsx([{ key: 'a', header: 'Amount', format: RUPEE }, { key: 'd', header: 'Day', date: true, format: 'dd/mm/yyyy[t]' }], [{ a: 5, d: '2025-04-09' }]);
  const zip = await JSZip.loadAsync(bytes);
  const styles = await zip.file('xl/styles.xml')!.async('string');
  expect(styles).toContain('formatCode="[$₹]#,0.00"');
  expect(styles).toContain('formatCode="dd/mm/yyyy"');
});

test('aSplitChartIsSavedInANewerFileAndComesBack', async () => {
  const ds = await shop();
  const a = addVisual(ds.report, 'page1', 'clusteredColumnChart');
  ds.report = a.report;
  const add = (role: string, name: string) => { ds.report = addField(ds.report, a.visual, role, { kind: 'column', table: 'sales', name }, datasetModel(ds)); };
  add('Category', 'day');
  add('Y', 'amount');
  expect(await versionOf(ds)).toBeLessThan(10);
  add('Rows', 'year');
  // An app that doesn't know small multiples says the file is newer, rather than leave the split out.
  expect(await versionOf(ds)).toBe(10);
  // Splitting a line and column chart came later still.
  ds.report = changeType(ds.report, a.visual, 'lineClusteredColumnComboChart');
  expect(await versionOf(ds)).toBe(11);
  const back = await openOdx(await saveOdx(ds, { slicers: [], filters: [] }), createEngine);
  expect(back.ds.report.pages[0].visuals[0].roles.Rows[0].field).toMatchObject({ table: 'sales', name: 'year' });
});
