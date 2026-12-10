import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const readme = readFileSync('README.md', 'utf8');
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}
const code = sources('src').map((p) => readFileSync(p, 'utf8')).join('\n');

describe('README', () => {
  test('describesTheAppAsItIsAndClaimsNoControlThatIsntBuilt', () => {
    // Every bold name (a button, tab, view or menu item) is text the app's code shows.
    const labels = [...readme.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]).filter((l) => !l.endsWith(':'));
    expect(labels.length).toBeGreaterThan(20);
    const missing = labels.filter((l) => !code.includes(l));
    expect(missing).toEqual([]);
    // The builder, SQL, Merge and Append, measures and the Model view are described.
    for (const s of ['Report view', 'SQL view', 'Merge', 'Append', 'New measure', 'Model view', 'Undo']) expect(readme).toContain(s);
    // Old Task 1 wording is gone.
    expect(readme).not.toContain('Import Excel or CSV');
    expect(readme).not.toMatch(/tables open in the \*\*Data view\*\*/);
    // Every picture it shows exists.
    for (const m of readme.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) expect(existsSync(m[1]), m[1]).toBe(true);
  });
});
