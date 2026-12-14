// The same logic as cart.js with every name changed: only --ignore-identifiers finds it.
export function checkoutAmount(rows, promoRate) {
  let total = 0;
  for (const row of rows) {
    const cost = row.count * row.unitCents;
    total += Math.round(cost);
  }
  const promo = Math.round(total * promoRate);
  return { total, promo, payable: total - promo };
}
