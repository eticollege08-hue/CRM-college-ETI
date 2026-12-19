import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";

import { telegramController } from "./telegram.controller.js";

const router = Router();

router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
});
router.get("/", accessFor(ALL_ROLES), asyncCatch(telegramController.status));
router.post(
    "/link",
    accessFor(ALL_ROLES),
    checkAuthOrigin,
    asyncCatch(telegramController.createLink),
);
router.delete(
    "/",
    accessFor(ALL_ROLES),
    checkAuthOrigin,
    asyncCatch(telegramController.disconnect),
);

export default router;
