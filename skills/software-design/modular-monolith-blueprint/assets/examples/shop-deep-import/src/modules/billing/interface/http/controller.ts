import { createInvoice } from "../../application/create-invoice";

export function post(orderId: string) {
  return createInvoice(orderId);
}
