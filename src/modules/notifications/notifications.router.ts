import { Router } from "express";
import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";
import { notificationsController } from "./notifications.controller.js";
const router = Router();
router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
});
router.get("/", accessFor(ALL_ROLES), asyncCatch(notificationsController.list));
router.get("/unread-count", accessFor(ALL_ROLES), asyncCatch(notificationsController.count));
router.patch(
    "/read-all",
    accessFor(ALL_ROLES),
    checkAuthOrigin,
    asyncCatch(notificationsController.readAll),
);
router.patch(
    "/:id/read",
    accessFor(ALL_ROLES),
    checkAuthOrigin,
    validateParams(uuidSchema),
    asyncCatch(notificationsController.read),
);
export default router;
