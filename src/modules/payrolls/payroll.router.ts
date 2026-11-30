import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { payrollController } from "./payroll.controller.js";
import { payrollUpdateSchema } from "./payroll.schema.js";

const router = Router();
// Periods hold no pay data, so every role may read them (e.g. to open its own entries).
const read = accessFor(ALL_ROLES);
const write = [accessFor(["OWNER", "HR"]), checkAuthOrigin];

router.get("/", read, asyncCatch(payrollController.getAll));
router.get("/:id", read, validateParams(uuidSchema), asyncCatch(payrollController.getById));
router.patch(
    "/:id",
    ...write,
    validateParams(uuidSchema),
    validateBody(payrollUpdateSchema),
    asyncCatch(payrollController.update),
);
router.delete("/:id", ...write, validateParams(uuidSchema), asyncCatch(payrollController.delete));

// Payrolls open themselves (see payrollService.ensurePayrollAt) and become PAID with the
// last payment; HR only closes (freezes amounts) and reopens them.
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

export default router;
