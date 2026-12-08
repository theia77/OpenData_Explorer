import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sqlIdent, sqlString, type Engine } from '../../src/engine/engine';
import { createNodeEngine } from '../helpers/nodeEngine';

describe('sql quoting', () => {
  it('sqlIdent double-quotes and escapes "', () => {
    expect(sqlIdent('a"b')).toBe('"a""b"');
  });
  it('sqlString single-quotes and escapes \'', () => {
    expect(sqlString("o'neil")).toBe("'o''neil'");
  });
});

describe('node engine', () => {
  let engine: Engine;
  beforeAll(async () => {
    engine = await createNodeEngine();
  });
  afterAll(async () => {
    await (engine as Engine & { close?: () => Promise<void> }).close?.();
  });

  it('converts bigint and null', async () => {
    expect(await engine.query('select 1::bigint as a, null as b')).toEqual([{ a: 1, b: null }]);
  });

  it('converts hugeint, decimal, date, timestamp and double specials', async () => {
    const [r] = await engine.query(
      `select 12::hugeint as h, 1.25::decimal(10,2) as d, -0.05::decimal(18,3) as dn,
        date '2020-01-02' as dt, timestamp '2020-01-02 03:04:05' as ts,
        'nan'::double as n, 'inf'::double as p, '-inf'::double as m, 1.5::double as f,
        true as t, 'x' as s`,
    );
    expect(r.h).toBe(12);
    expect(r.d).toBe(1.25);
    expect(r.dn).toBeCloseTo(-0.05, 10);
    expect(r.dt).toBe('2020-01-02');
    expect(r.ts).toBe('2020-01-02T03:04:05');
    expect(Number.isNaN(r.n)).toBe(true);
    expect(r.p).toBe(Infinity);
    expect(r.m).toBe(-Infinity);
    expect(r.f).toBe(1.5);
    expect(r.t).toBe(true);
    expect(r.s).toBe('x');
  });

  it('reads a registered file via read_csv', async () => {
    await engine.registerFile('x.csv', new TextEncoder().encode('a,b\n1,hi\n2,yo\n'));
    const rows = await engine.query("select * from read_csv('x.csv') order by a");
    expect(rows).toEqual([
      { a: 1, b: 'hi' },
      { a: 2, b: 'yo' },
    ]);
  });

  it('exec runs statements', async () => {
    await engine.exec('create table t(a integer); insert into t values (7)');
    expect(await engine.query('select a from t')).toEqual([{ a: 7 }]);
  });
});
