import type { FieldRef } from './types';

/** A value field as the report names it, such as `sum(sales.amount)`. */
export const measureKey = (f: FieldRef) => `${f.kind === 'aggregation' ? f.fn : f.kind}(${f.table}.${f.name})`;
