import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'fixtures' ? [] : files(p);
    return /\.(tsx?|css|html)$/.test(e.name) ? [p] : [];
  });
}

describe('source encoding', () => {
  test('every file under src/ and tests/ is valid UTF-8', () => {
    const bad = [...files('src'), ...files('tests')].filter((p) => {
      try { new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(p)); return false; } catch { return true; }
    });
    expect(bad).toEqual([]);
  });
});
