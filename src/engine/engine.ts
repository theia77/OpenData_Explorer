export type Row = Record<string, string | number | boolean | null>;

export interface Engine {
  exec(sql: string): Promise<void>;
  query(sql: string): Promise<Row[]>;
  registerFile(name: string, bytes: Uint8Array): Promise<void>;
  /**
   * The path SQL must use to read a file registered as `name` (the name itself when absent). Use
   * `registerEngineFile` (src/engine/sandbox.ts), which registers and returns this path.
   */
  filePath?(name: string): string;
  /** Runs `copySql`, a COPY writing to the path it is given, and returns the written bytes. */
  exportFile?(name: string, copySql: (path: string) => string): Promise<Uint8Array>;
  /** Frees a file registered as `name`. */
  dropFile?(name: string): Promise<void>;
  /** Releases the engine (its worker and database); it is not used afterwards. */
  close(): Promise<void>;
}

export function sqlIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function sqlString(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

// Shared value conversions used by both engine adapters.

/** Integer to number; throws instead of silently losing precision beyond +-MAX_SAFE_INTEGER. */
export function bigintToNumber(v: bigint): number {
  if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < -BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Integer value exceeds safe range');
  }
  return Number(v);
}

/** Microseconds since midnight to 'HH:MM:SS' (plus '.ffffff' trimmed, only if non-zero). */
export function microsToTime(micros: bigint): string {
  const p = (n: bigint, w: number) => n.toString().padStart(w, '0');
  const totalSec = micros / 1_000_000n;
  const frac = micros % 1_000_000n;
  const base = `${p(totalSec / 3600n, 2)}:${p((totalSec / 60n) % 60n, 2)}:${p(totalSec % 60n, 2)}`;
  return frac === 0n ? base : `${base}.${p(frac, 6).replace(/0+$/, '')}`;
}

/** Convert an unscaled integer and its scale to a JS number (exact decimal-string parse). */
export function decimalToNumber(unscaled: bigint, scale: number): number {
  if (scale === 0) return bigintToNumber(unscaled);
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
