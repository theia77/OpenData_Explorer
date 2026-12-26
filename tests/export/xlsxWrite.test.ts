// @vitest-environment jsdom
import { expect, test } from 'vitest';
import JSZip from 'jszip';
import { columnName, dayNumber, excelFormat, toXlsx } from '../../src/export/xlsxWrite';
import { readWorkbook } from '../../src/data/xlsx';

const xmlOf = async (bytes: Uint8Array, path = 'xl/worksheets/sheet1.xml') => (await JSZip.loadAsync(bytes)).file(path)!.async('string');

test('a workbook written here reads back with the same values', async () => {
  const cols = [{ key: 'a', header: 'City & "area"' }, { key: 'd', header: 'Day', date: true }, { key: 'n', header: 'Sold', format: '₹#,0.00' }, { key: 'b', header: 'Open' }];
  const bytes = await toXlsx(cols, [
    { a: '=1+1 <x>', d: '2024-02-29T00:00:00', n: 1234.5, b: true }, { a: ' हिन्दी ', d: '2025-01-01T00:00:00', n: -2, b: false }, { a: null, d: null, n: null, b: null },
  ]);
  const sheet = (await readWorkbook('x.xlsx', bytes)).sheet('Data');
  expect(sheet.columns.map((c) => c.name)).toEqual(['City & "area"', 'Day', 'Sold', 'Open']);
  expect(sheet.rows[0][0]).toBe('=1+1 <x>');
  expect(String(sheet.rows[0][1])).toContain('2024-02-29');
  expect(sheet.rows[0].slice(2)).toEqual([1234.5, true]);
  expect(sheet.problems).toEqual([]);
  expect(await xmlOf(bytes)).not.toContain('<f>'); // no text became a formula
});

test('long numbers and early dates stay as they are, as text', async () => {
  const x = await xmlOf(await toXlsx([{ key: 'n', header: 'Id' }, { key: 'd', header: 'Born', date: true }], [{ n: 1234567890123456, d: '1850-05-01T00:00:00' }]));
  expect(x).toContain('>1234567890123456</t>');
  expect(x).toContain('>1850-05-01T00:00:00</t>');
});

test('rows past the end of a sheet go on in the next, under the header again', async () => {
  const bytes = await toXlsx([{ key: 'n', header: 'N' }], [1, 2, 3, 4, 5].map((n) => ({ n })), 3);
  const book = await readWorkbook('x.xlsx', bytes);
  expect(book.sheets.map((s) => s.name)).toEqual(['Data', 'Data 2', 'Data 3']);
  expect(book.sheets.flatMap((s) => book.sheet(s.name).rows.map((r) => r[0]))).toEqual([1, 2, 3, 4, 5]);
});

test('a text no cell can hold is refused, not cut', async () => {
  await expect(toXlsx([{ key: 't', header: 'Note' }], [{ t: 'x'.repeat(32_768) }])).rejects.toThrow('Export the data as CSV');
});

test('only formats Excel surely reads the same are passed on', () => {
  expect(excelFormat('#,##0.00')).toBe('#,##0.00');
  expect(excelFormat('\\$#,0;(\\$#,0);\\$#,0')).toBe('"$"#,0;("$"#,0);"$"#,0');
  expect(excelFormat('0.0%')).toBe('0.0%');
  for (const bad of ['0.0.0', 'General Date', '0;0;0;0;0', '', '#,0 [Red]', 'dd mmm']) expect(excelFormat(bad)).toBeUndefined();
});

test('column names and day numbers', () => {
  expect([0, 25, 26, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA']);
  expect(dayNumber('1900-03-01')).toBe(61);
  expect(dayNumber('2024-01-01T12:00:00')).toBe(45292.5);
  expect(dayNumber('1900-02-28')).toBeUndefined();
});
