import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { leaveRequestController } from "./leave-request.controller.js";
import { leaveRequestCreateSchema, leaveRequestRejectSchema } from "./leave-request.schema.js";

const router = Router();
// Every role may request leave and review it; the service decides whose requests (direct
// manager, or an OWNER for employees without one).
const write = [accessFor(ALL_ROLES), checkAuthOrigin];

router.get("/", accessFor(ALL_ROLES), asyncCatch(leaveRequestController.list));
router.get(
    "/:id",
    accessFor(ALL_ROLES),
    validateParams(uuidSchema),
    asyncCatch(leaveRequestController.getById),
);
router.post(
    "/",
    ...write,
    validateBody(leaveRequestCreateSchema),
    asyncCatch(leaveRequestController.create),
);
router.patch(
    "/:id/approve",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(leaveRequestController.approve),
);
router.patch(
    "/:id/reject",
    ...write,
    validateParams(uuidSchema),
    validateBody(leaveRequestRejectSchema),
    asyncCatch(leaveRequestController.reject),
);
router.patch(
    "/:id/cancel",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(leaveRequestController.cancel),
);

export default router;
