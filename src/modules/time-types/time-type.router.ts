import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { timeTypeController } from "./time-type.controller.js";
import { timeTypeCreateSchema, timeTypeUpdateSchema } from "./time-type.schema.js";

const router = Router();
const write = [accessFor(["OWNER", "MANAGER"]), checkAuthOrigin];

router.get("/", accessFor(ALL_ROLES), asyncCatch(timeTypeController.getAll));
router.get(
    "/:id",
    accessFor(ALL_ROLES),
    validateParams(uuidSchema),
    asyncCatch(timeTypeController.getById),
);
router.post(
    "/",
    ...write,
    validateBody(timeTypeCreateSchema),
    asyncCatch(timeTypeController.create),
);
router.patch(
    "/:id",
    ...write,
    validateParams(uuidSchema),
    validateBody(timeTypeUpdateSchema),
    asyncCatch(timeTypeController.update),
);
router.delete("/:id", ...write, validateParams(uuidSchema), asyncCatch(timeTypeController.delete));

export default router;
