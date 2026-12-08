import type { z } from "zod";

import type {
    paymentCancelSchema,
    paymentCreateSchema,
    paymentListSchema,
    paymentUpdateSchema,
} from "./payment.schema.js";

export type PaymentCancelInput = z.infer<typeof paymentCancelSchema>;
export type PaymentCreateInput = z.infer<typeof paymentCreateSchema>;
export type PaymentListQuery = z.infer<typeof paymentListSchema>;
export type PaymentUpdateInput = z.infer<typeof paymentUpdateSchema>;
