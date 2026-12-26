import type { DataType } from '../model/types';
import { decimalText } from './queryTypes';

/** SQL text of a value as the grid shows it (12.5 not 12.5000, True/False, a midnight date-time as its date). */
export function textOf(x: string, type: DataType): string {
  switch (type) {
    case 'string': return x;
    case 'int64': return `CAST(${x} AS VARCHAR)`;
    case 'double': return `regexp_replace(CAST(${x} AS VARCHAR), '\\.0$', '')`;
    case 'decimal': return decimalText(x);
    case 'boolean': return `CASE WHEN ${x} THEN 'True' WHEN NOT ${x} THEN 'False' END`;
    case 'dateTime': return `regexp_replace(CAST(${x} AS VARCHAR), ' 00:00:00$', '')`;
  }
}
