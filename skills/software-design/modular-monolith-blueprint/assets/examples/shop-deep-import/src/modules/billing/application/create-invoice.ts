import type { Invoice } from "../domain/model/invoice";
import { OrderRepository } from "../../ordering/infrastructure/order-repository";

export function createInvoice(orderId: string): Invoice {
  new OrderRepository().save({ id: orderId, totalCents: 0 });
  return { id: "inv-1", orderId };
}
