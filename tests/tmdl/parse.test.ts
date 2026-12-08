import { describe, expect, test } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parseTmdl, printTmdl } from '../../src/tmdl/parse';

const FIXTURE = path.resolve('tests/fixtures/flight');

async function tmdlPaths(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await tmdlPaths(p)));
    else if (e.name.endsWith('.tmdl')) out.push(p);
  }
  return out;
}

describe('tmdl parser', () => {
  test('roundTripsEveryFixtureFileByteExact', async () => {
    const paths = await tmdlPaths(FIXTURE);
    expect(paths.length).toBeGreaterThanOrEqual(6);
    for (const p of paths) {
      const bytes = await fs.readFile(p);
      const text = new TextDecoder('utf-8').decode(bytes); // BOM kept
      expect(printTmdl(parseTmdl(p, text))).toBe(text);
      expect(new TextEncoder().encode(printTmdl(parseTmdl(p, text)))).toEqual(new Uint8Array(bytes));
    }
  });

  test('parsesMultilineMeasure', async () => {
    const p = path.join(FIXTURE, 'Flight_Delay_Diagnostic.SemanticModel/definition/tables/flights_dec2015_clean.tmdl');
    const text = await fs.readFile(p, 'utf8');
    const doc = parseTmdl(p, text);
    const table = doc.roots.find((n) => n.kind === 'table')!;
    expect(table.name).toBe('flights_dec2015_clean');
    const m = table.children.find((n) => n.kind === 'measure' && n.name === 'Total Operated Flights')!;
    expect(m.expression!.startsWith('CALCULATE(')).toBe(true);
    expect(m.expression).toContain('[DIVERTED] = 0');
    expect(m.props.formatString).toBe('#,0');
    expect(text.slice(m.start, m.end)).toContain('measure');
  });

  test('handlesCrlfAndQuotedNames', () => {
    const t = "table 'My ''T'\r\n\tmeasure M = 1 + 1\r\n\t\tformatString: 0\r\n";
    const doc = parseTmdl('x.tmdl', t);
    expect(doc.roots[0].name).toBe("My 'T");
    expect(doc.roots[0].children[0].expression).toBe('1 + 1');
    expect(doc.roots[0].children[0].props.formatString).toBe('0');
    expect(printTmdl(doc)).toBe(t);
  });
});
