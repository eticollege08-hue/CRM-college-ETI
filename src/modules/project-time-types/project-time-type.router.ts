import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";

import { projectTimeTypeController } from "./project-time-type.controller.js";
import {
    projectParamsSchema,
    projectTimeTypeCreateSchema,
    projectTimeTypeMultiplierSchema,
    projectTimeTypeParamsSchema,
    projectTimeTypeRenameSchema,
} from "./project-time-type.schema.js";

// Mounted at /projects/:projectId/time-types.
const router = Router({ mergeParams: true });
const write = [accessFor(["OWNER", "MANAGER"]), checkAuthOrigin];

router.get(
    "/",
    accessFor(ALL_ROLES),
    validateParams(projectParamsSchema),
    asyncCatch(projectTimeTypeController.getAll),
);
router.get(
    "/:id",
    accessFor(ALL_ROLES),
    validateParams(projectTimeTypeParamsSchema),
    asyncCatch(projectTimeTypeController.getById),
);
router.post(
    "/",
    ...write,
    validateParams(projectParamsSchema),
    validateBody(projectTimeTypeCreateSchema),
    asyncCatch(projectTimeTypeController.create),
);
router.patch(
    "/:id/name",
    ...write,
    validateParams(projectTimeTypeParamsSchema),
    validateBody(projectTimeTypeRenameSchema),
    asyncCatch(projectTimeTypeController.rename),
);
router.patch(
    "/:id/multiplier",
    ...write,
    validateParams(projectTimeTypeParamsSchema),
    validateBody(projectTimeTypeMultiplierSchema),
    asyncCatch(projectTimeTypeController.updateMultiplier),
);
router.delete(
    "/:id",
    ...write,
    validateParams(projectTimeTypeParamsSchema),
    asyncCatch(projectTimeTypeController.delete),
);

export default router;
