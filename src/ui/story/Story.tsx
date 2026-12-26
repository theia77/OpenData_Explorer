import { useEffect, useRef, useState } from 'react';
import { VISUAL_TYPES } from '../../builder/roles';
import { Upload } from '../icons';
import { Button } from '../kit';
import { between, clamp } from './ease';
import { Picture } from './Picture';

const STEPS = [
  { title: 'Start with a spreadsheet', text: 'Open a CSV or Excel file. It is read on your own device.' },
  { title: 'Watch it become a report', text: 'Suggest charts lays out a first page. Every number comes from your rows.' },
  { title: 'Click a bar, and the rest follows', text: 'Each chart filters the others. Click again to clear it.' },
  { title: 'Or just ask', text: 'Sign in and type what you want to see. Only your question and the names of your columns are sent.' },
];
const LAST = { title: `${VISUAL_TYPES.length} kinds of visual`, text: 'From bars and lines to waterfalls, treemaps and decomposition trees. Pick one, then choose its fields.' };

const moves = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
/** The moment the picture has reached when it has just filled the window. */
const ARRIVED = 0.2;

/**
 * The start page's short tour: a scene that fills the window and stays there while the page is scrolled past it. The page
 * scrolls as usual; only the picture and its words follow. With reduced motion the finished report is shown, with all the
 * words, and nothing moves.
 */
export function Story({ ask, busy, onOpen }: { ask: boolean; busy: boolean; onOpen: () => void }) {
  const steps = [...(ask ? STEPS : STEPS.slice(0, 3)), LAST];
  const count = steps.length;
  // Just short of the end, so that the last step keeps what it shows.
  const end = count - 0.05;
  const [moving] = useState(moves);
  const [t, setT] = useState(moving ? -0.5 : end);
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!moving) return undefined;
    let shown = -0.5;
    let frame = 0;
    let last: number | undefined;
    const tick = (now: number) => {
      frame = 0;
      const box = section.current!.getBoundingClientRect();
      const high = window.innerHeight;
      const goal = box.top > 0
        ? -0.5 + clamp(1 - box.top / high) * (ARRIVED + 0.5)
        : Math.min(end, ARRIVED + clamp(-box.top / Math.max(1, box.height - high)) * (count - ARRIVED + 0.1));
      const gap = goal - shown;
      // Glides after the scroll instead of jumping with each notch of the wheel, equally fast on 60 and 144 Hz screens.
      const passed = last === undefined ? 16 : Math.min(64, now - last);
      last = now;
      shown = Math.abs(gap) < 0.002 ? goal : shown + gap * (1 - Math.exp(-passed / 110));
      setT(shown);
      if (shown !== goal) frame = requestAnimationFrame(tick);
      else last = undefined;
    };
    const wake = () => { if (!frame) frame = requestAnimationFrame(tick); };
    wake();
    window.addEventListener('scroll', wake, { passive: true });
    window.addEventListener('resize', wake);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', wake);
      window.removeEventListener('resize', wake);
    };
  }, [count, end, moving]);

  const current = Math.max(0, Math.min(count - 1, Math.floor(t)));
  const place = (i: number) => (!moving || i === current ? 'odx-story__step odx-story__step--on' : i < current ? 'odx-story__step odx-story__step--past' : 'odx-story__step');
  // The picture stands up as it arrives. Flat again, it has no transform at all, so its text is sharp.
  const up = between(t, -0.45, ARRIVED);
  const tilt = moving && up < 1 ? { transform: `perspective(1400px) rotateX(${((1 - up) * 18).toFixed(2)}deg) scale(${(0.88 + up * 0.12).toFixed(4)})` } : undefined;
  return (
    <section
      ref={section} id="odx-story" className={moving ? 'odx-story' : 'odx-story odx-story--still'} aria-label="What it does"
      style={moving ? { height: `calc(100vh + ${count * 78}vh)` } : undefined}
    >
      <div className="odx-story__view">
        <div className="odx-story__words">
          {moving && (
            <div className="odx-story__progress" aria-hidden="true">
              {steps.map((s, i) => <i key={s.title}><b style={{ transform: `scaleY(${clamp(t - i).toFixed(3)})` }} /></i>)}
            </div>
          )}
          <ol className="odx-story__steps">
            {steps.map((s, i) => (
              <li key={s.title} className={place(i)}>
                <h2 className="odx-story__title">{s.title}</h2>
                <p className="odx-story__text">{s.text}</p>
              </li>
            ))}
          </ol>
          <Button variant="primary" icon={<Upload size={16} aria-hidden="true" />} disabled={busy} onClick={onOpen}>Open your own file</Button>
        </div>
        <div className="odx-story__stage" style={tilt}>
          <Picture t={Math.min(t, count - 1.03)} wall={moving ? clamp(t - (count - 1)) : 0} />
        </div>
      </div>
    </section>
  );
}

/** In the page's first view: says there is more below, and goes there. */
export function StoryCue() {
  return (
    <button
      type="button" className="odx-cue"
      onClick={() => document.getElementById('odx-story')?.scrollIntoView({ behavior: moves() ? 'smooth' : 'auto' })}
    >
      <span className="odx-cue__bars" aria-hidden="true"><i /><i /><i /></span>
      See how it works
    </button>
  );
}
