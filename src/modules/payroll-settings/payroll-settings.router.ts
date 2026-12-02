import { Router } from "express";

import { accessFor } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody } from "#middlewares/validate.middleware.js";

import { payrollSettingsController } from "./payroll-settings.controller.js";
import { payrollSettingsUpdateSchema } from "./payroll-settings.schema.js";

const router = Router();
const access = accessFor(["OWNER", "MANAGER"]);

router.get("/", access, asyncCatch(payrollSettingsController.get));
router.put(
    "/",
    access,
    checkAuthOrigin,
    validateBody(payrollSettingsUpdateSchema),
    asyncCatch(payrollSettingsController.update),
);

export default router;
