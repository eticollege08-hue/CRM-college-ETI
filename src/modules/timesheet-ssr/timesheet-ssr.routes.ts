import { Router } from "express";

import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { isAuth } from "#middlewares/auth.middleware.js";
import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";

import { timesheetPageController } from "./timesheet-ssr.controller.js";

const router = Router();
router.get(
    "/timesheet",
    isAuth,
    accessFor(ALL_ROLES),
    asyncCatch(timesheetPageController.timesheet),
);
export default router;
