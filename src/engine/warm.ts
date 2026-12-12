import type { Engine } from './engine';

/**
 * Starts an engine before it is needed (it is a large download), and hands it to the first one who asks. Later asks,
 * and a preparation that failed, get a new one.
 */
export function warmEngine(create: () => Promise<Engine>) {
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
