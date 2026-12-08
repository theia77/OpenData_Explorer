export type Row = Record<string, string | number | boolean | null>;

export interface Engine {
  exec(sql: string): Promise<void>;
  query(sql: string): Promise<Row[]>;
  registerFile(name: string, bytes: Uint8Array): Promise<void>;
}

export function sqlIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function sqlString(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

// Shared value conversions used by both engine adapters.

export function bigintToNumber(v: bigint): number {
  return Number(v);
}

/** Convert an unscaled integer and its scale to a JS number (exact decimal-string parse). */
export function decimalToNumber(unscaled: bigint, scale: number): number {
  if (scale === 0) return Number(unscaled);
  const neg = unscaled < 0n;
  const digits = (neg ? -unscaled : unscaled).toString().padStart(scale + 1, '0');
  const int = digits.slice(0, digits.length - scale);
  const frac = digits.slice(digits.length - scale);
  return Number(`${neg ? '-' : ''}${int}.${frac}`);
}

/** Epoch milliseconds to 'YYYY-MM-DD'. */
export function msToIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Epoch milliseconds to 'YYYY-MM-DDTHH:MM:SS' (UTC, no zone suffix). */
export function msToIsoTimestamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19);
}
