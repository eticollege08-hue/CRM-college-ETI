import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";

import { leaveBalanceController } from "./leave-balance.controller.js";

const router = Router();

// Read-only: balances change through grants, accruals and (later) approved leave.
router.get("/", accessFor(ALL_ROLES), asyncCatch(leaveBalanceController.list));
router.get(
    "/transactions",
    accessFor(ALL_ROLES),
    asyncCatch(leaveBalanceController.listTransactions),
);

export default router;
