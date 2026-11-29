import type { z } from "zod";

import type { paymentCreateSchema, paymentListSchema } from "./payment.schema.js";

export type PaymentCreateInput = z.infer<typeof paymentCreateSchema>;
export type PaymentListQuery = z.infer<typeof paymentListSchema>;
