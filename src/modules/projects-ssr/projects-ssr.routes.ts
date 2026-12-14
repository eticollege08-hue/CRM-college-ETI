import { Router } from "express";

import { isAuth } from "#middlewares/auth.middleware.js";
import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { projectsPageController } from "./projects-ssr.controller.js";

const router = Router();

router.get("/projects", isAuth, accessFor(ALL_ROLES), asyncCatch(projectsPageController.index));
// Estimates are per project; the old company-wide page has no project, so send it to the list.
router.get("/estimates", isAuth, accessFor(ALL_ROLES), (_req, res) => res.redirect("/projects"));
// Roles match /api/projects/:id/estimates: RECRUITER has no access to estimates.
router.get(
    "/projects/:id/estimates",
    isAuth,
    accessFor(["OWNER", "MANAGER", "HR", "WORKER"]),
    validateParams(uuidSchema),
    asyncCatch(projectsPageController.estimates),
);
router.get(
    "/projects/create",
    isAuth,
    accessFor(ALL_ROLES),
    asyncCatch(projectsPageController.createPage),
);
router.get(
    "/projects/:id",
    isAuth,
    accessFor(ALL_ROLES),
    validateParams(uuidSchema),
    asyncCatch(projectsPageController.details),
);

export default router;
