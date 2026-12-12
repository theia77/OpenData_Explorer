import { describe, expect, test } from 'vitest';
import { defaultAggregation } from '../../src/data/aggregation';

describe('defaultAggregation', () => {
  test.each([
    'median_sale_price_usd', 'median_ppsf_usd', 'avg_sale_to_list_ratio', 'pct_sold_above_list',
    'median_sale_price_yoy_pct', 'median_days_on_market', 'median_dom_yoy_days', 'months_of_supply',
    'Unit Price', 'price', 'Discount Rate', 'Age', 'CustomerRating', 'rooms_per_floor', 'Percentage', 'median_total',
  ])('%s is averaged, never added up', (name) => {
    expect(defaultAggregation(name)).toBe('avg');
  });

  test.each([
    'homes_sold', 'inventory', 'new_listings', 'pending_sales', 'Sales', 'Profit', 'Order Quantity', 'sale_amount',
    'Total Price', 'total_price_usd', 'period_total', 'number_of_rooms',
  ])('%s is added up', (name) => {
    expect(defaultAggregation(name)).toBe('sum');
  });

  test.each(['id', 'order_id', 'OrderID', 'Row ID', 'Postal Code', 'zip', 'Year'])('%s is a label, not a quantity', (name) => {
    expect(defaultAggregation(name)).toBe('none');
  });
});
