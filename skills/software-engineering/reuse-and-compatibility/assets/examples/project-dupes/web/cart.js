// Cart total in the browser (example input for reuse_scan.py dupes; read as text).
export function cartTotal(items, discountRate) {
  let sum = 0;
  for (const item of items) {
    const price = item.qty * item.priceCents;
    sum += Math.round(price);
  }
  const discount = Math.round(sum * discountRate);
  return { sum, discount, due: sum - discount };
}
