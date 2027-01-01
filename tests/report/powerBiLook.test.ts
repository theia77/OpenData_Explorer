import { describe, expect, test } from 'vitest';
import { loadReport, objectProp } from '../../src/report/load';
import { memoryProjectFiles } from '../../src/project/files';
import { diskChanges, duplicateNames, moveLayout, snapshotPages } from '../../src/project/pbipSave';
import { seriesColorOf } from '../../src/builder/format';

const theme = {
  background: '#FFFFFF', foreground: '#202020', dataColors: ['#118DFF', '#12239E'],
  textClasses: { title: { fontSize: 12, fontFace: 'DIN', color: '#252423' } },
  visualStyles: {
    '*': { '*': { background: [{ show: true }], categoryAxis: [{ showAxisTitle: true }], valueAxis: [{ showAxisTitle: true }] } },
    shape: { '*': { background: [{ show: false }] } },
  },
};
const lit = (v: string) => ({ expr: { Literal: { Value: v } } });
const themed = (ColorId: number, Percent: number) => ({ solid: { color: { expr: { ThemeDataColor: { ColorId, Percent } } } } });
const measure = (name: string) => ({ field: { Measure: { Expression: { SourceRef: { Entity: 'm' } }, Property: name } }, queryRef: `m.${name}`, nativeQueryRef: name });
const column = (name: string) => ({ field: { Column: { Expression: { SourceRef: { Entity: 't' } }, Property: name } }, queryRef: `t.${name}`, nativeQueryRef: name });
const at = (x: number, y: number, z = 0) => ({ x, y, z, width: 50, height: 40 });
type Json = Record<string, unknown>;
const visual = (name: string, type: string, extra: Json = {}, top: Json = {}): Json => ({ name, position: at(1, 2), visual: { visualType: type, ...extra }, ...top });

const project = (pages: Record<string, Json[]>, page: Json = {}, top: Json = {}) => memoryProjectFiles({
  'R/definition/report.json': JSON.stringify({
    ...top,
    themeCollection: { baseTheme: { name: 'T', type: 'SharedResources' } },
    resourcePackages: [{ name: 'SharedResources', type: 'SharedResources', items: [{ name: 'T', path: 'BaseThemes/T.json' }] }],
  }),
  'R/StaticResources/SharedResources/BaseThemes/T.json': JSON.stringify(theme),
  'R/definition/pages/pages.json': JSON.stringify({ pageOrder: Object.keys(pages) }),
  ...Object.fromEntries(Object.entries(pages).flatMap(([p, vs]) => [
    [`R/definition/pages/${p}/page.json`, JSON.stringify({ name: p, ...page })],
    ...vs.map((v) => [`R/definition/pages/${p}/visuals/${v.name as string}/visual.json`, JSON.stringify(v)]),
  ])),
});
const one = async (v: Json) => (await loadReport(project({ p: [v] }), 'R')).pages[0].visuals[0];

describe('the look a Power BI file gives its visuals', () => {
  test('colours named by the theme become colours, lighter or darker as asked', async () => {
    const v = await one(visual('a', 'card', { objects: { labels: [{ properties: { a: themed(0, 0), b: themed(0, -0.1), c: themed(1, 0.5), d: themed(3, 0) } }] } }));
    expect(['a', 'b', 'c', 'd'].map((p) => objectProp(v.objects, 'labels', p))).toEqual(['#FFFFFF', '#E6E6E6', '#909090', '#12239E']);
  });

  test('settings of the whole visual are found wherever the file lists them', async () => {
    const v = await one(visual('a', 'lineChart', {
      query: { queryState: { Category: { projections: [column('c')] }, Y: { projections: [measure('A'), measure('B')] } } },
      objects: {
        dataPoint: [{ properties: { fill: { solid: { color: lit("'#4A2C0C'") } } }, selector: { metadata: 'm.B' } }],
        label: [{ properties: { size: lit('1D') } }, { properties: { size: lit('2D'), bold: lit('true') }, selector: { id: 'default', hierarchyMatching: 1 } }],
      },
    }));
    expect(objectProp(v.objects, 'dataPoint', 'fill')).toBeUndefined();
    expect(seriesColorOf(v.objects, { measure: 'measure(m.B)' })).toBe('#4A2C0C');
    expect([objectProp(v.objects, 'label', 'size'), objectProp(v.objects, 'label', 'bold')]).toEqual([2, true]);
  });

  test('labels, legends, tables and slicers follow the theme too', async () => {
    const old = theme.visualStyles;
    const c = (color: string) => ({ solid: { color } });
    theme.visualStyles = {
      '*': { '*': { legend: [{ position: 'TopRight', labelColor: c('#111111') }], subTitle: [{ fontSize: 9 }] } },
      clusteredBarChart: { '*': { labels: [{ show: true }], valueAxis: [{ show: false }] } },
      tableEx: { '*': { columnHeaders: [{ backColor: c('#0F2742') }], values: [{ backColorSecondary: c('#F6F8FB') }] } },
    } as never;
    try {
      const bar = await one(visual('a', 'clusteredBarChart'));
      expect(objectProp(bar.objects, 'legend', 'position')).toBe('TopRight');
      expect([objectProp(bar.objects, 'labels', 'show'), objectProp(bar.objects, 'valueAxis', 'show')]).toEqual([true, false]);
      expect(objectProp(bar.vcObjects, 'subTitle', 'fontSize')).toBe(9);
      const table = await one(visual('a', 'tableEx'));
      expect([objectProp(table.objects, 'columnHeaders', 'backColor'), objectProp(table.objects, 'values', 'backColorSecondary')]).toEqual(['#0F2742', '#F6F8FB']);
    } finally { theme.visualStyles = old; }
  });
  test('the theme decides what a visual leaves open', async () => {
    const chart = await one(visual('a', 'lineChart', { objects: { valueAxis: [{ properties: { showAxisTitle: lit('false') } }] } }));
    expect(objectProp(chart.vcObjects, 'background', 'color')).toBe('#FFFFFF');
    expect(objectProp(chart.objects, 'categoryAxis', 'showAxisTitle')).toBe(true);
    expect(objectProp(chart.objects, 'valueAxis', 'showAxisTitle')).toBe(false);
    const shape = await one(visual('a', 'shape'));
    expect(objectProp(shape.vcObjects, 'background', 'show')).toBe(false);
  });

  test('a summed or counted field is called that, as the report asks', async () => {
    const sum = (Function: number) => ({ field: { Aggregation: { Expression: column('months').field, Function } }, queryRef: `F${Function}` });
    const v = visual('a', 'columnChart', { query: { queryState: { Category: { projections: [column('dept')] }, Y: { projections: [sum(5), { ...sum(0), displayName: 'Mine' }, sum(0)] } } } });
    const names = async (settings: Json) => {
      const files = project({ p: [v] }, {}, { settings });
      return (await loadReport(files, 'R')).pages[0].visuals[0].roles.Y.map((p) => p.displayName);
    };
    expect(await names({ useDefaultAggregateDisplayName: true })).toEqual(['Count of months', 'Mine', 'Sum of months']);
    expect(await names({})).toEqual([undefined, 'Mine', undefined]);
  });

  test('the words around a chart are as small as Power BI makes them', async () => {
    const v = await one(visual('a', 'lineChart', { objects: { legend: [{ properties: { fontSize: lit('12D') } }] } }));
    expect(['categoryAxis', 'valueAxis', 'labels', 'legend'].map((o) => objectProp(v.objects, o, 'fontSize'))).toEqual([9, 9, 9, 12]);
  });

  test('a chart is named after its fields unless it has a title or wants none', async () => {
    const query = { queryState: { Category: { projections: [column('dept')] }, Y: { projections: [measure('Leavers')] } } };
    const title = async (type: string, properties?: Json) => {
      const v = await one(visual('a', type, { query, ...(properties ? { visualContainerObjects: { title: [{ properties }] } } : {}) }));
      return objectProp(v.vcObjects, 'title', 'show') ? objectProp(v.vcObjects, 'title', 'text') : undefined;
    };
    expect(await title('columnChart')).toBe('Leavers by dept');
    expect(await title('columnChart', { text: lit("'Mine'") })).toBe('Mine');
    expect(await title('columnChart', { show: lit('false') })).toBeUndefined();
    expect(await title('cardVisual')).toBeUndefined();
  });

  test('visuals in a group are placed and stacked from where the group is', async () => {
    const group = { name: 'g', position: at(100, 200, 5), visualGroup: { displayName: 'G' } };
    const r = await loadReport(project({ p: [
      visual('above', 'shape', {}, { position: at(0, 0, 6) }), group,
      visual('inside', 'shape', {}, { position: at(10, 20, 900), parentGroupName: 'g' }), visual('below', 'shape', {}, { position: at(0, 0, 4) }),
    ] }), 'R');
    const inside = r.pages[0].visuals.find((v) => v.name === 'inside')!;
    expect([inside.x, inside.y]).toEqual([110, 220]);
    expect([...r.pages[0].visuals].sort((a, b) => a.z - b.z).map((v) => v.name)).toEqual(['below', 'g', 'inside', 'above']);
    expect(r.pages[0].visuals.every((v) => Number.isInteger(v.z))).toBe(true);
  });

  test('the picture behind a page is known', async () => {
    const image = { image: { url: { expr: { ResourcePackageItem: { PackageName: 'RegisteredResources', PackageType: 1, ItemName: 'bg.png' } } }, scaling: lit("'Fit'") } };
    const r = await loadReport(project({ p: [] }, { objects: { background: [{ properties: { image, transparency: lit('20D') } }] } }), 'R');
    expect(r.pages[0].background).toEqual({ picture: 'bg.png', scaling: 'Fit', transparency: 20 });
  });
});

describe('pages made by copying one', () => {
  const files = () => project(
    { p: [visual('a', 'shape')], q: [visual('a', 'shape'), visual('b', 'shape')] }, { visualInteractions: [{ source: 'a', target: 'b', type: 'NoFilter' }] },
  );
  test('their visuals have names of their own, so each can be edited', async () => {
    const r = await loadReport(files(), 'R');
    expect(duplicateNames(r)).toEqual([]);
    const [p, q] = r.pages;
    expect(p.visuals[0].name).toBe('a');
    expect(q.visuals[0].name).not.toBe('a');
    expect(q.visualInteractions![0]).toMatchObject({ source: q.visuals[0].name, target: 'b' });
  });
  test('a change is saved to the file it belongs to, under the name the file has', async () => {
    const r = await loadReport(files(), 'R');
    const original = await snapshotPages(files(), 'R');
    const changes = diskChanges(original, original, 'R', r, moveLayout(r, r.pages[1].visuals[0].name, { x: 30, y: 2, width: 50, height: 40 }));
    expect(changes.map((c) => c.path)).toEqual(['R/definition/pages/q/visuals/a/visual.json']);
    expect(JSON.parse(changes[0].after!)).toMatchObject({ name: 'a', position: { x: 30 } });
  });
});
