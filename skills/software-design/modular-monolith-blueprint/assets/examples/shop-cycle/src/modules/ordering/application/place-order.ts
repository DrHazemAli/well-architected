import type { Order } from "../domain/model/order";

export function placeOrder(id: string): Order {
  return { id, totalCents: 0 };
}
