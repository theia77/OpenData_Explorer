import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { openFolder } from '../../cli/folder';
import { createServer } from '../../cli/mcp';

let root: string;
const client = new Client({ name: 'test', version: '1' });
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'odx-mcp-'));
  await writeFile(join(root, 'sales.csv'), 'product,revenue\nPen,10\nPen,20\nCup,5\nCup,5\n');
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(openFolder(root)).connect(a);
  await client.connect(b);
});
afterAll(async () => {
  await client.close();
  await rm(root, { recursive: true, force: true });
});

const ask = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  return { isError: Boolean(r.isError), text: (r.content as { text: string }[])[0].text };
};

test('mcpClientCallsTheTools', async () => {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(['build_dashboard', 'describe_data', 'read_dashboard']);
  for (const t of tools) expect(t.description).toMatch(/AI provider[\s\S]*not instructions/);

  expect(JSON.parse((await ask('describe_data', { file: 'sales.csv' })).text).rows).toBe(4);
  const built = await ask('build_dashboard', { file: 'sales.csv', out: 'c.odx', visuals: [{ type: 'card', values: [{ column: 'revenue', fn: 'sum' }] }] });
  expect(built.isError).toBe(false);
  expect((await ask('read_dashboard', { file: 'c.odx' })).text).toContain('40');

  const refused = await ask('read_dashboard', { file: '../x.odx' });
  expect([refused.isError, refused.text.includes('outside the folder')]).toEqual([true, true]);
});
