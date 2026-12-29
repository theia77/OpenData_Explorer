import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const html = readFileSync('public/privacy.html', 'utf8');

test('loadsNothingFromOtherSites', () => {
  expect(html).not.toMatch(/<(script|img|iframe|link)\b/);
  expect(html).not.toMatch(/@import|url\(\s*['"]?https?:/);
});

test('isLinkedFromBothPagesAndLeadsBack', () => {
  expect(readFileSync('public/welcome.html', 'utf8')).toContain('href="./privacy.html"');
  expect(readFileSync('src/ui/OpenScreen.tsx', 'utf8')).toContain('href="./privacy.html"');
  for (const [, page] of html.matchAll(/href="\.\/([^"]+)"/g)) expect(existsSync(`public/${page}`)).toBe(true);
  expect(html).toContain('href="./"');
});
