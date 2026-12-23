/** The chart library sizes label space from this font, so it has to be the one the labels are drawn in. */
const FONT = '"Segoe UI", system-ui, sans-serif';

type Axis = { type?: string; axisLabel?: object };
/** Fewer numbers along the bottom, where they sit side by side. */
const spaced = (key: string) => (axis: Axis) => (axis.type === 'value'
  ? { ...axis, ...(key === 'xAxis' ? { splitNumber: 4 } : {}), axisLabel: { ...axis.axisLabel, hideOverlap: true } }
  : axis);

let stillCount = 0;
/** Runs `work` with chart motion off, so a picture taken meanwhile never catches a chart half drawn. */
export async function withoutChartMotion<T>(work: () => Promise<T>): Promise<T> {
  stillCount++;
  try { return await work(); } finally { stillCount--; }
}
/** Charts move unless the system asks for less motion or an export is taking pictures. */
function chartMotion(): Record<string, unknown> {
  const reduced = typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (stillCount > 0 || reduced) return { animation: false };
  return { animation: true, animationDuration: 450, animationEasing: 'cubicOut', animationDurationUpdate: 300, animationEasingUpdate: 'cubicOut' };
}

/** What every chart shares, whatever drew its option. */
export function withChartDefaults(option: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...option, ...chartMotion(), textStyle: { fontFamily: FONT, ...(option.textStyle as object) } };
  for (const key of ['xAxis', 'yAxis']) {
    const axis = option[key] as Axis | Axis[] | undefined;
    if (axis) out[key] = Array.isArray(axis) ? axis.map(spaced(key)) : spaced(key)(axis);
  }
  return out;
}
