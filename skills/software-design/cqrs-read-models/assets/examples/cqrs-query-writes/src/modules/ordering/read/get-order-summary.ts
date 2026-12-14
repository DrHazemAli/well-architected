import type { OrderSummary } from "./order-summary";

export function getOrderSummary(orderId: string): OrderSummary {
  return { orderId, totalCents: 0 };
}
