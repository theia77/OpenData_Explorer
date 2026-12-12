/** Splits one line into its cells, keeping quoted text whole. Only used to tell a title line from a row. */
function filledCells(line: string, delimiter: string): number {
  const cells = [''];
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === delimiter && !quoted) cells.push('');
    else cells[cells.length - 1] += ch;
  }
  return cells.filter((c) => c.trim() !== '').length;
}

/**
 * The CSV reader skips lines above what it takes for the column names. A title or blank line may go, and is said so;
 * anything that looks like a row stops the import, or its data would be lost without a word.
 */
export function skippedLinesNote(bytes: Uint8Array, skip: number, delimiter: string): string | undefined {
  if (skip === 0) return undefined;
  const lines = new TextDecoder().decode(bytes).split('\n', skip).map((l) => l.replace(/\r$/, ''));
  if (lines.some((l) => filledCells(l, delimiter) > 1)) {
    const which = skip === 1 ? 'line 1' : `lines 1 to ${skip}`;
    throw new Error(`The rows of this file don't all have the same number of columns, so ${which} would be left out. `
      + 'Nothing was imported. Put the column names in the first line and give every row the same number of columns.');
  }
  const titles = lines.map((l) => l.replace(/^[\s,;"]+|[\s,;"]+$/g, '')).filter(Boolean);
  const many = skip === 1 ? '1 line above the column names was' : `${skip} lines above the column names were`;
  return `${many} left out${titles.length ? `: ${titles.map((t) => `"${t}"`).join(', ')}` : ''}.`;
}
