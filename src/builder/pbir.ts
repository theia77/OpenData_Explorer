import type { Literal } from '../report/types';

/**
 * PBIR literal encoders: the shapes `objectProp` (src/report/load.ts) reads back. A value is
 * `{ expr: { Literal: { Value } } }`, where Value is `'text'` (quotes doubled), `12D`, `true` or `null`; a colour is
 * `{ solid: { color: <value> } }`.
 */
export function literalValue(v: Literal): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`not a finite number: ${v}`);
    return `${v}D`;
  }
  return `'${v.replace(/'/g, "''")}'`;
}

export const lit = (v: Literal) => ({ expr: { Literal: { Value: literalValue(v) } } });
export const solid = (color: string) => ({ solid: { color: lit(color) } });

type Props = Record<string, unknown>;
type Objects = Record<string, unknown>;

/** The properties of `objs[obj][0]`, or an empty object. */
export function propsOf(objs: Objects, obj: string): Props {
  const entry = (objs[obj] as { properties?: Props }[] | undefined)?.[0];
  return entry?.properties ?? {};
}

/** A copy of `objs` with `objs[obj][0].properties[prop]` set to `value` (or removed when undefined). */
export function withProp(objs: Objects, obj: string, prop: string, value: unknown): Objects {
  const list = (objs[obj] as Record<string, unknown>[] | undefined) ?? [];
  const first = list[0] ?? {};
  const props: Props = { ...((first.properties as Props | undefined) ?? {}) };
  if (value === undefined) delete props[prop];
  else props[prop] = value;
  return { ...objs, [obj]: [{ ...first, properties: props }, ...list.slice(1)] };
}
