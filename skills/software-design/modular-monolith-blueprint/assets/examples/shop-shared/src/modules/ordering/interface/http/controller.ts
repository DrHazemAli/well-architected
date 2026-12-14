import { placeOrder } from "../../application/place-order";

export function post(id: string) {
  return placeOrder(id);
}
