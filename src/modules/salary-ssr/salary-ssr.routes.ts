import { Router } from "express";

import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { isAuth } from "#middlewares/auth.middleware.js";
import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";

import { salaryPageController } from "./salary-ssr.controller.js";

const router = Router();
router.get("/salary", isAuth, accessFor(ALL_ROLES), asyncCatch(salaryPageController.salary));
export default router;
