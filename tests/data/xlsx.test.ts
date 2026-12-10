// @vitest-environment jsdom
import JSZip from 'jszip';
import { afterEach, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { makeXlsx } from '../helpers/makeXlsx';
import { createDataset } from '../../src/data/dataset';
import { importSheet, readWorkbook, WorkbookError } from '../../src/data/xlsx';

const engines: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (engines.length) await engines.pop()!.close();
});

const n = (r: string, v: string | number, s?: number) => `<c r="${r}"${s !== undefined ? ` s="${s}"` : ''}><v>${v}</v></c>`;
const str = (r: string, v: string) => `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>`;
const row = (i: number, ...cells: string[]) => `<row r="${i}">${cells.join('')}</row>`;
async function one(rows: string, extra: Parameters<typeof makeXlsx>[0] extends infer T ? Partial<T> : never = {}) {
  const book = await readWorkbook('b.xlsx', await makeXlsx({ sheets: [{ name: 'S', rows }], ...extra }));
  return book.sheet('S');
}

test('sheetsListed', async () => {
  const book = await readWorkbook(
    'b.xlsx',
    await makeXlsx({
      sheets: [
        { name: 'Q1', rows: row(1, str('A1', 'a')) + row(2, n('A2', 1)) + row(3, n('A3', 2)) + row(4, n('A4', 3)) },
        { name: 'Chart', chartsheet: true },
        { name: 'Empty' },
      ],
    }),
  );
  expect(book.sheets).toEqual([
    { name: 'Q1', rows: 3, empty: false },
    { name: 'Empty', rows: 0, empty: true },
  ]);
});

test('sharedAndInlineStrings', async () => {
  const d = await one(
    row(1, str('A1', 'h')) +
      row(2, '<c r="A2" t="s"><v>0</v></c>') +
      row(3, str('A3', 'inline')) +
      row(4, '<c r="A4" t="str"><f>1</f><v>formula</v></c>') +
      row(5, '<c r="A5" t="s"><v>1</v></c>'),
    { shared: ['shared', '<r><t>rich </t></r><r><t>text</t></r><rPh><t>x</t></rPh>'] },
  );
  expect(d.rows.map((r) => r[0])).toEqual(['shared', 'inline', 'formula', 'rich text']);
});

test('typesInferred', async () => {
  const d = await one(
    row(1, str('A1', 'i'), str('B1', 'f'), str('C1', 'b'), str('D1', 'd'), str('E1', 'm')) +
      row(2, n('A2', 1), n('B2', 1), '<c r="C2" t="b"><v>1</v></c>', n('D2', 45352.5, 1), n('E2', 0.1)) +
      row(3, n('A3', -2), n('B3', 1.5), '<c r="C3" t="b"><v>0</v></c>', n('D3', 1, 1), str('E3', 'x')),
  );
  expect(d.columns).toEqual([
    { name: 'i', type: 'int64' },
    { name: 'f', type: 'double' },
    { name: 'b', type: 'boolean' },
    { name: 'd', type: 'dateTime' },
    { name: 'm', type: 'string' },
  ]);
  expect(d.rows).toEqual([
    [1, 1, true, '2024-03-01T12:00:00', '0.1'],
    [-2, 1.5, false, '1900-01-01T00:00:00', 'x'],
  ]);
});

test('sparseCells', async () => {
  const d = await one(row(1, str('A1', 'a'), str('C1', 'c')) + row(2, n('B2', 5)) + row(4, n('C4', 7)));
  expect(d.columns.map((c) => c.name)).toEqual(['a', 'Column2', 'c']);
  expect(d.rows).toEqual([[null, 5, null], [null, null, null], [null, null, 7]]);
});

test('headers', async () => {
  const d = await one(row(1, str('A1', ' Name '), str('B1', 'Name'), str('C1', ''), str('D1', 'Name'), str('E1', 'NAME')) + row(2, n('A2', 1)));
  expect(d.columns.map((c) => c.name)).toEqual(['Name', 'Name_1', 'Column3', 'Name_2', 'NAME_3']);
});

test('excelDates1900', async () => {
  const serials = [1, 59, 61, 45352.5];
  const d = await one(
    row(1, str('A1', 'd')) + serials.map((s, i) => row(i + 2, n(`A${i + 2}`, s, 1))).join(''),
  );
  expect(d.rows.map((r) => r[0])).toEqual([
    '1900-01-01T00:00:00',
    '1900-02-28T00:00:00',
    '1900-03-01T00:00:00',
    '2024-03-01T12:00:00',
  ]);
  const ms = await one(row(1, str('A1', 'd')) + row(2, n('A2', 45352 + 1 / 86400, 1)));
  expect(ms.rows[0][0]).toBe('2024-03-01T00:00:01');
  const frac = await one(row(1, str('A1', 'd')) + row(2, n('A2', 45352 + 0.123 / 86400, 1)));
  expect(frac.rows[0][0]).toBe('2024-03-01T00:00:00.123');
});

test('serial 60 and unknown cell types are problem cells', async () => {
  const d = await one(
    row(1, str('A1', 'd')) + row(2, n('A2', 60, 1)) + row(3, '<c r="A3" t="zz"><v>1</v></c>') + row(4, n('A4', 61, 1)),
  );
  expect(d.rows.map((r) => r[0])).toEqual([null, null, '1900-03-01T00:00:00']);
  expect(d.problems).toEqual([
    {
      column: 'd',
      reason: "2 cell(s) in column d contain Excel errors such as #N/A, so this table can't be used in visuals until the column is removed or fixed in Excel.",
    },
  ]);
});

test('excelDates1904', async () => {
  const d = await one(row(1, str('A1', 'd')) + row(2, n('A2', 0, 1)), { date1904: true });
  expect(d.rows[0][0]).toBe('1904-01-01T00:00:00');
});

test('dateFormats', async () => {
  const formats = ['yyyy-mm-dd;@', '"Day "0', '[h]:mm:ss', '0.00%', 'h:mm "at" 0'];
  const d = await one(
    row(1, ...formats.map((_, i) => str(`${'ABCDE'[i]}1`, `f${i}`))) +
      row(2, ...formats.map((_, i) => n(`${'ABCDE'[i]}2`, 45352, 3 + i))),
    { numFmts: Object.fromEntries(formats.map((f, i) => [170 + i, f])), xfs: [0, 14, 22, ...formats.map((_, i) => 170 + i)] },
  );
  expect(d.columns.map((c) => c.type)).toEqual(['dateTime', 'int64', 'int64', 'int64', 'dateTime']);
  for (const id of [14, 22, 27, 36, 45, 47, 50, 58]) {
    const x = await one(row(1, str('A1', 'd')) + row(2, n('A2', 45352, 3)), { xfs: [0, 14, 22, id] });
    expect(x.columns[0].type, `numFmtId ${id}`).toBe('dateTime');
  }
  for (const id of [0, 1, 9, 10, 13, 23, 37, 48, 49]) {
    const x = await one(row(1, str('A1', 'd')) + row(2, n('A2', 45352, 3)), { xfs: [0, 14, 22, id] });
    expect(x.columns[0].type, `numFmtId ${id}`).toBe('int64');
  }
});

test('excelErrorCells', async () => {
  const d = await one(
    row(1, str('A1', 'v')) + row(2, '<c r="A2" t="e"><v>#N/A</v></c>') + row(3, n('A3', 4)) + row(4, '<c r="A4" t="e"><v>#DIV/0!</v></c>'),
  );
  expect(d.rows.map((r) => r[0])).toEqual([null, 4, null]);
  expect(d.problems).toEqual([
    {
      column: 'v',
      reason: "2 cell(s) in column v contain Excel errors such as #N/A, so this table can't be used in visuals until the column is removed or fixed in Excel.",
    },
  ]);
});

test('notAWorkbook', async () => {
  await expect(readWorkbook('x.xlsx', new Uint8Array([1, 2, 3, 4, 5, 6]))).rejects.toThrow(
    new WorkbookError("This file isn't a readable Excel workbook (.xlsx)."),
  );
  await expect(readWorkbook('x.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).rejects.toThrow(
    new WorkbookError("Old .xls workbooks aren't supported. Save it as .xlsx in Excel and try again."),
  );
});

test('password-protected .xlsx and .xls names', async () => {
  const cfb = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]);
  await expect(readWorkbook('a.xlsx', cfb)).rejects.toThrow(
    new WorkbookError('This workbook is password-protected. Remove the password in Excel and try again.'),
  );
  await expect(readWorkbook('a.xls', cfb)).rejects.toThrow(/Old \.xls/);
});

test('malformed sheet xml and out-of-range refs are unreadable', async () => {
  const bad = "This file isn't a readable Excel workbook (.xlsx).";
  const a = await makeXlsx({ sheets: [{ name: 'S', rows: '<row r="1"><c r="A1"' }] });
  await expect(readWorkbook('a.xlsx', a)).rejects.toThrow(bad);
  for (const ref of ['ZZZZ1', 'XFE1', 'A1048577', 'zz']) {
    const b = await makeXlsx({ sheets: [{ name: 'S', rows: `<row r="1"><c r="${ref}"><v>1</v></c></row>` }] });
    await expect(readWorkbook('a.xlsx', b)).rejects.toThrow(bad);
  }
});

test('a sheet whose used range is too large gets a clear message', async () => {
  const x = await makeXlsx({ sheets: [{ name: 'S', rows: row(1, n('A1', 1)) + row(500000, n('ZZ500000', 1)) }] });
  await expect(readWorkbook('a.xlsx', x)).rejects.toThrow(
    new WorkbookError(
      'This sheet is too large to open here (500,000 rows by 702 columns). Delete unused rows or columns, or split it into smaller sheets in Excel, then try again.',
    ),
  );
});

test('dxf numFmt does not override a cell number format', async () => {
  const zip = await JSZip.loadAsync(await makeXlsx({ sheets: [{ name: 'S', rows: row(1, str('A1', 'd')) + row(2, n('A2', 45352, 1)) }], numFmts: { 164: 'yyyy-mm-dd' }, xfs: [0, 164] }));
  const st = (await zip.file('xl/styles.xml')!.async('string')).replace('</styleSheet>', '<dxfs><dxf><numFmt numFmtId="164" formatCode="0.00"/></dxf></dxfs></styleSheet>');
  zip.file('xl/styles.xml', st);
  const book = await readWorkbook('a.xlsx', await zip.generateAsync({ type: 'uint8array' }));
  expect(book.sheet('S').columns[0].type).toBe('dateTime');
});

test('importSheetLoads', async () => {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  const book = await readWorkbook(
    'book.xlsx',
    await makeXlsx({
      sheets: [
        {
          name: 'Q1',
          rows:
            row(1, str('A1', 'id'), str('B1', 'name'), str('C1', 'wh'), str('D1', 'x')) +
            row(2, n('A2', 1), str('B2', ''), n('C2', 45352.5, 1), n('D2', 0.1)) +
            row(3, n('A3', 2), str('B3', 'Café'), n('C3', 61, 1), n('D3', 2)),
        },
      ],
    }),
  );
  const t = await importSheet(ds, book, 'Q1');
  expect(t.name).toBe('Q1');
  expect(t.source).toBe('book.xlsx, sheet Q1');
  expect(t.columns.map((c) => c.type)).toEqual(['int64', 'string', 'dateTime', 'double']);
  expect(await e.query('SELECT id, name, CAST(wh AS VARCHAR) AS w, x FROM "Q1" ORDER BY id')).toEqual([
    { id: 1, name: '', w: '2024-03-01 12:00:00', x: 0.1 },
    { id: 2, name: 'Café', w: '1900-03-01 00:00:00', x: 2 },
  ]);
});

test('formulaWithoutSavedResultIsAProblem', async () => {
  const d = await one(
    row(1, str('A1', 'num'), str('B1', 'text'), str('C1', 'empty')) +
      row(2, '<c r="A2"><f>SUM(1,2)</f></c>', '<c r="B2" t="str"><f>"x"</f></c>', '<c r="C2" t="str"><f>""</f><v></v></c>') +
      row(3, '<c r="A3"><f t="shared" si="0"/><v></v></c>', str('B3', 'b'), str('C3', 'c')),
  );
  expect(d.problems.map((p) => p.column)).toEqual(['num', 'text']);
  expect(d.problems[0].reason).toContain('2 cell(s) in column num');
  expect(d.problems[0].reason).toContain('formulas with no saved result');
});

test('placeholderZeroFormulaResultsAreAProblem', async () => {
  const rows = row(1, str('A1', 'total')) + row(2, '<c r="A2"><f>1+1</f><v>0</v></c>') + row(3, n('A3', 0));
  const d = await one(rows, { fullCalcOnLoad: true });
  expect(d.problems[0].reason).toContain('1 cell(s) in column total are formulas with no saved result');
  expect((await one(rows)).problems).toEqual([]);
});
