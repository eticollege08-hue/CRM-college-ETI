import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { TIME_ENTRY_REVIEWER_ROLES } from "./time-entry.constants.js";
import { timeEntryController } from "./time-entry.controller.js";
import {
    timeEntryCreateSchema,
    timeEntryRejectSchema,
    timeEntryUpdateSchema,
} from "./time-entry.schema.js";

const router = Router();
const write = [accessFor(ALL_ROLES), checkAuthOrigin];
const review = [accessFor(TIME_ENTRY_REVIEWER_ROLES), checkAuthOrigin];

router.get("/", accessFor(ALL_ROLES), asyncCatch(timeEntryController.list));
router.get(
    "/:id",
    accessFor(ALL_ROLES),
    validateParams(uuidSchema),
    asyncCatch(timeEntryController.getById),
);
router.post(
    "/",
    ...write,
    validateBody(timeEntryCreateSchema),
    asyncCatch(timeEntryController.create),
);
router.patch(
    "/:id",
    ...write,
    validateParams(uuidSchema),
    validateBody(timeEntryUpdateSchema),
    asyncCatch(timeEntryController.update),
);
router.delete("/:id", ...write, validateParams(uuidSchema), asyncCatch(timeEntryController.delete));

router.patch(
    "/:id/submit",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(timeEntryController.submit),
);
router.patch(
    "/:id/approve",
    ...review,
    validateParams(uuidSchema),
    asyncCatch(timeEntryController.approve),
);
router.patch(
    "/:id/reject",
    ...review,
    validateParams(uuidSchema),
    validateBody(timeEntryRejectSchema),
    asyncCatch(timeEntryController.reject),
);

export default router;
