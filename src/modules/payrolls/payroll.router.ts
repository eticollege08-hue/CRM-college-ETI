import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { payrollController } from "./payroll.controller.js";
import { payrollCreateSchema, payrollUpdateSchema } from "./payroll.schema.js";

const router = Router();
// Periods hold no pay data, so every role may read them (e.g. to open its own entries).
const read = accessFor(ALL_ROLES);
const write = [accessFor(["OWNER", "HR"]), checkAuthOrigin];

router.get("/", read, asyncCatch(payrollController.getAll));
router.get("/:id", read, validateParams(uuidSchema), asyncCatch(payrollController.getById));
router.post("/", ...write, validateBody(payrollCreateSchema), asyncCatch(payrollController.create));
router.patch(
    "/:id",
    ...write,
    validateParams(uuidSchema),
    validateBody(payrollUpdateSchema),
    asyncCatch(payrollController.update),
);
router.delete("/:id", ...write, validateParams(uuidSchema), asyncCatch(payrollController.delete));

// One route per status transition; the target status is never taken from the body.
router.patch(
    "/:id/close",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(payrollController.close),
);
router.patch(
    "/:id/reopen",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(payrollController.reopen),
);
router.patch(
    "/:id/pay",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(payrollController.markPaid),
);

export default router;
