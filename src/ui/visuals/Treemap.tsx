import { seriesColorOf } from '../../builder/format';
import { formatValue } from '../../format/format';
import type { Literal } from '../../report/types';
import { groupKey } from '../../query/series';
import { sameLiteral } from '../interaction';
import { pt, themeColor } from '../theme';
import { DIMMED, valueText } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { squarify } from './squarify';
import { onColour } from './Stacked';
import { fieldFormat, labelFormat, roleItems, scaleMaxOf, useVisualData } from './useVisualData';

/** More tiles than this are too small to see or point at. */
const MAX_TILES = 500;

/** A tile per category, its area the value; with details, each category's tile is split into theirs. */
export function Treemap(props: VisualProps) {
  const data = useVisualData(props, { chart: 'filter' });
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const { project, visual, grouping, dispatch } = props;
  const { theme } = project.report;
  const [group] = roleItems(data.spec, 'Group');
  const [detail] = roleItems(data.spec, 'Details');
  const [value] = roleItems(data.spec, 'Values');
  if (!group || !value) return <Placeholder reason="treemap without a category and a value" />;
  const fmt = labelFormat(visual.objects, 'labels', grouping);
  if ('unsupported' in fmt) return <Placeholder reason={fmt.unsupported} />;
  const { rows } = data.result;
  const numbers = rows.map((r) => r[value.key] ?? null);
  if (numbers.some((v) => v !== null && typeof v !== 'number')) return <Placeholder reason="treemap values that are not numbers" />;
  if (numbers.some((v) => (v as number) < 0)) return <Placeholder reason="a treemap with negative values" />;

  const fs = fieldFormat(project.model, value.field);
  const max = scaleMaxOf(numbers);
  const groups = new Map<string, { value: Literal; name: string; size: number; leaves: { name: string; size: number; text: string }[] }>();
  let left = 0;
  try {
    rows.forEach((r, i) => {
      const size = numbers[i] as number | null;
      if (!size) return;
      if (i >= MAX_TILES) { left++; return; }
      const v = r[group.key] ?? null;
      const g = groups.get(groupKey(v)) ?? { value: v, name: valueText(v, fieldFormat(project.model, group.field), grouping), size: 0, leaves: [] };
      groups.set(groupKey(v), g);
      g.size += size;
      g.leaves.push({ name: detail ? valueText(r[detail.key] ?? null, fieldFormat(project.model, detail.field), grouping) : '', size, text: fmt(size, fs, max) });
    });
  } catch (e) {
    return <Placeholder reason={e instanceof Error ? e.message : String(e)} />;
  }
  const list = [...groups.values()].sort((a, b) => b.size - a.size);
  const label = theme.textClasses.label ?? {};
  // Laid out in the visual's own shape, then placed in percent: a resize keeps the tiles in proportion.
  const box = { x: 0, y: 0, width: Math.max(1, visual.width), height: Math.max(1, visual.height) };
  const pc = (n: number, of: number) => `${(n / of) * 100}%`;
  const place = (t: { x: number; y: number; width: number; height: number }) => ({ left: pc(t.x, box.width), top: pc(t.y, box.height), width: pc(t.width, box.width), height: pc(t.height, box.height) });
  const head = detail ? 20 : 0;
  return (
    <div className="odx-treemap" style={{ fontSize: pt(label.fontSize), fontFamily: label.fontFace }}>
      <div className="odx-treemap__area">
        {squarify(list.map((g) => g.size), box).map((t, i) => {
          const g = list[i];
          const colour = seriesColorOf(visual.objects, { table: group.field.table, column: group.field.name, value: g.value }) ?? themeColor(theme, i);
          const on = data.selected?.some((s) => sameLiteral(s, g.value)) ?? false;
          const parts = squarify(g.leaves.map((l) => l.size), { x: t.x, y: t.y + Math.min(head, t.height / 3), width: t.width, height: t.height - Math.min(head, t.height / 3) });
          const pick = (e: { ctrlKey: boolean; metaKey: boolean }) => dispatch({ type: 'highlight', source: visual.name, field: group.field, value: g.value, additive: e.ctrlKey || e.metaKey });
          return (
            <div key={i} style={{ color: onColour(colour), opacity: data.selected && !on ? DIMMED : 1 }}>
              <button type="button" className="odx-treemap__group" style={{ ...place(t), background: colour }} aria-pressed={on} aria-label={detail ? g.name : `${g.name}: ${g.leaves[0].text}`} title={g.name} onClick={pick}>
                {detail && <span>{g.name}</span>}
              </button>
              {g.leaves.map((l, k) => {
                const name = detail ? l.name : g.name;
                return (
                  <div key={k} className="odx-treemap__tile" style={place(parts[k])} title={`${detail ? `${g.name}, ` : ''}${name}: ${l.text}`} onClick={pick}>
                    <span>{name}</span><span className="odx-treemap__value">{l.text}</span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {left > 0 && <div className="odx-matrix__note" role="note">{`Showing the largest ${MAX_TILES} of ${formatValue(rows.length, '#,0', grouping)} tiles`}</div>}
    </div>
  );
}
