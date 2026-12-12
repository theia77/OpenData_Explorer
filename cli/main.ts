import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { TemplateId } from '../src/builder/templates';
import { openFolder } from './folder';
import { createServer } from './mcp';
import { build, describe } from './operations';
import { read } from './read';
import { safeMessage } from './safe';

const USAGE = `Usage:
  opendata describe <file> [--sheet NAME] [--folder DIR]
  opendata build <file> --template sales|hr|inventory --out NAME.odx [--column role=name]... [--sheet NAME] [--overwrite] [--folder DIR]
  opendata read <file.odx> [--folder DIR]
  opendata mcp [--folder DIR]
The program reads and writes only inside --folder (default: the current folder).`;

class UsageError extends Error {}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        folder: { type: 'string' }, sheet: { type: 'string' }, template: { type: 'string' }, out: { type: 'string' },
        column: { type: 'string', multiple: true }, overwrite: { type: 'boolean' },
      },
    });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
}

const columnChoices = (given: string[]) => Object.fromEntries(given.map((g) => {
  const at = g.indexOf('=');
  if (at < 1) throw new UsageError(`Write --column as role=name, not ${g}.`);
  return [g.slice(0, at), g.slice(at + 1)];
}));

export async function run(argv: string[], out: (s: string) => void, err: (s: string) => void): Promise<number> {
  try {
    const { values, positionals } = parse(argv);
    const [command, file] = positionals;
    const folder = openFolder(values.folder ?? process.cwd());
    if (command === 'mcp') {
      await createServer(folder).connect(new StdioServerTransport());
      return 0;
    }
    if (!file) throw new UsageError('Say which command and which file.');
    let result: unknown;
    if (command === 'describe') {
      result = await describe(folder, { file, sheet: values.sheet });
    } else if (command === 'build') {
      if (!values.template || !values.out) throw new UsageError('build needs --template and --out.');
      result = await build(folder, {
        file, sheet: values.sheet, out: values.out, overwrite: values.overwrite,
        template: values.template as TemplateId, columns: columnChoices(values.column ?? []),
      });
    } else if (command === 'read') {
      result = await read(folder, { file });
    } else {
      throw new UsageError(`Unknown command ${command}.`);
    }
    out(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch (e) {
    const message = safeMessage(e);
    err(e instanceof UsageError ? `${message}\n\n${USAGE}\n` : `${message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  // The exit code is set, not forced: the MCP server keeps running on its input.
  process.exitCode = await run(process.argv.slice(2), (s) => process.stdout.write(s), (s) => process.stderr.write(s));
}
