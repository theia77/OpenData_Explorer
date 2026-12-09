import { describe, expect, test } from 'vitest';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { memoryProjectFiles } from '../../src/project/files';
import { loadModel, findTable, findColumn, findMeasure, relationshipWhere } from '../../src/model/load';
import { printTmdl } from '../../src/tmdl/parse';

const files = await fixtureFiles('tests/fixtures/flight');

describe('loadModel', () => {
  test('referenceModelShape', async () => {
    const m = await loadModel(files, 'Flight_Delay_Diagnostic.SemanticModel');
    expect(m.tables.map((t) => t.name).sort()).toEqual(['Cascade Summary', 'Delay Causes', 'flights_dec2015_clean']);
    const f = findTable(m, 'FLIGHTS_DEC2015_CLEAN')!;
    expect(f.columns).toHaveLength(36);
    expect(findColumn(m, 'flights_dec2015_clean', 'day name')!.expression).toBe(
      `FORMAT(DATE(2015, 12, 'flights_dec2015_clean'[DAY]), "ddd")`,
    );
    expect(findColumn(m, 'flights_dec2015_clean', 'Day Name')!.sortByColumn).toBe('DAY_OF_WEEK');
    expect(m.tables.flatMap((t) => t.measures)).toHaveLength(15);
    expect(findMeasure(m, 'delay rate')!.formatString).toBe('0.00%;-0.00%;0.00%');
    expect(findTable(m, 'Delay Causes')!.partitions[0].kind).toBe('calculated');
    expect(findTable(m, 'Cascade Summary')!.partitions[0].kind).toBe('m');
    expect(findTable(m, 'flights_dec2015_clean')!.partitions[0].kind).toBe('m');
    expect(m.relationships).toEqual([]);
    expect(m.sourceQueryCulture).toBe('en-IN');
    expect(m.culture).toBe('en-US');
    expect(m.valueFilterBehavior).toBe('independent');
    expect(m.unsupported).toEqual([]);
    expect(m.docs.length).toBe(6);
    for (const d of m.docs) expect(printTmdl(d)).toBe(d.text);
  });

  test('parsesRelationship', async () => {
    const f = memoryProjectFiles({
      'M.SemanticModel/definition/model.tmdl': 'model Model\n\tculture: en-US\n',
      'M.SemanticModel/definition/relationships.tmdl':
        "relationship abc-123\n\tcrossFilteringBehavior: bothDirections\n\tisActive: false\n\tfromColumn: 'Fact Tbl'.CustKey\n\ttoColumn: Customer.CustKey\n\n",
    });
    const m = await loadModel(f, 'M.SemanticModel');
    expect(m.relationships).toEqual([
      { name: 'abc-123', fromTable: 'Fact Tbl', fromColumn: 'CustKey', toTable: 'Customer', toColumn: 'CustKey', crossFilter: 'both', isActive: false },
    ]);
  });

  test('unsupportedRelationshipKindsListed', async () => {
    const f = memoryProjectFiles({
      'M.SemanticModel/definition/model.tmdl': 'model Model\n\tculture: en-US\n',
      'M.SemanticModel/definition/relationships.tmdl':
        'relationship mm\n\ttoCardinality: many\n\tfromColumn: F.K\n\ttoColumn: D.K\n\n'
        + 'relationship oo\n\tfromCardinality: one\n\tfromColumn: F.K\n\ttoColumn: E.K\n\n'
        + 'relationship dt\n\tjoinOnDateBehavior: datePartOnly\n\tfromColumn: F.Day\n\ttoColumn: L.Date\n\n'
        + 'relationship ok\n\tfromColumn: F.K2\n\ttoColumn: G.K\n\n',
    });
    const m = await loadModel(f, 'M.SemanticModel');
    expect(m.relationships.map((r) => r.name)).toEqual(['mm', 'oo', 'dt', 'ok']);
    expect(m.unsupported).toEqual([
      { where: relationshipWhere('mm'), reason: 'many-to-many relationship' },
      { where: relationshipWhere('oo'), reason: 'one-to-one relationship' },
      { where: relationshipWhere('dt'), reason: 'relationship joinOnDateBehavior datePartOnly' },
    ]);
  });

  test('unknownObjectsListedNotDropped', async () => {
    const text = 'model Model\n\tculture: en-US\n\nrole X\n\tmodelPermission: read\n\nperspective Y\n';
    const f = memoryProjectFiles({ 'M.SemanticModel/definition/model.tmdl': text });
    const m = await loadModel(f, 'M.SemanticModel');
    expect(m.unsupported.map((u) => u.where)).toEqual(['role X', 'perspective Y']);
    expect(m.docs[0].text).toBe(text);
    expect(printTmdl(m.docs[0])).toBe(text);
  });
});

test('sourceCultureDefaultsToModelCulture', async () => {
  const f = memoryProjectFiles({ 'M.SemanticModel/definition/model.tmdl': 'model Model\n\tculture: de-DE\n' });
  const m = await loadModel(f, 'M.SemanticModel');
  expect(m.sourceQueryCulture).toBe('de-DE');
});
