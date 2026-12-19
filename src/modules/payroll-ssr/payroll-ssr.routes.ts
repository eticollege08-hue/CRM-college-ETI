import { Router } from "express";

import { accessFor } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { isAuth } from "#middlewares/auth.middleware.js";

import { PAYROLL_PAGE_ROLES } from "./payroll-ssr.constants.js";
import { payrollPageController } from "./payroll-ssr.controller.js";

const router = Router();
const access = [isAuth, accessFor(PAYROLL_PAGE_ROLES)];

router.get("/payroll", ...access, asyncCatch(payrollPageController.payrolls));
router.get("/payroll/:id", ...access, asyncCatch(payrollPageController.payrollMonth));
router.get("/payments", ...access, asyncCatch(payrollPageController.payments));

export default router;
