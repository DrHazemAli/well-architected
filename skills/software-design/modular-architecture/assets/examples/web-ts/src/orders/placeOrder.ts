import { openInvoice } from "@shop/billing";
import { money } from "../shared/money/index.js";

export function placeOrder(orderId: string): string {
  return openInvoice(orderId, money(1999, "EUR"));
}
