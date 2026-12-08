import { describe, expect, it } from 'vitest';
import {
  Bool,
  DateDay,
  DateMillisecond,
  Decimal,
  Float64,
  Int32,
  Int64,
  Interval,
  IntervalUnit,
  List,
  Field,
  Time,
  TimeUnit,
  Timestamp,
  Uint8,
  Utf8,
  Dictionary,
  makeData,
  makeVector,
  vectorFromArray,
  type DataType,
  type Vector,
} from 'apache-arrow';
import { columnConverter, int128, type ArrowTypeLike } from '../../src/engine/arrowConvert';

function convertAll<T extends DataType>(vec: Vector<T>): unknown[] {
  const conv = columnConverter(vec.type as unknown as ArrowTypeLike);
  return Array.from({ length: vec.length }, (_, i) => conv(vec.get(i)));
}

function decimalWords(v: bigint): Uint32Array {
  const u = BigInt.asUintN(128, v);
  return new Uint32Array([0, 32, 64, 96].map((s) => Number((u >> BigInt(s)) & 0xffffffffn)));
}

describe('arrow value conversion', () => {
  it('int128 reads negative values', () => {
    expect(int128(decimalWords(-5n))).toBe(-5n);
    expect(int128(decimalWords(123456789012345678901n))).toBe(123456789012345678901n);
  });

  it('converts Decimal(10,2) including negative and below-1 values', () => {
    const type = new Decimal(2, 10, 128);
    const data = new Uint32Array(4 * 4);
    [125n, -5n, 7n, -123456n].forEach((v, i) => data.set(decimalWords(v), i * 4));
    const vec = makeVector(makeData({ type, length: 4, data }));
    expect(convertAll(vec)).toEqual([1.25, -0.05, 0.07, -1234.56]);
  });

  it('range-checks Decimal(38,0) (HUGEINT) values', () => {
    const type = new Decimal(0, 38, 128);
    const vec = (v: bigint) => {
      const data = new Uint32Array(4);
      data.set(decimalWords(v));
      return makeVector(makeData({ type, length: 1, data }));
    };
    expect(convertAll(vec(-9007199254740991n))).toEqual([-9007199254740991]);
    expect(() => convertAll(vec(2n ** 53n + 1n))).toThrow('Integer value exceeds safe range');
  });

  it('converts date, timestamp (all units) and time', () => {
    const days = 18263; // 2020-01-02
    expect(convertAll(vectorFromArray([days * 86_400_000], new DateMillisecond()))).toEqual(['2020-01-02']);
    expect(convertAll(makeVector(makeData({ type: new DateDay(), length: 1, data: new Int32Array([days]) })))).toEqual([
      '2020-01-02',
    ]);
    const sec = 1577934245;
    const arrays: [Timestamp['unit'], bigint][] = [
      [TimeUnit.SECOND, BigInt(sec)],
      [TimeUnit.MILLISECOND, BigInt(sec) * 1000n + 123n],
      [TimeUnit.MICROSECOND, BigInt(sec) * 1_000_000n + 123456n],
      [TimeUnit.NANOSECOND, BigInt(sec) * 1_000_000_000n + 123456789n],
    ];
    for (const [unit, v] of arrays) {
      const vec = makeVector(
        makeData({ type: new Timestamp(unit), length: 1, data: new BigInt64Array([v]) }),
      );
      expect(convertAll(vec)).toEqual(['2020-01-02T03:04:05']);
    }
    const t = (unit: TimeUnit, v: bigint | number) =>
      convertAll(
        makeVector(
          makeData(
            unit <= TimeUnit.MILLISECOND
              ? { type: new Time(unit, 32), length: 1, data: new Int32Array([Number(v)]) }
              : { type: new Time(unit, 64), length: 1, data: new BigInt64Array([BigInt(v)]) },
          ),
        ),
      );
    expect(t(TimeUnit.SECOND, 3723)).toEqual(['01:02:03']);
    expect(t(TimeUnit.MILLISECOND, 3723500)).toEqual(['01:02:03.5']);
    expect(t(TimeUnit.MICROSECOND, 3723000001n)).toEqual(['01:02:03.000001']);
    expect(t(TimeUnit.NANOSECOND, 3723000000000n)).toEqual(['01:02:03']);
  });

  it('converts ints, floats, bools, strings, dictionaries and nulls', () => {
    expect(convertAll(vectorFromArray([1, null], new Int32()))).toEqual([1, null]);
    expect(convertAll(vectorFromArray([1.5, NaN, Infinity], new Float64()))).toEqual([1.5, NaN, Infinity]);
    expect(convertAll(vectorFromArray([true, null], new Bool()))).toEqual([true, null]);
    expect(convertAll(vectorFromArray(['a', null], new Utf8()))).toEqual(['a', null]);
    expect(convertAll(vectorFromArray([1], new Uint8()))).toEqual([1]);
    expect(convertAll(vectorFromArray(['x', 'y', 'x'], new Dictionary(new Utf8(), new Int32())))).toEqual([
      'x',
      'y',
      'x',
    ]);
  });

  it('converts safe Int64 and throws beyond 2^53', () => {
    expect(convertAll(vectorFromArray([5n, -7n], new Int64()))).toEqual([5, -7]);
    expect(() => convertAll(vectorFromArray([2n ** 53n + 1n], new Int64()))).toThrow(
      'Integer value exceeds safe range',
    );
  });

  it('throws for unsupported types', () => {
    expect(() => columnConverter(new Interval(IntervalUnit.DAY_TIME) as unknown as ArrowTypeLike)).toThrow(
      'Unsupported column type',
    );
    expect(() =>
      columnConverter(new List(new Field('x', new Int32())) as unknown as ArrowTypeLike),
    ).toThrow('Unsupported column type');
  });
});
