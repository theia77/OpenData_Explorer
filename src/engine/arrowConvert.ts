import {
  bigintToNumber,
  decimalToNumber,
  microsToTime,
  msToIsoDate,
  msToIsoTimestamp,
  type Row,
} from './engine';

/** Structural subset of an apache-arrow DataType (this module imports no arrow code). */
export interface ArrowTypeLike {
  typeId: number;
  scale?: number;
  unit?: number;
  dictionary?: ArrowTypeLike;
  toString?(): string;
}

// apache-arrow Type enum ids.
const NULL = 0;
const INT = 2;
const FLOAT = 3;
const UTF8 = 5;
const BOOL = 6;
const DECIMAL = 7;
const DATE = 8;
const TIME = 9;
const TIMESTAMP = 10;
const LARGE_UTF8 = 20;
const DICTIONARY = -1;

type Value = Row[string];

/** Four little-endian 32-bit words of a signed 128-bit integer to bigint. */
export function int128(words: ArrayLike<number>): bigint {
  let v = 0n;
  for (let i = words.length - 1; i >= 0; i--) v = (v << 32n) | BigInt(words[i] >>> 0);
  return BigInt.asIntN(words.length * 32, v);
}

function unsupported(type: ArrowTypeLike): never {
  throw new Error(`Unsupported column type: ${type.toString?.() ?? type.typeId}`);
}

function isString(type: ArrowTypeLike): boolean {
  return type.typeId === UTF8 || type.typeId === LARGE_UTF8;
}

/** Structural subset of an apache-arrow Table. */
export interface ArrowTableLike {
  schema: { fields: { name: string; type: unknown }[] };
  numRows: number;
  getChildAt(i: number): { get(row: number): unknown } | null;
}

/** All rows of a query result, each value converted by `columnConverter` (which refuses types it can't hold exactly). */
export function arrowRows(table: ArrowTableLike): Row[] {
  const fields = table.schema.fields;
  const converters = fields.map((f) => columnConverter(f.type as ArrowTypeLike));
  const columns = fields.map((_, c) => table.getChildAt(c)!);
  const rows: Row[] = [];
  for (let r = 0; r < table.numRows; r++) {
    const row: Row = {};
    fields.forEach((f, c) => {
      row[f.name] = converters[c](columns[c].get(r));
    });
    rows.push(row);
  }
  return rows;
}

/** Build a converter for one column; throws for types outside the supported whitelist. */
export function columnConverter(type: ArrowTypeLike): (v: unknown) => Value {
  const nullable =
    (fn: (v: never) => Value) =>
    (v: unknown): Value =>
      v === null || v === undefined ? null : fn(v as never);
  switch (type.typeId) {
    case NULL:
      return () => null;
    case INT:
      return nullable((v: number | bigint) => (typeof v === 'bigint' ? bigintToNumber(v) : v));
    case FLOAT:
      return nullable((v: number) => v);
    case BOOL:
      return nullable((v: boolean) => v);
    case UTF8:
    case LARGE_UTF8:
      return nullable((v: string) => v);
    case DICTIONARY:
      if (type.dictionary && isString(type.dictionary)) return nullable((v: string) => v);
      return unsupported(type);
    case DECIMAL: {
      const scale = type.scale ?? 0;
      return nullable((v: bigint | ArrayLike<number>) =>
        decimalToNumber(typeof v === 'bigint' ? v : int128(v), scale),
      );
    }
    case DATE:
      return nullable((v: number | bigint) => msToIsoDate(Number(v)));
    case TIMESTAMP:
      return nullable((v: number | bigint) => msToIsoTimestamp(Number(v)));
    case TIME: {
      // unit: 0 second, 1 millisecond, 2 microsecond, 3 nanosecond
      const toMicros = [
        (v: number | bigint) => BigInt(v) * 1_000_000n,
        (v: number | bigint) => BigInt(v) * 1000n,
        (v: number | bigint) => BigInt(v),
        (v: number | bigint) => BigInt(v) / 1000n,
      ][type.unit ?? 2];
      return nullable((v: number | bigint) => microsToTime(toMicros(v)));
    }
    default:
      return unsupported(type);
  }
}
