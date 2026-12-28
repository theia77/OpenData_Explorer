import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { placeCard, type Box } from './place';
import { locate, STEPS, type Stage, type Step } from './steps';
import { FIRST_A_FILE, OPEN_A_FILE, TRIES, TRY_EVENT } from './tries';

const key = (stage: Stage) => `odx-guide:${stage}`;
const seen = (stage: Stage) => {
  try { return localStorage.getItem(key(stage)) !== null; } catch { return true; } // no storage: don't ask every time
};
const onScreen = (stage: Stage) => STEPS[stage].filter((s) => locate(s.target));

/** Whether something is there and not behind something else, such as a pane that is open over it on a phone. */
const uncovered = (e: Element | undefined) => {
  if (!e) return false;
  const r = e.getBoundingClientRect();
  const top = document.elementFromPoint?.(r.x + r.width / 2, r.y + r.height / 2);
  return !top || e.contains(top);
};

/** A step-by-step pointer to the parts of the screen: shown the first time, and again on the `odx-guide` event. */
export function Guide({ stage }: { stage: Stage }) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [at, setAt] = useState({ left: 0, top: 0 });
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const before = useRef<Element | null>(null);
  /** The chapter of the video to show as soon as a file is open. */
  const waiting = useRef<string>();
  /** Whether the steps shown are the guide of this stage, which is then not shown by itself again. */
  const own = useRef(true);
  const titleId = useId();
  const textId = useId();

  const start = useCallback(() => {
    before.current = document.activeElement;
    own.current = true;
    setIndex(0);
    setSteps(onScreen(stage));
  }, [stage]);

  const show = useCallback((chapter: string) => {
    const needsFile = stage === 'start' && chapter !== OPEN_A_FILE;
    waiting.current = needsFile ? chapter : undefined;
    const step = needsFile ? FIRST_A_FILE : (TRIES[chapter]?.find((s) => uncovered(locate(s.target))) ?? TRIES[chapter]?.filter((s) => locate(s.target)).at(-1));
    if (!step) return;
    before.current = document.activeElement;
    own.current = false;
    setIndex(0);
    setSteps([step]);
  }, [stage]);

  useEffect(() => {
    setSteps([]);
    if (waiting.current && stage !== 'start') show(waiting.current);
    else if (!seen(stage)) start();
    const onTry = (e: Event) => show((e as CustomEvent<string>).detail);
    window.addEventListener('odx-guide', start);
    window.addEventListener(TRY_EVENT, onTry);
    return () => { window.removeEventListener('odx-guide', start); window.removeEventListener(TRY_EVENT, onTry); };
  }, [stage, start, show]);

  const step = steps[index];
  useLayoutEffect(() => {
    if (!step) return undefined;
    const measure = () => {
      const r = locate(step.target)?.getBoundingClientRect();
      const found = r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
      setBox(found);
      setAt(placeCard(found, { width: card.current?.offsetWidth ?? 0, height: card.current?.offsetHeight ?? 0 },
        { width: window.innerWidth, height: window.innerHeight }));
    };
    measure();
    next.current?.focus();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [step]);

  const close = useCallback(() => {
    if (own.current) try { localStorage.setItem(key(stage), '1'); } catch { /* shown again next time */ }
    setSteps([]);
    if (before.current instanceof HTMLElement) before.current.focus({ preventScroll: true });
  }, [stage]);

  // Scrolling the page away from what is pointed at says "not now": the guide must not dim what is being looked at.
  useEffect(() => {
    if (steps.length === 0) return undefined;
    const from = window.scrollY;
    const onScroll = () => { if (Math.abs(window.scrollY - from) > 60) close(); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [steps, close]);

  if (!step) return null;
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation(); // the report's own shortcuts (Delete, arrows) must not act behind the guide
    if (e.key === 'Escape') close();
    if (e.key !== 'Tab') return;
    const buttons = [...card.current!.querySelectorAll('button')];
    const edge = e.shiftKey ? buttons[0] : buttons[buttons.length - 1];
    if (document.activeElement === edge) {
      e.preventDefault();
      (e.shiftKey ? buttons[buttons.length - 1] : buttons[0]).focus();
    }
  };
  const last = index === steps.length - 1;
  return (
    <div className="odx-guide" onKeyDown={onKeyDown}>
      {box && <div className="odx-guide__ring" style={box} aria-hidden="true" />}
      <div ref={card} className="odx-guide__card" style={at} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={textId}>
        <h2 id={titleId} className="odx-guide__title">{step.title}</h2>
        <p id={textId} className="odx-guide__text">{step.text}</p>
        <div className="odx-guide__foot">
          {steps.length > 1 && <span className="odx-guide__count">{index + 1} of {steps.length}</span>}
          {!last && <button type="button" className="odx-guide__button" onClick={close}>Skip</button>}
          {index > 0 && <button type="button" className="odx-guide__button" onClick={() => setIndex(index - 1)}>Back</button>}
          <button ref={next} type="button" className="odx-guide__button odx-guide__button--main" onClick={last ? close : () => setIndex(index + 1)}>
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
