import { isOutOfMemory } from '../app/loadProject';
import type { Engine } from './engine';

/**
 * Starts an engine before it is needed (it is a large download), and hands it to the first one who asks. Later asks,
 * and a preparation that failed, get a new one.
 */
export function warmEngine(start: () => Promise<Engine>, wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); })) {
  /** iPhones and iPads give the memory of a report just closed back a little later: until then a new engine finds none. */
  const create = async (): Promise<Engine> => {
    for (const pause of [500, 1500, 3000]) {
      try {
        return await start();
      } catch (e) {
        if (!isOutOfMemory(e)) throw e;
        console.warn(`The data engine found no memory, trying again: ${e instanceof Error ? e.message : String(e)}`);
        await wait(pause);
      }
    }
    return start();
  };
  let ready: Promise<Engine | undefined> | undefined;
  return {
    prepare() {
      ready ??= Promise.resolve().then(create).catch(() => undefined);
    },
    async take(): Promise<Engine> {
      const waiting = ready;
      ready = undefined;
      return (await waiting) ?? create();
    },
  };
}
