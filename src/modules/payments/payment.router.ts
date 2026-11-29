import { Router } from "express";

import { accessFor } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { PAYMENT_READER_ROLES } from "./payment.constants.js";
import { paymentController } from "./payment.controller.js";
import { paymentCreateSchema } from "./payment.schema.js";

const router = Router();
const write = [accessFor(["OWNER", "HR"]), checkAuthOrigin];
const read = accessFor(PAYMENT_READER_ROLES);

router.get("/", read, asyncCatch(paymentController.list));
router.get("/:id", read, validateParams(uuidSchema), asyncCatch(paymentController.getById));

router.post("/", ...write, validateBody(paymentCreateSchema), asyncCatch(paymentController.create));
router.patch(
    "/:id/submit",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(paymentController.submit),
);
router.patch(
    "/:id/approve",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(paymentController.approve),
);
router.patch(
    "/:id/reject",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(paymentController.reject),
);
router.patch("/:id/pay", ...write, validateParams(uuidSchema), asyncCatch(paymentController.pay));

export default router;
