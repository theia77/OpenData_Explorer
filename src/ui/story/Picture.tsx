import { memo } from 'react';
import { byRegion, MONTHS, REGIONS, ROWS, totals } from './data';
import { between, clamp } from './ease';
import { Wall } from './Wall';

const mix = (a: number, b: number, p: number) => a + (b - a) * p;

const W = 480;
const ROW = 34;
const SHEET_Y = 40;
const SALES_X = 372;
const PICKED = 3; // West
export const QUESTION = 'Orders by month';
const ALL = totals();
const ONE = totals(PICKED);
const number = (v: number) => Math.round(v).toLocaleString('en-US');

/** The bars' card: where bar i ends up. */
const BASE = 216;
const barAt = (i: number) => ({ x: 24 + i * 52, w: 34, h: (byRegion[i] / Math.max(...byRegion)) * 92 });
const line = (values: number[]) => values.map((v, i) => [268 + i * 38, BASE - (v / Math.max(...ALL.byMonth)) * 92]);

// Parts that stand still are not worked out again while others move.
const Card = memo(function Card({ x, y, w, h, title, p }: { x: number; y: number; w: number; h: number; title: string; p: number }) {
  return (
    <g opacity={p} transform={`translate(0 ${(1 - p) * 18})`}>
      <rect className="odx-pic__card" x={x + 0.5} y={y + 0.5} width={w - 1} height={h - 1} rx="8" />
      <text className="odx-pic__label" x={x + 12} y={y + 22}>{title}</text>
    </g>
  );
});

/** Row i of the spreadsheet. */
const Row = memo(function Row({ i, p }: { i: number; p: number }) {
  const r = ROWS[i];
  const y = SHEET_Y + ROW * (i + 1);
  return (
    <g opacity={p} transform={`translate(${(1 - p) * -14} 0)`}>
      <line className="odx-pic__rule" x1="0" x2={W} y1={y} y2={y} />
      {[r.region, r.month, r.orders, r.sales].map((v, c) => (
        <text key={c} className="odx-pic__text" x={[16, 136, 316, 464][c]} y={y + 22} textAnchor={c > 1 ? 'end' : 'start'}>{v}</text>
      ))}
    </g>
  );
});

/**
 * The start page's picture at moment `t`. 0 to 1: a spreadsheet fills in. 1 to 2: its cells become a report. 2 to 3: a
 * click on one bar filters the rest. 3 to 4: a typed question adds a chart. `wall` (0 to 1) then clears it all away for
 * the kinds of visual there are.
 */
export function Picture({ t, wall = 0 }: { t: number; wall?: number }) {
  const sheet = 1 - between(t, 1.12, 1.45);
  const picked = between(t, 2.24, 2.5) * (1 - between(t, 2.86, 3.02));
  const asked = between(t, 2.98, 3.14);
  const typed = Math.round(clamp((t - 3.1) / 0.16) * QUESTION.length);
  const counted = between(t, 1.25, 1.75);
  const drawn = between(t, 1.4, 1.85);
  const now = (all: number, one: number) => number(mix(all, one, picked) * counted);
  const points = line(ALL.byMonth.map((v, i) => mix(v, ONE.byMonth[i], picked)));
  const path = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const target = barAt(PICKED);
  const hand = between(t, 2, 2.2);
  const ring = clamp((t - 2.22) / 0.2);
  // The camera goes in for the click, then back out to see the rest follow.
  const near = 1 + 0.32 * between(t, 1.95, 2.18) * (1 - between(t, 2.36, 2.62));
  const away = between(wall, 0, 0.16);

  return (
    <svg className="odx-pic" viewBox={`0 0 ${W} 420`} aria-hidden="true" focusable="false">
      {sheet > 0 && (
        <g opacity={sheet}>
          <rect className="odx-pic__card" x=".5" y={SHEET_Y + 0.5} width={W - 1} height={ROW * 9 - 1} rx="8" />
          {['Region', 'Month', 'Orders', 'Sales'].map((name, i) => (
            <text key={name} className="odx-pic__head" x={[16, 136, 316, 464][i]} y={SHEET_Y + 23} textAnchor={i > 1 ? 'end' : 'start'}>{name}</text>
          ))}
          {ROWS.map((_, i) => <Row key={i} i={i} p={between(t, -0.45 + i * 0.09, -0.2 + i * 0.09)} />)}
        </g>
      )}

      {t > 0.65 && away < 1 && (
      <g opacity={1 - away} transform={`translate(${away * W * 0.09} ${away * 38}) scale(${1 - away * 0.18})`}>
      <g transform={`translate(${target.x + 17} 180) scale(${near}) translate(${-target.x - 17} -180)`}>
      {/* The report sits in the middle until the question needs the room under it. */}
      <g transform={`translate(0 ${(1 - asked) * 62})`}>
        <Card x={0} y={0} w={152} h={64} title="Sales" p={between(t, 1.2, 1.5)} />
        <Card x={164} y={0} w={152} h={64} title="Orders" p={between(t, 1.26, 1.56)} />
        <Card x={328} y={0} w={152} h={64} title="Per order" p={between(t, 1.32, 1.62)} />
        <Card x={0} y={76} w={234} h={168} title="Sales by region" p={between(t, 1.15, 1.45)} />
        <Card x={246} y={76} w={234} h={168} title="Sales by month" p={between(t, 1.38, 1.68)} />
        <g opacity={between(t, 1.25, 1.55)}>
          <text className="odx-pic__value" x="12" y="50">{now(ALL.sales, ONE.sales)}</text>
          <text className="odx-pic__value" x="176" y="50">{now(ALL.orders, ONE.orders)}</text>
          <text className="odx-pic__value" x="340" y="50">
            {(mix(ALL.sales, ONE.sales, picked) / mix(ALL.orders, ONE.orders, picked) * counted).toFixed(1)}
          </text>
        </g>

        {/* Each bar starts as a Sales cell of the spreadsheet. */}
        {REGIONS.map((name, i) => {
          const lit = between(t, 0.7 + i * 0.05, 0.85 + i * 0.05);
          const go = between(t, 1.02 + i * 0.07, 1.42 + i * 0.07);
          const bar = barAt(i);
          const cellY = SHEET_Y + ROW * (i + 1) + 5 - (1 - asked) * 62;
          const lift = Math.sin(Math.PI * go) * -22;
          return (
            <g key={name}>
              <rect
                className="odx-pic__bar" rx={mix(4, 3, go)} opacity={lit * mix(0.28, 1, go) * (i === PICKED ? 1 : 1 - picked * 0.68)}
                x={mix(SALES_X, bar.x, go)} width={mix(100, bar.w, go)}
                y={mix(cellY, BASE - bar.h, go) + lift} height={mix(24, bar.h, go)}
              />
              <text className="odx-pic__axis" x={bar.x + bar.w / 2} y="234" textAnchor="middle" opacity={between(t, 1.45, 1.65)}>{name}</text>
            </g>
          );
        })}

        <path className="odx-pic__line" d={path} pathLength="1" strokeDasharray="1" strokeDashoffset={1 - drawn} opacity={drawn > 0 ? 1 : 0} />
        {points.map(([x, y], i) => {
          const p = between(t, 1.42 + i * 0.07, 1.52 + i * 0.07);
          return (
            <g key={i} opacity={p}>
              <circle className="odx-pic__dot" cx={x} cy={y} r={4 * p} />
              <text className="odx-pic__axis" x={x} y="234" textAnchor="middle">{MONTHS[i]}</text>
            </g>
          );
        })}

        {ring > 0 && ring < 1 && (
          <circle className="odx-pic__ring" cx={target.x + 17} cy={BASE - 40} r={6 + ring * 26} opacity={1 - ring} />
        )}
        <path
          className="odx-pic__hand" d="M0 0V19L4.6 14.8 7.8 21.8 11 20.3 7.9 13.6 14 13.4Z"
          opacity={hand * (1 - between(t, 2.86, 3))}
          transform={`translate(${mix(330, target.x + 17, hand)} ${mix(300, BASE - 40, hand)}) scale(${1.3 - 0.2 * Math.sin(Math.PI * clamp((t - 2.18) / 0.1))})`}
        />
      </g>
      </g>

      <g opacity={asked} transform={`translate(0 ${(1 - asked) * 40})`}>
        <rect className="odx-pic__ask" x="1" y="257" width={W - 2} height="38" rx="8" />
        <text className="odx-pic__text" x="16" y="281">
          {QUESTION.slice(0, typed)}
          {typed < QUESTION.length && <tspan className="odx-pic__caret">|</tspan>}
        </text>
      </g>
      {asked > 0 && <Card x={0} y={306} w={W} h={114} title={QUESTION} p={between(t, 3.24, 3.36)} />}
      {asked > 0 && ALL.ordersByMonth.map((v, i) => {
        const h = (v / Math.max(...ALL.ordersByMonth)) * 48 * between(t, 3.3 + i * 0.025, 3.42 + i * 0.025);
        const x = 24 + i * 76;
        return (
          <g key={i}>
            <rect className="odx-pic__bar odx-pic__bar--second" x={x} width="52" y={398 - h} height={h} rx="3" />
            <text className="odx-pic__axis" x={x + 26} y="413" textAnchor="middle" opacity={between(t, 3.3, 3.42)}>{MONTHS[i]}</text>
          </g>
        );
      })}
      </g>
      )}
      {wall > 0 && <Wall w={wall} />}
    </svg>
  );
}
