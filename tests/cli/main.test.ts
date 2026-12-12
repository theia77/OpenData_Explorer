import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { run } from '../../cli/main';

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'odx-main-'));
  await writeFile(join(root, 'sales.csv'), 'item,amount\nPen,10\nPen,20\nPen,30\nCup,5\nCup,5\nCup,5\n');
});
afterAll(() => rm(root, { recursive: true, force: true }));

async function call(...argv: string[]) {
  let out = '';
  let err = '';
  const code = await run([...argv, '--folder', root], (s) => { out += s; }, (s) => { err += s; });
  return { code, out, err };
}

test('terminalDescribeBuildRead', async () => {
  const d = await call('describe', 'sales.csv');
  expect([d.code, JSON.parse(d.out).rows]).toEqual([0, 6]);
  const b = await call('build', 'sales.csv', '--template', 'sales', '--column', 'product=item', '--column', 'revenue=amount', '--out', 's.odx');
  expect([b.code, JSON.parse(b.out).page]).toEqual([0, 'Sales overview']);
  const r = await call('read', 's.odx');
  expect(r.code).toBe(0);
  expect(r.out).toContain('"Cup"');
});

test('refusalExitsOneWithoutAStackTrace', async () => {
  const r = await call('read', '../x.odx');
  expect(r.code).toBe(1);
  expect(r.err).toContain('outside the folder');
  expect(r.err).not.toContain('    at ');
});

test('badCommandsShowTheUsage', async () => {
  for (const argv of [['nonsense'], ['describe'], ['build', 'sales.csv'], ['describe', 'sales.csv', '--nope']]) {
    const r = await call(...argv);
    expect([r.code, r.err.includes('opendata describe')]).toEqual([1, true]);
  }
  expect((await call('build', 'sales.csv', '--template', 'sales', '--column', 'product', '--out', 't.odx')).err).toContain('role=name');
});
