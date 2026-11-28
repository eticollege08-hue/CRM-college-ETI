import { Router } from "express";

import { accessFor } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { payrollController } from "./payroll.controller.js";
import { payrollCreateSchema, payrollUpdateSchema } from "./payroll.schema.js";

const router = Router();
// Payroll is pay data, so reads are limited to the same roles as writes.
const access = accessFor(["OWNER", "HR"]);
const write = [access, checkAuthOrigin];

router.get("/", access, asyncCatch(payrollController.getAll));
router.get("/:id", access, validateParams(uuidSchema), asyncCatch(payrollController.getById));
router.post("/", ...write, validateBody(payrollCreateSchema), asyncCatch(payrollController.create));
router.patch(
    "/:id",
    ...write,
    validateParams(uuidSchema),
    validateBody(payrollUpdateSchema),
    asyncCatch(payrollController.update),
);
router.delete("/:id", ...write, validateParams(uuidSchema), asyncCatch(payrollController.delete));

export default router;
