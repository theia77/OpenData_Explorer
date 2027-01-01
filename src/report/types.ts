export type Literal = string | number | boolean | null;

export type AggFn = 'sum' | 'avg' | 'median' | 'count' | 'min' | 'max' | 'distinctcount';

/** `table` is the entity name as written in the report (model casing is resolved later, case-insensitively). */
export type FieldRef =
  | { kind: 'column' | 'measure'; table: string; name: string }
  | { kind: 'aggregation'; table: string; name: string; fn: AggFn };

/** `unsupported` is set when the field could not be mapped (e.g. an unknown aggregation code); `field` is then a placeholder. */
export interface Projection {
  field: FieldRef;
  queryRef: string;
  displayName?: string;
  unsupported?: string;
  /** On an axis with several fields: the report shows this one. */
  active?: boolean;
}

export type Condition =
  | { op: 'in'; values: Literal[] }
  | { op: 'not'; of: Condition }
  | { op: 'cmp'; cmp: '=' | '>' | '>=' | '<' | '<='; value: Literal }
  | { op: 'and' | 'or'; left: Condition; right: Condition }
  | { op: 'topn'; n: number; by: FieldRef; dir: 'top' | 'bottom' }
  /** Text with this in it, whatever its capitals: a text slicer. */
  | { op: 'contains'; value: string }
  /** Days counted from today, as a relative date slicer picks them; `n` is 1 for "this". */
  | { op: 'relative'; dir: 'last' | 'this' | 'next'; n: number; unit: 'day' | 'week' | 'month' | 'year' };

export interface FilterDef {
  name: string;
  field: FieldRef;
  condition: Condition | null;
  unsupported?: string;
}

export interface Visual {
  name: string;
  type: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  roles: Record<string, Projection[]>;
  sort: { field: FieldRef; dir: 'asc' | 'desc' }[];
  filters: FilterDef[];
  objects: Record<string, unknown>;
  vcObjects: Record<string, unknown>;
  /** A slicer's sync group (`syncGroup.groupName`), set only when the group syncs selections (`filterChanges`). */
  syncGroup?: string;
  /** The visual group (type 'visualGroup') this visual belongs to. */
  parentGroupName?: string;
  /** A slicer's saved selection (objects.general filter) when it is a plain `in` list on its field. */
  savedSelection?: Literal[];
  /** A range slicer's saved range. */
  savedRange?: Condition;
  /** Set when part of the visual definition could not be mapped (e.g. a sort field); consumers must not render it as if complete. */
  unsupported?: string;
  raw: unknown;
}

export interface Page {
  name: string;
  displayName: string;
  width: number;
  height: number;
  visuals: Visual[];
  filters: FilterDef[];
  /** What a Power BI page has behind its visuals; `picture` is the name of one stored in the report. */
  background?: { picture?: string; colour?: string; scaling?: string; transparency: number };
  /** Edited interactions between visuals (page.json `visualInteractions`); absent when none are set. */
  visualInteractions?: { source: string; target: string; type: string }[];
  /** The layout for a phone: where each visual on it is, by name (src/builder/mobile.ts). */
  mobile?: Record<string, { x: number; y: number; width: number; height: number }>;
}

/** A page as it was looked at (src/builder/bookmarks.ts). `data`, `display` and `currentPage` say what it brings back. */
export interface Bookmark {
  name: string;
  displayName: string;
  data: boolean;
  display: boolean;
  currentPage: boolean;
  state: {
    page: string;
    visuals: { name: string; hidden: boolean }[];
    slicers: { visual: string; field: FieldRef; values: Literal[]; range: Condition | null }[];
    filters: { name: string; field: FieldRef; condition: Condition | null }[];
    drills: { visual: string; fields: FieldRef[]; to: { level: number; path: (Literal | undefined)[] } | null }[];
  };
}

export interface Theme {
  dataColors: string[];
  background: string;
  foreground: string;
  textClasses: Record<string, { fontSize?: number; fontFace?: string; color?: string }>;
  raw: unknown;
}

export interface Report {
  pages: Page[];
  filters: FilterDef[];
  theme: Theme;
  /** The highest number a built filter (`f<n>`) has had in this report, so a removed filter's name is not reused. */
  lastFilterNumber?: number;
  bookmarks?: Bookmark[];
  /** How a built report shows its numbers and dates (src/data/formats.ts). */
  formats?: ReportFormats;
}

export interface ReportFormats {
  /** 1,234,567 with K and M, or 12,34,567 with lakh and crore; undefined: as the device of whoever looks at it. */
  digits?: 'international' | 'indian';
  /** The symbol of every column shown as currency. */
  currency?: string;
  /** The format of every date column without its own. */
  date?: string;
  /** Choices for single columns: a number style or a date format. */
  columns?: { table: string; column: string; as: string }[];
}
