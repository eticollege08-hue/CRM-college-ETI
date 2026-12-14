import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { WORK_DAY_REVIEWER_ROLES } from "./work-day.constants.js";
import { workDayController } from "./work-day.controller.js";
import { timeEntryUpdateSchema, timeLogSchema, workDayRejectSchema } from "./work-day.schema.js";

const router = Router();
const write = [accessFor(ALL_ROLES), checkAuthOrigin];
const review = [accessFor(WORK_DAY_REVIEWER_ROLES), checkAuthOrigin];

router.get("/", accessFor(ALL_ROLES), asyncCatch(workDayController.list));

// Entries before /:id, so "entries" is never read as a day id.
router.post(
    "/entries",
    ...write,
    validateBody(timeLogSchema),
    asyncCatch(workDayController.logTime),
);
router.patch(
    "/entries/:id",
    ...write,
    validateParams(uuidSchema),
    validateBody(timeEntryUpdateSchema),
    asyncCatch(workDayController.updateEntry),
);
router.delete(
    "/entries/:id",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(workDayController.deleteEntry),
);

router.get(
    "/:id",
    accessFor(ALL_ROLES),
    validateParams(uuidSchema),
    asyncCatch(workDayController.getById),
);
router.delete(
    "/:id",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(workDayController.deleteDay),
);
router.patch(
    "/:id/submit",
    ...write,
    validateParams(uuidSchema),
    asyncCatch(workDayController.submit),
);
router.patch(
    "/:id/approve",
    ...review,
    validateParams(uuidSchema),
    asyncCatch(workDayController.approve),
);
router.patch(
    "/:id/reject",
    ...review,
    validateParams(uuidSchema),
    validateBody(workDayRejectSchema),
    asyncCatch(workDayController.reject),
);

export default router;
