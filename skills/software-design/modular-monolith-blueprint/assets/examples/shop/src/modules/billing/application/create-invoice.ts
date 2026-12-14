import type { Invoice } from "../domain/model/invoice";
import { orderingApi } from "../../ordering/api";

export function createInvoice(orderId: string): Invoice {
  orderingApi.placeOrder(orderId);
  return { id: "inv-1", orderId };
}
