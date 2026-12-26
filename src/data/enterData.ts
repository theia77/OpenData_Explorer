import { importCsv, type Dataset, type ImportedTable } from './dataset';

// Enter data: a small table typed or pasted into the app. It is read as a CSV file is, so types are found the same way.

/** A block copied from a spreadsheet: rows by line, cells by tab; a cell in quotes may hold both. */
export function parsePasted(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const t = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === '\t') { rows.at(-1)!.push(cell); cell = ''; } else if (c === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]); } else cell += c;
  }
  rows.at(-1)!.push(cell);
  return rows;
}

/** Makes a table of the typed cells; empty rows, and columns with neither name nor cell, are left out. */
export async function enterData(ds: Dataset, name: string, header: string[], cells: string[][]): Promise<{ ok: true; table: ImportedTable } | { ok: false; reason: string }> {
  const no = (reason: string) => ({ ok: false as const, reason });
  if (name.trim() === '') return no('Give the table a name.');
  const rows = cells.filter((r) => r.some((c) => c.trim() !== ''));
  if (rows.length === 0) return no('Type or paste at least one row.');
  const used = header.map((_, i) => i).filter((i) => rows.some((r) => (r[i] ?? '').trim() !== ''));
  const names = used.map((i) => header[i].trim());
  const blank = names.findIndex((n) => n === '');
  if (blank >= 0) return no(`Column ${used[blank] + 1} needs a name.`);
  const twice = names.find((n, i) => names.findIndex((m) => m.toLowerCase() === n.toLowerCase()) !== i);
  if (twice !== undefined) return no(`Two columns are named ${twice}.`);
  if (ds.tables.some((t) => t.name.toLowerCase() === name.trim().toLowerCase())) return no(`There is already a table named ${name.trim()}.`);
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  // A cell left empty is a blank; quoting it would make it an empty text.
  const line = (r: string[]) => used.map((i) => ((r[i] ?? '').trim() === '' ? '' : q((r[i]).trim()))).join(',');
  const csv = [names.map(q).join(','), ...rows.map(line)].join('\n');
  try {
    const table = await importCsv(ds, `${name.trim()}.csv`, new TextEncoder().encode(`${csv}\n`));
    table.source = 'Typed in';
    return { ok: true, table };
  } catch (e) {
    return no(e instanceof Error ? e.message : String(e));
  }
}
