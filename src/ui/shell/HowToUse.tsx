import { useState } from 'react';
import { CirclePlay } from 'lucide-react';
import { Button, Dialog } from '../kit';

/** The header's demo: a short narrated video of the app, fetched only when asked for. */
export function HowToUse() {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button type="button" className="odx-btn odx-btn--subtle" onClick={() => { setFailed(false); setOpen(true); }} aria-label="How to use" title="Watch a short demo">
        <CirclePlay size={16} aria-hidden="true" />
        <span className="odx-hide-narrow">How to use</span>
      </button>
      <Dialog open={open} title="How to use" onClose={() => setOpen(false)} actions={<Button onClick={() => setOpen(false)}>Close</Button>}>
        {failed ? (
          <div role="alert">
            <p className="odx-dialog__text">The video couldn't be loaded. Check your connection, then try again.</p>
            <Button onClick={() => setFailed(false)}>Try again</Button>
          </div>
        ) : (
        <video className="odx-demo" src="./demo/demo.mp4" poster="./demo/poster.jpg" controls autoPlay playsInline onError={() => setFailed(true)}>
          <track kind="captions" src="./demo/demo.vtt" srcLang="en" label="Steps" default />
        </video>
        )}
      </Dialog>
    </>
  );
}
