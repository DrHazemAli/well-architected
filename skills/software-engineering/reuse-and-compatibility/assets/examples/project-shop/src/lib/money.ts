// Money helpers shared by the whole app. Amounts are integer minor units (cents).

export function formatMoney(amountCents: number, currency: string, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(amountCents / 100);
}

export function parseMoney(text: string): number {
  const cleaned = text.replace(/[^0-9.-]/g, "");
  const value = Number(cleaned);
  if (!Number.isFinite(value)) {
    throw new Error(`not an amount: ${text}`);
  }
  return Math.round(value * 100);
}
