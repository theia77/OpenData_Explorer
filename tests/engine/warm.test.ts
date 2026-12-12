import { expect, test, vi } from 'vitest';
import { warmEngine } from '../../src/engine/warm';
import type { Engine } from '../../src/engine/engine';

const fake = () => ({ close: async () => {} }) as unknown as Engine;

test('thePreparedEngineIsHandedOutOnce', async () => {
  const create = vi.fn(async () => fake());
  const w = warmEngine(create);
  w.prepare();
  w.prepare();
  const first = await w.take();
  expect(create).toHaveBeenCalledTimes(1);
  expect(await w.take()).not.toBe(first);
  expect(create).toHaveBeenCalledTimes(2);
});

test('aFailedPreparationDoesNotStickToTheNextTry', async () => {
  const create = vi.fn<() => Promise<Engine>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(fake());
  const w = warmEngine(create);
  w.prepare();
  await expect(w.take()).resolves.toBeTruthy();
  expect(create).toHaveBeenCalledTimes(2);
});
