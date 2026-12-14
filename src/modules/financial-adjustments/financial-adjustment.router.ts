import { Router } from "express";

import { accessFor } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { financialAdjustmentController } from "./financial-adjustment.controller.js";
import { financialAdjustmentCreateSchema } from "./financial-adjustment.schema.js";

const router = Router();
const access = accessFor(["OWNER", "HR"]);

router.get("/", access, asyncCatch(financialAdjustmentController.getAll));
router.get(
    "/:id",
    access,
    validateParams(uuidSchema),
    asyncCatch(financialAdjustmentController.getById),
);
router.post(
    "/",
    access,
    checkAuthOrigin,
    validateBody(financialAdjustmentCreateSchema),
    asyncCatch(financialAdjustmentController.create),
);
router.delete(
    "/:id",
    access,
    checkAuthOrigin,
    validateParams(uuidSchema),
    asyncCatch(financialAdjustmentController.delete),
);

export default router;
