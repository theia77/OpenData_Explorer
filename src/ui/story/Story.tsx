import { useEffect, useRef, useState } from 'react';
import { Upload } from '../icons';
import { Button } from '../kit';
import { Picture } from './Picture';

const STEPS = [
  { title: 'Start with a spreadsheet', text: 'Open a CSV or Excel file. It is read on your own device.' },
  { title: 'Watch it become a report', text: 'Suggest charts lays out a first page. Every number comes from your rows.' },
  { title: 'Click a bar, and the rest follows', text: 'Each chart filters the others. Click again to clear it.' },
  { title: 'Or just ask', text: 'Sign in and type what you want to see. Only your question and the names of your columns are sent.' },
];

const moves = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: no-preference)').matches;

/**
 * The start page's short tour: a picture that stays in view and builds a report as the page is scrolled. The page scrolls
 * as usual; only the picture follows it. With reduced motion the finished report is shown and nothing moves.
 */
export function Story({ ask, busy, onOpen }: { ask: boolean; busy: boolean; onOpen: () => void }) {
  const steps = ask ? STEPS : STEPS.slice(0, 3);
  // Just short of the end, so that the last step keeps what it shows.
  const end = steps.length - 0.15;
  const [t, setT] = useState(end);
  const [moving] = useState(moves);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!moving) return undefined;
    let shown = -0.5;
    let frame = 0;
    setT(shown);
    const tick = () => {
      frame = 0;
      // The line the text is read at: lower on a phone, where the picture is above the text.
      const focus = window.innerHeight * (window.innerWidth < 900 ? 0.8 : 0.62);
      const boxes = [...list.current!.children].map((step) => step.getBoundingClientRect());
      const at = Math.max(0, boxes.filter((b) => b.top <= focus).length - 1);
      const goal = Math.min(end, Math.max(-0.5, at + (focus - boxes[at].top) / boxes[at].height));
      const gap = goal - shown;
      // Glides after the scroll instead of jumping with each notch of the wheel.
      shown = Math.abs(gap) < 0.002 ? goal : shown + gap * 0.14;
      setT(shown);
      if (shown !== goal) frame = requestAnimationFrame(tick);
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
  }, [end, moving]);

  const current = Math.max(0, Math.min(steps.length - 1, Math.floor(t)));
  return (
    <section id="odx-story" className={moving ? 'odx-story' : 'odx-story odx-story--still'} aria-label="What it does">
      <div className="odx-story__stage"><Picture t={t} /></div>
      <ol ref={list} className="odx-story__steps">
        {steps.map((s, i) => (
          <li key={s.title} className={!moving || i === current ? 'odx-story__step odx-story__step--on' : 'odx-story__step'}>
            <h2 className="odx-story__title">{s.title}</h2>
            <p className="odx-story__text">{s.text}</p>
            {i === steps.length - 1 && (
              <Button variant="primary" icon={<Upload size={16} aria-hidden="true" />} disabled={busy} onClick={onOpen}>Open your own file</Button>
            )}
          </li>
        ))}
      </ol>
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
