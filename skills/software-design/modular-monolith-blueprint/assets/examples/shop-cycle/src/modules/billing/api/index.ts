import { createInvoice } from "../application/create-invoice";
import { orderingApi } from "../../ordering/api";

export const billingApi = { createInvoice, orderingApi };
