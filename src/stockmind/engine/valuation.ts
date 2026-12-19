// One definition of inventory value, shared by the dashboard, the financial summary and exported reports.
// Value comes from the batch balances (quantity x that batch's unit cost); a record without balances
// falls back to quantity x purchase price.
export interface ValuedStock {
  availableQty: number;
  purchasePrice: number;
  stockValue?: number | undefined;
}

function rawValue(m: ValuedStock): number {
  return m.stockValue ?? m.availableQty * m.purchasePrice;
}

export function bookValue(m: ValuedStock): number {
  return Number(rawValue(m).toFixed(2));
}

export function totalInventoryValue(materials: ValuedStock[]): number {
  return Number(materials.reduce((s, m) => s + rawValue(m), 0).toFixed(2));
}
