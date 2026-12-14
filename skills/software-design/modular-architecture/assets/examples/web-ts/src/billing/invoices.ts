import { type Money } from "../shared/money";

export function openInvoice(orderId: string, total: Money): string {
  return `invoice for ${orderId}: ${total.amountMinor} ${total.currency}`;
}
