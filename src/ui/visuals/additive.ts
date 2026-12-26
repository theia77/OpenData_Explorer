import type { FieldRef } from '../../report/types';

/** Whether the parts of a value add up to its whole: an average's don't. A measure is taken at its author's word. */
export const addsUp = (f: FieldRef): boolean => f.kind === 'measure' || (f.kind === 'aggregation' && (f.fn === 'sum' || f.fn === 'count'));
export const percent = (x: number) => `${(x * 100).toFixed(1)}%`;
