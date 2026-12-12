import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { BUILT_THEME } from '../../src/builder/report';

/** A saturated colour between sky blue and magenta. Near-greys do not count. */
function isBlueOrPurple(hex: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (d < 0.15) return false;
  const h = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  return h >= 195 && h <= 330;
}

const tokens = readFileSync('src/ui/styles/tokens.css', 'utf8');

describe('the app and chart colours', () => {
  test('noBlueOrPurpleInTheTokens', () => {
    expect((tokens.match(/#[0-9a-fA-F]{6}\b/g) ?? []).filter(isBlueOrPurple)).toEqual([]);
  });
  test('noBlueOrPurpleInNewReportCharts', () => {
    expect(BUILT_THEME.dataColors.filter(isBlueOrPurple)).toEqual([]);
  });
});
