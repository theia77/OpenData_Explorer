/** Words file headers abbreviate. */
const EXPANDED: Record<string, string> = {
  usd: '(USD)', pct: '%', ppsf: 'price per sq ft', dom: 'days on market', yoy: 'year on year',
};

/**
 * A snake_case column header as words ("median_sale_price_usd" reads "Median sale price (USD)"). A name without
 * underscores is the author's own wording and stays as it is.
 */
export function friendlyName(name: string): string {
  if (!name.includes('_')) return name;
  const text = name.split('_').filter(Boolean).map((w) => EXPANDED[w.toLowerCase()] ?? w).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
