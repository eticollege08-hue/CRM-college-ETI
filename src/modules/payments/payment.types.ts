import type { z } from "zod";

import type {
    paymentCancelSchema,
    paymentCreateSchema,
    paymentListSchema,
    paymentRejectSchema,
    paymentUpdateSchema,
} from "./payment.schema.js";

export type PaymentCancelInput = z.infer<typeof paymentCancelSchema>;
export type PaymentCreateInput = z.infer<typeof paymentCreateSchema>;
export type PaymentListQuery = z.infer<typeof paymentListSchema>;
export type PaymentRejectInput = z.infer<typeof paymentRejectSchema>;
export type PaymentUpdateInput = z.infer<typeof paymentUpdateSchema>;
