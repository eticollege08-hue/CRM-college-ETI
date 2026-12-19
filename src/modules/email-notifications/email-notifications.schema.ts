import { z } from "zod";

export const emailSubscriptionSchema = z.strictObject({
    subscribed: z.boolean(),
});
