import { Router } from "express";

import { accessFor } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { isAuth } from "#middlewares/auth.middleware.js";

import { SETTINGS_ROLES } from "./settings-ssr.constants.js";
import { settingsPageController } from "./settings-ssr.controller.js";

const router = Router();
router.get(
    "/settings",
    isAuth,
    accessFor(SETTINGS_ROLES),
    asyncCatch(settingsPageController.settings),
);
export default router;
