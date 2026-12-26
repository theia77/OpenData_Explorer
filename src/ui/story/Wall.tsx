import { memo } from 'react';
import { VISUAL_TYPES } from '../../builder/roles';
import { byRegion, REGIONS, totals } from './data';
import { between } from './ease';

const ALL = totals();
const SUM = ALL.sales;
const top = Math.max(...byRegion);
const ranked = [...byRegion].sort((a, b) => b - a);
const months = ALL.byMonth.map((v) => v / Math.max(...ALL.byMonth));
const arc = (cx: number, cy: number, r: number, from: number, to: number) => {
  const at = (p: number) => `${(cx + r * Math.sin(p * 2 * Math.PI)).toFixed(2)} ${(cy - r * Math.cos(p * 2 * Math.PI)).toFixed(2)}`;
  return `M${at(from)}A${r} ${r} 0 ${to - from > 0.5 ? 1 : 0} 1 ${at(to)}`;
};
const runs = byRegion.map((v, i) => ({ from: byRegion.slice(0, i).reduce((a, b) => a + b, 0) / SUM, size: v / SUM }));
const shade = [1, 0.72, 0.5, 0.32];

/** One small drawing per kind of visual, in a box 128 wide and 58 high, at moment p of its own build. */
const DRAWN: [string, (p: number) => JSX.Element][] = [
  ['clusteredColumnChart', (p) => <>{byRegion.map((v, i) => <rect key={i} className="odx-pic__bar" x={4 + i * 32} width="22" rx="2" y={58 - (v / top) * 56 * p} height={(v / top) * 56 * p} />)}</>],
  ['lineChart', (p) => <path className="odx-pic__line" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - p} d={months.map((v, i) => `${i ? 'L' : 'M'}${4 + i * 24} ${(62 - v * 54).toFixed(1)}`).join('')} />],
  ['donutChart', (p) => <>{runs.map((r, i) => <path key={i} className="odx-pic__ribbon" strokeWidth="11" opacity={shade[i]} d={arc(64, 29, 23, r.from * p, (r.from + r.size * 0.985) * p + 0.0001)} />)}</>],
  ['treemap', (p) => {
    const left = (ranked[0] + ranked[1]) / SUM; const split = ranked[0] / (ranked[0] + ranked[1]); const low = ranked[2] / (ranked[2] + ranked[3]);
    const boxes = [[0, 0, left, split], [0, split, left, 1 - split], [left, 0, 1 - left, low], [left, low, 1 - left, 1 - low]];
    return <>{boxes.map(([x, y, w, h], i) => { const q = between(p, i * 0.15, 0.55 + i * 0.15); return <rect key={i} className="odx-pic__bar" opacity={shade[i] * q} x={x * 128 + 1} y={y * 58 + 1} width={(w * 128 - 2) * q} height={(h * 58 - 2) * q} rx="2" />; })}</>;
  }],
  ['waterfallChart', (p) => <>{[...runs, { from: 0, size: 1 }].map((r, i) => { const q = between(p, i * 0.14, 0.4 + i * 0.14); return <rect key={i} className={i < 4 ? 'odx-pic__bar' : 'odx-pic__bar odx-pic__bar--second'} x={2 + i * 26} width="20" rx="2" y={58 - (r.from + r.size * q) * 56} height={r.size * q * 56} />; })}</>],
  ['funnel', (p) => <>{ranked.map((v, i) => { const w = (v / top) * 120 * between(p, i * 0.15, 0.55 + i * 0.15); return <rect key={i} className="odx-pic__bar" opacity={1 - i * 0.18} x={64 - w / 2} width={w} y={i * 15} height="12" rx="2" />; })}</>],
  ['gauge', (p) => <><path className="odx-pic__track" strokeWidth="11" d={arc(64, 52, 42, -0.25, 0.25)} /><path className="odx-pic__ribbon" strokeWidth="11" d={arc(64, 52, 42, -0.25, -0.25 + 0.5 * (SUM / 12000) * p + 0.0001)} /></>],
  ['scatterChart', (p) => <>{ALL.byMonth.map((_, i) => { const q = between(p, i * 0.1, 0.5 + i * 0.1); return <circle key={i} className={i % 2 ? 'odx-pic__bar odx-pic__bar--second' : 'odx-pic__bar'} cx={10 + i * 22} cy={60 - months[i] * 52} r={(4 + (ALL.ordersByMonth[i] / 40)) * q} opacity=".85" />; })}</>],
  ['ribbonChart', (p) => <>{[0, 1, 2].map((i) => <path key={i} className="odx-pic__ribbon" strokeWidth="12" opacity={shade[i]} pathLength="1" strokeDasharray="1" strokeDashoffset={1 - p} d={[`M2 9H30C50 9 44 29 64 29S100 9 126 9`, `M2 29H30C50 29 44 9 64 9S100 29 126 29`, `M2 49H126`][i]} />)}</>],
  ['pivotTable', (p) => <>{REGIONS.map((name, r) => <g key={name} opacity={between(p, r * 0.18, 0.4 + r * 0.18)}><rect className="odx-pic__track-fill" x="0" y={r * 15} width="128" height="12" rx="2" />{[0, 1, 2].map((c) => <rect key={c} className="odx-pic__bar" opacity={0.25 + 0.7 * (byRegion[r] / top) * months[c * 2 + 1]} x={40 + c * 30} y={r * 15} width="27" height="12" rx="2" />)}</g>)}</>],
  ['decompositionTreeVisual', (p) => <>{ranked.map((v, i) => <g key={i}><path className="odx-pic__track" strokeWidth="1.5" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - between(p, 0.1, 0.6)} d={`M38 29C58 29 54 ${6 + i * 15} 74 ${6 + i * 15}`} /><rect className="odx-pic__bar" opacity={shade[i]} x="74" y={2 + i * 15} height="8" rx="2" width={(v / top) * 52 * between(p, 0.45, 1)} /></g>)}<rect className="odx-pic__bar" x="0" y="23" width={38 * between(p, 0, 0.3)} height="12" rx="2" /></>],
  ['keyDriversVisual', (p) => <>{ranked.map((v, i) => { const q = between(p, i * 0.15, 0.55 + i * 0.15); return <g key={i}><line className="odx-pic__rule" x1="0" x2={(v / top) * 112 * q} y1={7 + i * 15} y2={7 + i * 15} strokeWidth="3" /><circle className="odx-pic__bar odx-pic__bar--second" cx={(v / top) * 112 * q + 7} cy={7 + i * 15} r={6 * q} /></g>; })}</>],
];
const TILES = DRAWN.map(([type, draw]) => ({ label: VISUAL_TYPES.find((v) => v.type === type)!.label, draw }));

/** Tile i at p of its arrival and q of its drawing. */
const Tile = memo(function Tile({ i, p, q }: { i: number; p: number; q: number }) {
  return (
    <g opacity={p} transform={`translate(${(i % 3) * 164} ${Math.floor(i / 3) * 107 + (1 - p) * 26})`}>
      <rect className="odx-pic__card" x=".5" y=".5" width="151" height="98" rx="8" />
      <text className="odx-pic__label" x="12" y="21">{TILES[i].label}</text>
      <g transform="translate(12 32)">{TILES[i].draw(q)}</g>
    </g>
  );
});

/** The tour's last picture: twelve kinds of visual that build one after another. `w` runs from 0 to 1. */
export function Wall({ w }: { w: number }) {
  return (
    <g>
      {TILES.map(({ label }, i) => {
        const p = between(w, 0.1 + i * 0.03, 0.26 + i * 0.03);
        return p > 0 && <Tile key={label} i={i} p={p} q={between(w, 0.16 + i * 0.03, 0.42 + i * 0.03)} />;
      })}
    </g>
  );
}
