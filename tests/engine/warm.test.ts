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

test('anEngineThatFindsNoMemoryIsTriedAgainAWhileLater', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const wait = vi.fn(async () => {});
  const none = new RangeError('Out of memory');
  const later = vi.fn<() => Promise<Engine>>().mockRejectedValueOnce(none).mockRejectedValueOnce(none).mockResolvedValue(fake());
  await expect(warmEngine(later, wait).take()).resolves.toBeTruthy();
  expect(wait).toHaveBeenCalledTimes(2);
  const never = vi.fn(async () => { throw none; });
  await expect(warmEngine(never, wait).take()).rejects.toThrow('Out of memory');
  expect(never).toHaveBeenCalledTimes(4);
  const offline = vi.fn(async () => { throw new Error('offline'); });
  await expect(warmEngine(offline, wait).take()).rejects.toThrow('offline');
  expect(offline).toHaveBeenCalledTimes(1);
});
