import { formatMoney } from "../lib/money.ts";

export interface Order {
  id: string;
  totalCents: number;
  currency: string;
}

export class OrderService {
  private readonly orders = new Map<string, Order>();

  placeOrder(order: Order): string {
    this.orders.set(order.id, order);
    return `Order ${order.id}: ${formatMoney(order.totalCents, order.currency)}`;
  }

  cancelOrder(id: string): boolean {
    return this.orders.delete(id);
  }
}
