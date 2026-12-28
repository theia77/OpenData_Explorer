import { useEffect, useRef, useState } from 'react';
import { CirclePlay } from '../icons';
import { Button, Dialog } from '../kit';
import { TRY_EVENT } from '../guide/tries';
import chapters from './demoChapters.json';

/** 75 seconds as 1:15. */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** A chapter's own picture, out of the one that holds them all. */
const shot = (i: number) => ({
  backgroundImage: 'url(./demo/chapters.jpg)', backgroundSize: `100% ${chapters.length * 100}%`, backgroundPosition: `0 ${(i / (chapters.length - 1)) * 100}%`,
});

/** ElevenLabs asks for its name in the title of what its free plan spoke. */
const TITLE = 'How to use (voice: elevenlabs.io)';

/** The header's demo: a short narrated video of the app, fetched only when asked for, with a list of what is in it. */
export function HowToUse() {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [time, setTime] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const current = chapters.filter((c) => c.at <= time).length - 1;
  const start = () => { setFailed(false); setTime(0); };
  // Help, Watch the video (the ribbon) opens it too.
  useEffect(() => {
    const show = () => { start(); setOpen(true); };
    window.addEventListener('odx-video', show);
    return () => window.removeEventListener('odx-video', show);
  }, []);
  const goTo = (at: number) => {
    video.current!.currentTime = at;
    setTime(at);
    void video.current!.play()?.catch(() => {}); // refused by the browser: the controls are there
  };
  /** Leaves the video for the same thing in the person's own report. */
  const tryIt = () => {
    const chapter = chapters[Math.max(0, current)].title;
    setOpen(false);
    setTimeout(() => window.dispatchEvent(new CustomEvent(TRY_EVENT, { detail: chapter })), 0); // once the dialog is gone
  };
  return (
    <>
      <button type="button" className="odx-btn odx-btn--subtle" onClick={() => { start(); setOpen(true); }} aria-label="How to use" title="Watch a short demo">
        <CirclePlay size={16} aria-hidden="true" />
        <span className="odx-hide-narrow">How to use</span>
      </button>
      <Dialog open={open} title={TITLE} onClose={() => setOpen(false)} actions={<Button onClick={() => setOpen(false)}>Close</Button>}>
        {failed ? (
          <div role="alert">
            <p className="odx-dialog__text">The video couldn't be loaded. Check your connection, then try again.</p>
            <Button onClick={start}>Try again</Button>
          </div>
        ) : (
          <div className="odx-demo">
            <div className="odx-demo__stage">
              <video
                ref={video} className="odx-demo__video" src="./demo/demo.mp4" poster="./demo/poster.jpg" controls autoPlay playsInline
                onError={() => setFailed(true)} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
              >
                <track kind="captions" src="./demo/demo.vtt" srcLang="en" label="Steps" default />
              </video>
              <div className="odx-demo__try">
                <span>{chapters[Math.max(0, current)].title}</span>
                <Button variant="primary" onClick={tryIt}>Try it yourself</Button>
              </div>
            </div>
            <ol className="odx-demo__chapters" aria-label="In this video">
              {chapters.map((c, i) => (
                <li key={c.title}>
                  <button type="button" className="odx-tables__item" aria-current={i === current ? 'true' : undefined} onClick={() => goTo(c.at)}>
                    <span className="odx-demo__shot" style={shot(i)} aria-hidden="true" />
                    <span className="odx-tables__name">{c.title}</span>
                    <span className="odx-demo__time">{clock(c.at)}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}
      </Dialog>
    </>
  );
}
