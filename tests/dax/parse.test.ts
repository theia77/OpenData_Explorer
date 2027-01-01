import { describe, expect, test } from 'vitest';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { loadModel } from '../../src/model/load';
import { parseDax, DaxSyntaxError } from '../../src/dax/parse';

const files = await fixtureFiles('tests/fixtures/parcel');
const model = await loadModel(files, 'Parcel_Delay_Report.SemanticModel');

describe('parseDax', () => {
  test('parses all reference measures', () => {
    const ms = model.tables.flatMap((t) => t.measures);
    expect(ms).toHaveLength(15);
    for (const m of ms) expect(() => parseDax(m.expression), m.name).not.toThrow();
  });
  test('parses Day Name column and calculated partition', () => {
    const col = model.tables.flatMap((t) => t.columns).find((c) => c.name === 'Day Name')!;
    expect(() => parseDax(col.expression!)).not.toThrow();
    const p = model.tables.find((t) => t.name === 'Delay Causes')!.partitions[0];
    expect(p.kind).toBe('calculated');
    expect(() => parseDax((p as { expression: string }).expression)).not.toThrow();
  });
  test('RANKX empty arg and keywords', () => {
    const e = parseDax(
      "RANKX(FILTER(ALL('parcels'[ORIGIN_DEPOT]), [Total Parcels] >= 500), [Delay Rate], , DESC, DENSE)",
    );
    expect(e.k).toBe('call');
    if (e.k !== 'call') return;
    expect(e.fn).toBe('RANKX');
    expect(e.args[2]).toBeNull();
    expect(e.args[3]).toEqual({ k: 'kw', v: 'DESC' });
    expect(e.args[4]).toEqual({ k: 'kw', v: 'DENSE' });
  });
  test('precedence', () => {
    expect(parseDax('1 + 2 * 3')).toEqual({
      k: 'bin', op: '+', l: { k: 'num', v: 1 },
      r: { k: 'bin', op: '*', l: { k: 'num', v: 2 }, r: { k: 'num', v: 3 } },
    });
  });
  test('string escape', () => {
    expect(parseDax('"a""b"')).toEqual({ k: 'str', v: 'a"b' });
  });
  test('identifiers', () => {
    expect(parseDax("'My ''T'[a]]b]")).toEqual({ k: 'col', table: "My 'T", name: 'a]b' });
    expect(parseDax('T[c]')).toEqual({ k: 'col', table: 'T', name: 'c' });
    expect(parseDax('[m]')).toEqual({ k: 'bracket', name: 'm' });
    expect(parseDax("'A B'")).toEqual({ k: 'tableRef', name: 'A B' });
    expect(parseDax('tbl')).toEqual({ k: 'tableRef', name: 'tbl' });
  });
  test('literals, functions, comments', () => {
    expect(parseDax('blank()')).toEqual({ k: 'blank' });
    expect(parseDax('TRUE()')).toEqual({ k: 'bool', v: true });
    expect(parseDax('false')).toEqual({ k: 'bool', v: false });
    expect(parseDax('1e3')).toEqual({ k: 'num', v: 1000 });
    expect(parseDax('1.5')).toEqual({ k: 'num', v: 1.5 });
    expect(parseDax('sum(T[c]) // c\n -- d\n /* e */')).toMatchObject({ k: 'call', fn: 'SUM' });
  });
  test('operators', () => {
    const n = (v: number) => ({ k: 'num', v });
    expect(parseDax('-2^2')).toEqual({ k: 'neg', e: { k: 'bin', op: '^', l: n(2), r: n(2) } });
    expect(parseDax('2^-1')).toEqual({ k: 'bin', op: '^', l: n(2), r: { k: 'neg', e: n(1) } });
    expect(parseDax('2^3^2')).toEqual({
      k: 'bin', op: '^', l: { k: 'bin', op: '^', l: n(2), r: n(3) }, r: n(2),
    });
    expect(parseDax('NOT a = 1')).toMatchObject({ k: 'not', e: { k: 'bin', op: '=' } });
    expect(parseDax('NOT a = 1 && b')).toMatchObject({ op: '&&', l: { k: 'not', e: { op: '=' } }, r: { k: 'tableRef' } });
    expect(parseDax('.5')).toEqual(n(0.5));
    expect(parseDax('1--1')).toEqual(n(1));
    expect(parseDax('f(,x)')).toMatchObject({ k: 'call', args: [null, { k: 'tableRef', name: 'x' }] });
    expect(parseDax('1 == 2')).toMatchObject({ op: '==' });
    expect(parseDax('a || b && c')).toMatchObject({ op: '||', r: { op: '&&' } });
    expect(parseDax('T[c] IN {1,2}')).toMatchObject({ op: 'IN', r: { k: 'list' } });
    expect(parseDax('{{"a"},{"b"}}')).toEqual({
      k: 'list', items: [[{ k: 'str', v: 'a' }], [{ k: 'str', v: 'b' }]],
    });
    expect(parseDax('"a" & "b" <> "c"')).toMatchObject({ op: '<>' });
  });
  test('errors', () => {
    expect(() => parseDax('SUM(T[c]')).toThrow(DaxSyntaxError);
    try { parseDax('SUM(T[c]'); } catch (e) { expect((e as DaxSyntaxError).pos).toBe(8); }
    expect(() => parseDax('VAR x = 1')).toThrow('Expected RETURN');
    expect(() => parseDax('1 RETURN 2')).toThrow(DaxSyntaxError);
    expect(() => parseDax('VAR = 1 RETURN 1')).toThrow('Expected a variable name');
    expect(() => parseDax('1 + ')).toThrow(DaxSyntaxError);
    expect(() => parseDax('1 2')).toThrow(DaxSyntaxError);
  });
});
