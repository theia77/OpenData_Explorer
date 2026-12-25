/** The made-up shop figures the start page's picture is drawn from. Every number shown is worked out from these. */
export const REGIONS = ['North', 'South', 'East', 'West'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
/** By region, then month. */
const SALES = [
  [420, 510, 480, 620, 700, 760],
  [300, 280, 340, 330, 390, 410],
  [180, 220, 210, 260, 240, 310],
  [360, 340, 450, 430, 560, 610],
];
const ORDERS = [
  [42, 47, 45, 58, 66, 71],
  [31, 27, 35, 32, 38, 40],
  [19, 23, 20, 27, 24, 30],
  [35, 33, 44, 41, 55, 58],
];

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** The first rows of the spreadsheet: a month of every region at a time. */
export const ROWS = Array.from({ length: 8 }, (_, i) => {
  const region = i % REGIONS.length;
  const month = Math.floor(i / REGIONS.length);
  return { region: REGIONS[region], month: MONTHS[month], orders: ORDERS[region][month], sales: SALES[region][month] };
});
export const byRegion = SALES.map(sum);

export interface Totals { sales: number; orders: number; byMonth: number[]; ordersByMonth: number[] }
/** The totals of one region, or of all of them. */
export function totals(region?: number): Totals {
  const pick = (m: number[][]) => MONTHS.map((_, i) => (region === undefined ? sum(m.map((r) => r[i])) : m[region][i]));
  const byMonth = pick(SALES);
  const ordersByMonth = pick(ORDERS);
  return { sales: sum(byMonth), orders: sum(ordersByMonth), byMonth, ordersByMonth };
}
