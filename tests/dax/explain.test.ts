import { afterEach, describe, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { createDataset, datasetModel, importCsv } from '../../src/data/dataset';
import { addMeasure } from '../../src/data/measures';
import { SqlEvaluator } from '../../src/dax/evaluator';
import { explainMeasure, stepValues, toDax, type ExplainStep } from '../../src/dax/explain';
import { parseDax } from '../../src/dax/parse';
import type { ColFilter } from '../../src/dax/context';

const engines: { close(): Promise<void> }[] = [];
afterEach(async () => { while (engines.length) await engines.pop()!.close(); });

async function shop(measures: Record<string, string>) {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'shop.csv', new TextEncoder().encode('region,amount,qty\nNorth,10,1\nSouth,2.5,4\nNorth,1,2\nEast,,3\n'));
  for (const [name, expression] of Object.entries(measures)) {
    const r = await addMeasure(ds, { table: 'shop', name, expression });
    expect(r, name).toMatchObject({ ok: true });
  }
  const model = datasetModel(ds);
  const explain = async (name: string, filters: ColFilter[] = []) => {
    const x = explainMeasure(model, name)!;
    const values = await stepValues(new SqlEvaluator(e, model), x.step, filters);
    const list: [string, unknown][] = [];
    const visit = (s: ExplainStep) => { const v = values.get(s); list.push([s.title, v && ('value' in v ? v.value : v.reason)]); s.children.forEach(visit); };
    visit(x.step);
    return { words: x.words, list };
  };
  return { explain, model };
}

describe('a formula written back', () => {
  test.each([
    'SUM(shop[amount])', "SUM('my shop'[a]]b])", '1 - (2 - 3)', '(1 + 2) * 3 / 4', '-(-1)', '1 - -2', '2 ^ -3', '-(1 + 2)', 'NOT (TRUE() && FALSE())', '(NOT TRUE()) = FALSE()',
    '"say ""hi""" & "x"', 'RANKX(ALL(shop[region]), [Total], , DESC, DENSE)', 'CALCULATE([Total], shop[region] = "North" || shop[region] = "South")',
    'DATEADD(d[Date], -1, MONTH)', "COUNTROWS('Double')", '{ ("A", 1), ("B", 2) }', 'IF([a] >= 1, BLANK(), 0.5)',
  ])('%s', (text) => {
    const e = parseDax(text);
    expect(parseDax(toDax(e))).toEqual(e);
  });
});

describe('a measure explained', () => {
  test('sumSaysWhatIsAddedAndHowMany', async () => {
    const { explain } = await shop({ Total: 'SUM(shop[amount])' });
    expect(await explain('Total')).toEqual({
      words: 'The sum of amount.',
      list: [['Total: the sum of amount', 13.5], ['How many values were added', 3]],
    });
  });

  test('partsInsideCalculateAreWorkedOutUnderItsFilters', async () => {
    const { explain } = await shop({
      Total: 'SUM(shop[amount])', Units: 'SUM(shop[qty])', 'North price': 'CALCULATE(DIVIDE([Total], [Units]), shop[region] = "North")',
    });
    const { words, list } = await explain('North price');
    expect(words).toBe('(Total divided by Units, or blank when that is zero or blank), counting only where region is "North".');
    const at = (title: string) => list.filter(([t]) => t === title).map(([, v]) => v);
    expect(list[0][1]).toBeCloseTo(11 / 3);
    expect(at('Total divided by Units, or blank when that is zero or blank, without that change of filters')[0]).toBeCloseTo(13.5 / 10);
    expect(at('Total: the sum of amount')).toEqual([11]);
    expect(at('Units: the sum of qty')).toEqual([3]);
  });

  test('theFiltersOfThePageApplyToEveryPart', async () => {
    const { explain, model } = await shop({ Total: 'SUM(shop[amount])', Share: 'DIVIDE([Total], CALCULATE([Total], ALL(shop[region])))' });
    const south: ColFilter = { col: { table: model.tables[0].name, column: 'region' }, sql: (c) => `${c} = 'South'` };
    const { list } = await explain('Share', [south]);
    expect(list[0][1]).toBeCloseTo(2.5 / 13.5);
    expect(list.find(([t]) => t === 'Total, ignoring any filter on region')![1]).toBe(13.5);
    expect(list.filter(([t]) => t === 'Total: the sum of amount').map(([, v]) => v)).toEqual([2.5, 13.5]);
  });

  test('rowByRowPartsSayHowOftenAndNeverShowOneValueForAll', async () => {
    const { explain } = await shop({ Total: 'SUM(shop[amount])', Worth: 'SUMX(shop, shop[amount] * shop[qty])', Mean: 'AVERAGEX(VALUES(shop[region]), [Total])' });
    expect((await explain('Worth')).list).toEqual([
      ['Worth: (amount times qty), worked out for each row of shop, then added up', 22],
      ['How many times it is worked out: once for each row of shop', 4], ['The lowest result', 2], ['The highest result', 10],
    ]);
    expect((await explain('Mean')).list).toEqual([
      ['Mean: Total, worked out for each region in view, then averaged', 6.75],
      ['How many times it is worked out: once for each region in view', 3], ['All the results added up', 13.5], ['How many results are not blank', 2],
      ['Total: the sum of amount', undefined],
    ]);
  });

  test('choicesShowTheCheckAndEachResult', async () => {
    const { explain } = await shop({
      Total: 'SUM(shop[amount])', Grade: 'IF([Total] > 10, "Good", "Low")', Size: 'SWITCH(TRUE(), [Total] > 100, "Big", [Total] > 10, "Middle", "Small")',
      Rank: 'RANKX(ALL(shop[region]), [Total])', One: 'SELECTEDVALUE(shop[region], "Several")',
    });
    const grade = await explain('Grade');
    expect(grade.words).toBe('"Good" if (Total is more than 10), otherwise "Low".');
    expect(grade.list.slice(0, 2)).toEqual([[`Grade: ${grade.words.slice(0, -1)}`, 'Good'], ['The check: Total is more than 10', true]]);
    const size = await explain('Size');
    expect(size.list[0][1]).toBe('Middle');
    expect(size.list.filter(([t]) => t.startsWith('Choice')).map(([, v]) => v)).toEqual([false, true]);
    expect((await explain('Rank')).list.at(-1)).toEqual(['How many are compared: each region whatever the filters', 3]);
    expect((await explain('One')).list).toEqual([['One: the region picked, or "Several" when it isn\'t exactly one', 'Several'], ['How many different values of region are in view', 3]]);
  });

  test('blankIsAValueAndAPartThatFailsDoesNotHideTheOthers', async () => {
    const { explain, model } = await shop({ Total: 'SUM(shop[amount])', Size: 'IF(ISBLANK([Total]), 0, ABS([Total]))' });
    const east: ColFilter = { col: { table: model.tables[0].name, column: 'region' }, sql: (c) => `${c} = 'East'` };
    const { list } = await explain('Size', [east]);
    expect(list[0][1]).toBe(0);
    expect(list.find(([t]) => t.startsWith('The check'))![1]).toBe(true);
    expect(list.find(([t]) => t.startsWith('If it is false'))![1]).toMatch(/ABS of BLANK/);
    expect(list.find(([t]) => t === 'Total: the sum of amount')![1]).toBeNull();
  });

  test('aMeasureThatIsNotThereIsNotExplained', async () => {
    const { model } = await shop({});
    expect(explainMeasure(model, 'Nope')).toBeUndefined();
  });
});
