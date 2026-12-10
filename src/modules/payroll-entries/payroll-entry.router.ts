import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { payrollEntryController } from "./payroll-entry.controller.js";

// Read-only: entries, lines and totals are maintained by payrolls, time entries and adjustments.
// Every role may read; which entries it sees follows the salary view rule.
const router = Router();
const access = accessFor(ALL_ROLES);

router.get("/", access, asyncCatch(payrollEntryController.list));
router.get("/:id", access, validateParams(uuidSchema), asyncCatch(payrollEntryController.getById));

export default router;
