import { useSyncExternalStore } from 'react';
import type { Page, Visual } from '../../report/types';
import type { TimedTracker } from '../exportState';
import { Button } from '../kit';

const text = (ms: number) => (ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);

/** How long each visual on the page took to get its numbers the last time it asked, slowest first. */
export function PerformancePane({ page, tracker, describe, selected, onSelect, onRefresh }: {
  page: Page; tracker: TimedTracker; describe: (v: Visual) => string; selected?: string; onSelect: (name: string) => void; onRefresh: () => void;
}) {
  const times = useSyncExternalStore(tracker.subscribeTimes, tracker.times);
  const rows = page.visuals.flatMap((v) => (times.has(v.name) ? [{ v, ms: times.get(v.name)! }] : [])).sort((a, b) => b.ms - a.ms);
  const most = rows[0]?.ms ?? 1;
  return (
    <div className="odx-perf">
      <Button size="sm" onClick={onRefresh}>Refresh visuals</Button>
      {rows.length === 0
        ? <p className="odx-pane-hint">No visual on this page has asked for numbers yet.</p>
        : (
          <ol className="odx-perf__list" aria-label="Time taken, slowest first">
            {rows.map(({ v, ms }) => (
              <li key={v.name}>
                <button type="button" className="odx-perf__row" aria-current={v.name === selected ? 'true' : undefined} onClick={() => onSelect(v.name)}>
                  <span className="odx-perf__name">{describe(v)}</span>
                  <span className="odx-perf__ms">{text(ms)}</span>
                  <span className="odx-perf__bar" aria-hidden="true"><i style={{ width: `${Math.max(2, (ms / most) * 100)}%` }} /></span>
                </button>
              </li>
            ))}
          </ol>
        )}
    </div>
  );
}
