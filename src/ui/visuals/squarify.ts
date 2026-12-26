export interface Tile { x: number; y: number; width: number; height: number }

/** Splits a box into tiles whose areas are in the proportion of `values` (positive, largest first), as square as can be. */
export function squarify(values: number[], box: Tile): Tile[] {
  const total = values.reduce((a, b) => a + b, 0);
  const out: Tile[] = [];
  if (total <= 0) return out;
  const scale = (box.width * box.height) / total;
  const areas = values.map((v) => v * scale);
  let { x, y, width, height } = box;
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(width, height);
    // The worst shape in a row of these areas along the short side: how far from square its thinnest tile is.
    const worst = (n: number, sum: number) => Math.max((side * side * areas[i]) / (sum * sum), (sum * sum) / (side * side * areas[n - 1]));
    let n = i + 1;
    let sum = areas[i];
    while (n < areas.length && worst(n + 1, sum + areas[n]) <= worst(n, sum)) sum += areas[n++];
    const deep = side > 0 ? sum / side : 0;
    let at = 0;
    for (; i < n; i++) {
      const long = deep > 0 ? areas[i] / deep : 0;
      out.push(width >= height ? { x, y: y + at, width: deep, height: long } : { x: x + at, y, width: long, height: deep });
      at += long;
    }
    if (width >= height) { x += deep; width -= deep; } else { y += deep; height -= deep; }
  }
  return out;
}
