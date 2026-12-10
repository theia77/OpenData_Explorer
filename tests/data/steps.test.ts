import { describe, expect, it } from 'vitest';
import { duckToModelType, planSteps, stepLabel } from '../../src/data/steps';
import type { DataColumn } from '../../src/data/steps';

const ab: DataColumn[] = [
  { name: 'a', type: 'int64' },
  { name: 'b', type: 'string' },
];

describe('planSteps', () => {
  it('planStepsNoSteps', () => {
    const p = planSteps(ab, []);
    expect(p).toEqual({
      ok: true,
      columns: ab,
      select: 'CAST("a" AS BIGINT) AS "a", CAST("b" AS VARCHAR) AS "b"',
    });
  });

  it('renameRemoveChange', () => {
    const raw: DataColumn[] = [...ab, { name: 'c', type: 'double' }];
    const p = planSteps(raw, [
      { kind: 'rename', column: 'a', to: 'Amount' },
      { kind: 'remove', column: 'b' },
      { kind: 'changeType', column: 'c', to: 'int64' },
    ]);
    expect(p).toEqual({
      ok: true,
      columns: [
        { name: 'Amount', type: 'int64' },
        { name: 'c', type: 'int64' },
      ],
      select: 'CAST("a" AS BIGINT) AS "Amount", CAST("c" AS BIGINT) AS "c"',
    });
  });

  it('stepOnRenamedColumn', () => {
    const p = planSteps(ab, [
      { kind: 'rename', column: 'a', to: 'x' },
      { kind: 'changeType', column: 'x', to: 'string' },
    ]);
    expect(p.ok && p.select).toContain('CAST("a" AS VARCHAR) AS "x"');
  });

  it('renameToExisting', () => {
    expect(planSteps(ab, [{ kind: 'rename', column: 'a', to: 'B' }])).toEqual({
      ok: false,
      step: 0,
      reason: 'A column named B already exists',
    });
  });

  it('renameToBlank', () => {
    expect(planSteps(ab, [{ kind: 'rename', column: 'a', to: '  ' }])).toEqual({
      ok: false,
      step: 0,
      reason: "A column name can't be blank",
    });
  });

  it('trims rename targets', () => {
    const p = planSteps(ab, [{ kind: 'rename', column: 'a', to: '  x ' }]);
    expect(p.ok && p.columns[0].name).toBe('x');
  });

  it('missingColumn', () => {
    expect(planSteps(ab, [{ kind: 'remove', column: 'zzz' }])).toEqual({
      ok: false,
      step: 0,
      reason: 'Column zzz no longer exists',
    });
  });

  it('quotesInNames', () => {
    const p = planSteps([{ name: 'we"ird', type: 'string' }], []);
    expect(p.ok && p.select).toBe('CAST("we""ird" AS VARCHAR) AS "we""ird"');
  });
});

describe('stepLabel', () => {
  it('labels', () => {
    expect(stepLabel({ kind: 'rename', column: 'a', to: 'Amount' })).toBe('Renamed a to Amount');
    expect(stepLabel({ kind: 'rename', column: 'a', to: ' Amount ' })).toBe('Renamed a to Amount');
    expect(stepLabel({ kind: 'remove', column: 'b' })).toBe('Removed b');
    expect(stepLabel({ kind: 'changeType', column: 'c', to: 'int64' })).toBe('Changed type of c to Whole number');
  });
});

describe('duckToModelType', () => {
  it('duckTypes', () => {
    for (const t of ['BIGINT', 'INTEGER', 'SMALLINT', 'TINYINT', 'UINTEGER', 'USMALLINT', 'UTINYINT'])
      expect(duckToModelType(t)).toBe('int64');
    expect(duckToModelType('DOUBLE')).toBe('double');
    expect(duckToModelType('FLOAT')).toBe('double');
    for (const t of ['DECIMAL(19,4)', 'DECIMAL(15,0)']) expect(duckToModelType(t)).toBe('decimal');
    for (const t of ['DECIMAL(18,2)', 'DECIMAL(18,0)', 'DECIMAL(19,2)']) expect(duckToModelType(t)).toBe('string');
    expect(duckToModelType('DECIMAL(38,10)')).toBe('string');
    expect(duckToModelType('BOOLEAN')).toBe('boolean');
    for (const t of ['DATE', 'TIMESTAMP', 'TIMESTAMP WITH TIME ZONE']) expect(duckToModelType(t)).toBe('dateTime');
    for (const t of ['VARCHAR', 'TIME', 'HUGEINT', 'UBIGINT', 'UUID', 'WEIRD']) expect(duckToModelType(t)).toBe('string');
  });
});

it('chainedTypeChangesNestOneCastPerStep', () => {
  const p = planSteps(
    [{ name: 'a', type: 'double' }],
    [
      { kind: 'changeType', column: 'a', to: 'int64' },
      { kind: 'changeType', column: 'a', to: 'double' },
    ],
  );
  expect(p.ok && p.select).toBe('CAST(CAST("a" AS BIGINT) AS DOUBLE) AS "a"');
});
