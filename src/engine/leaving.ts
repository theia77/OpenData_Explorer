/** Whether the page holds work that is saved nowhere. The report view keeps this up to date. */
export const work = { unsaved: false };

/**
 * Calls `release` when the page is left, so its memory is free for the next one: iPhones and iPads have room for about one
 * engine, and otherwise the next page (a reload, or coming back from signing in) finds none. The browser may keep the page
 * whole for the Back button; then it only stays whole if it holds unsaved work, and is read afresh when Back shows it again.
 * Returns a function that stops watching.
 */
export function whenLeft(release: () => void, reload = () => window.location.reload()): () => void {
  const leave = (e: PageTransitionEvent) => {
    if (e.persisted && work.unsaved) return;
    stop();
    release();
    if (e.persisted) window.addEventListener('pageshow', () => setTimeout(reload), { once: true }); // once it is shown, not halfway
  };
  const stop = () => window.removeEventListener('pagehide', leave);
  window.addEventListener('pagehide', leave);
  return stop;
}
