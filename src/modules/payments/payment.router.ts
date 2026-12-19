import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { paymentController } from "./payment.controller.js";
import {
    paymentCancelSchema,
    paymentCreateSchema,
    paymentRejectSchema,
    paymentUpdateSchema,
} from "./payment.schema.js";

const router = Router();
// A MANAGER manages only payments of direct subordinates; the service answers 404 for others.
const write = [accessFor(["OWNER", "HR", "MANAGER"]), checkAuthOrigin];
// Every role may read; which payments it sees follows the salary view rule.
const read = accessFor(ALL_ROLES);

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
    validateBody(paymentRejectSchema),
    asyncCatch(paymentController.reject),
);
router.patch("/:id/pay", ...write, validateParams(uuidSchema), asyncCatch(paymentController.pay));
router.patch(
    "/:id/cancel",
    ...write,
    validateParams(uuidSchema),
    validateBody(paymentCancelSchema),
    asyncCatch(paymentController.cancel),
);

// Only DRAFT payments; anything later is changed through its status routes.
router.patch(
    "/:id",
    ...write,
    validateParams(uuidSchema),
    validateBody(paymentUpdateSchema),
    asyncCatch(paymentController.update),
);
router.delete("/:id", ...write, validateParams(uuidSchema), asyncCatch(paymentController.delete));

export default router;
