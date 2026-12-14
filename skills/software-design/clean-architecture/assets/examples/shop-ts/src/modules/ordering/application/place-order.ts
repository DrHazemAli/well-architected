import type { Order } from "../domain/order";

export function placeOrder(id: string): Order {
  return { id, totalCents: 0 };
}
