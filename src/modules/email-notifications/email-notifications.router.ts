import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody } from "#middlewares/validate.middleware.js";

import { emailNotificationsController } from "./email-notifications.controller.js";
import { emailSubscriptionSchema } from "./email-notifications.schema.js";

const router = Router();

router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
});
router.get("/", accessFor(ALL_ROLES), asyncCatch(emailNotificationsController.status));
router.patch(
    "/",
    accessFor(ALL_ROLES),
    checkAuthOrigin,
    validateBody(emailSubscriptionSchema),
    asyncCatch(emailNotificationsController.update),
);

export default router;
