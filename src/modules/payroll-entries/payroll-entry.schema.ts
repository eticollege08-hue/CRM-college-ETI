import { z } from "zod";

export const payrollEntryListSchema = z.strictObject({
    payrollId: z.uuid(),
});
