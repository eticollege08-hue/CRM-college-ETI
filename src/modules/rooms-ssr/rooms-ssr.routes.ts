import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { isAuth } from "#middlewares/auth.middleware.js";

import { roomsPageController } from "./rooms-ssr.controller.js";

const router = Router();
router.get("/rooms", isAuth, accessFor(ALL_ROLES), asyncCatch(roomsPageController.index));
export default router;
