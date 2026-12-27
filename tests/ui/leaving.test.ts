// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { whenLeft, work } from '../../src/engine/leaving';

const go = (type: 'pagehide' | 'pageshow', persisted: boolean) => window.dispatchEvent(Object.assign(new Event(type), { persisted }));
afterEach(() => { work.unsaved = false; });

test('aClosedPageGivesItsMemoryBackOnce', () => {
  const release = vi.fn(), reload = vi.fn();
  whenLeft(release, reload);
  go('pagehide', false);
  go('pagehide', false);
  expect(release).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
});

test('aPageKeptForBackIsReadAfreshWhenShownAgain', async () => {
  const release = vi.fn(), reload = vi.fn();
  whenLeft(release, reload);
  go('pagehide', true);
  expect(release).toHaveBeenCalledTimes(1);
  go('pageshow', true);
  go('pageshow', true);
  await new Promise((ok) => { setTimeout(ok, 5); });
  expect(reload).toHaveBeenCalledTimes(1);
});

test('unsavedWorkStaysWholeForBack', () => {
  const release = vi.fn(), reload = vi.fn();
  const stop = whenLeft(release, reload);
  work.unsaved = true;
  go('pagehide', true);
  go('pageshow', true);
  expect(release).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  stop();
  go('pagehide', false);
  expect(release).not.toHaveBeenCalled();
});
