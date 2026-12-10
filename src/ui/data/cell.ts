import type { Row } from '../../engine/engine';

const MIDNIGHT = /^(\d{4}-\d{2}-\d{2})T00:00:00$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

/** Text for a grid cell: null → '', boolean → 'True'/'False', number → String(v), midnight date-times → the date, other date-times 'T' → ' '. */
export function cellText(v: Row[string]): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return String(v);
  const midnight = MIDNIGHT.exec(v);
  if (midnight) return midnight[1];
  if (DATE_TIME.test(v)) return v.replace('T', ' ');
  return v;
}
