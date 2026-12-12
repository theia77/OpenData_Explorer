import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { openFolder } from '../../cli/folder';

let base: string;
let root: string;
let elsewhere: string;
beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'odx-folder-'));
  root = join(base, 'in');
  elsewhere = join(base, 'out');
  await mkdir(root);
  await mkdir(elsewhere);
  await writeFile(join(elsewhere, 'x.csv'), 'n\n1\n');
  await writeFile(join(root, 'x.csv'), 'n\n1\n');
  await writeFile(join(root, 'there.odx'), '');
  await symlink(elsewhere, join(root, 'link'), 'junction');
});
afterAll(() => rm(base, { recursive: true, force: true }));

test('pathsStayInside', async () => {
  const f = openFolder(root);
  await expect(f.input('x.csv')).resolves.toMatch(/x\.csv$/);
  await expect(f.input('../out/x.csv')).rejects.toThrow('outside the folder');
  await expect(f.input(join(elsewhere, 'x.csv'))).rejects.toThrow('outside the folder');
  await expect(f.input('link/x.csv')).rejects.toThrow('outside the folder');
  await expect(f.output('../out/y.odx', true)).rejects.toThrow('outside the folder');
  await expect(f.output('link/y.odx', true)).rejects.toThrow('outside the folder');
});

test('networkPathsAndHiddenStreamsAreRefused', async () => {
  const f = openFolder(root);
  const started = Date.now();
  await expect(f.input('\\\\192.0.2.1\\share\\a.csv')).rejects.toThrow('outside the folder');
  await expect(f.output('//192.0.2.1/share/a.odx', true)).rejects.toThrow('outside the folder');
  expect(Date.now() - started).toBeLessThan(2000);
  await expect(f.output('x.csv:s.odx', true)).rejects.toThrow('not a file name');
  await expect(f.input('x.csv:s')).rejects.toThrow('not a file name');
});

test('outputRules', async () => {
  const f = openFolder(root);
  await expect(f.output('report.txt', false)).rejects.toThrow('.odx');
  await expect(f.output('there.odx', false)).rejects.toThrow('already exists');
  await expect(f.output('there.odx', true)).resolves.toMatch(/there\.odx$/);
  await expect(f.input('missing.csv')).rejects.toThrow('No file');
});
