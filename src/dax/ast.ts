export type DaxBinOp =
  | '+' | '-' | '*' | '/' | '^' | '&'
  | '=' | '==' | '<>' | '<' | '<=' | '>' | '>='
  | '&&' | '||' | 'IN';

export type DaxExpr =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'blank' }
  | { k: 'col'; table: string; name: string }
  | { k: 'bracket'; name: string }
  | { k: 'tableRef'; name: string }
  | { k: 'call'; fn: string; args: (DaxExpr | null)[] }
  | { k: 'kw'; v: string }
  | { k: 'bin'; op: DaxBinOp; l: DaxExpr; r: DaxExpr }
  | { k: 'neg'; e: DaxExpr }
  | { k: 'not'; e: DaxExpr }
  | { k: 'list'; items: DaxExpr[][] };
