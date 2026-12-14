import type { Order } from "../../modules/ordering/domain/model/order";

export type Money = { cents: number; currency: string; order: Order };
