import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const html = readFileSync('public/welcome.html', 'utf8');

test('everyPictureExistsAndSaysWhatItShows', () => {
  const images = [...html.matchAll(/<img\s[^>]*>/g)].map((m) => m[0]);
  expect(images.length).toBeGreaterThan(0);
  for (const img of images) {
    expect(img).toMatch(/ alt="[^"]{10,}"/);
    expect(img).toMatch(/ width="\d+" height="\d+"/);
    expect(existsSync(`public/${/ src="\.\/([^"]+)"/.exec(img)![1]}`)).toBe(true);
  }
});

test('loadsNothingFromOtherSitesAndRestsWhenMotionIsOff', () => {
  expect(html).not.toMatch(/(src|href)="https?:\/\/(?!github\.com\/theia77\/)/);
  expect(html).not.toMatch(/@import|url\(\s*['"]?https?:/);
  expect(html).toContain('prefers-reduced-motion');
  expect(html).toContain('href="./"');
});
