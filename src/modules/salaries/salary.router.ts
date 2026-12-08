import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";

import { salaryController } from "./salary.controller.js";
import {
    salaryCreateSchema,
    salaryEmployeeParamsSchema,
    salaryParamsSchema,
    salaryReplaceSchema,
} from "./salary.schema.js";

// Mounted at /employees/:employeeId/salaries. The service narrows MANAGER to direct subordinates
// and lets every employee read their own history.
const router = Router({ mergeParams: true });
const write = [accessFor(["OWNER", "HR", "MANAGER"]), checkAuthOrigin];

router.get(
    "/",
    accessFor(ALL_ROLES),
    validateParams(salaryEmployeeParamsSchema),
    asyncCatch(salaryController.getAll),
);
router.post(
    "/",
    ...write,
    validateParams(salaryEmployeeParamsSchema),
    validateBody(salaryCreateSchema),
    asyncCatch(salaryController.create),
);
router.post(
    "/:id/replace",
    ...write,
    validateParams(salaryParamsSchema),
    validateBody(salaryReplaceSchema),
    asyncCatch(salaryController.replace),
);

export default router;
