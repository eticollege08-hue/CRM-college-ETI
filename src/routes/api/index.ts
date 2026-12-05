import express from "express";

import teamsRouter from "#modules/teams/teams.router.js";
import authRoutes from "#modules/auth/auth.routes.js";
import aboutUsRouter from "#modules/about-us/about-us.router.js";
import docsRouter from "#modules/docs/docs.router.js";
import eventRouter from "#modules/events/event.router.js";
import { isAuth } from "#middlewares/auth.middleware.js";
import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import hierarchyRouter from "#modules/hierarchy/hierarchy.router.js";
import employeeRouter from "#modules/employees/employee.routes.js";
import profileRouter from "#modules/profile/profile.routes.js";
import projectsRouter from "#modules/projects/projects.router.js";
import estimateRouter from "#modules/estimates/estimate.router.js";
import projectTimeTypeRouter from "#modules/project-time-types/project-time-type.router.js";
import timeTypeRouter from "#modules/time-types/time-type.router.js";
import timeEntryRouter from "#modules/time-entries/time-entry.router.js";
import payrollRouter from "#modules/payrolls/payroll.router.js";
import payrollSettingsRouter from "#modules/payroll-settings/payroll-settings.router.js";
import payrollEntryRouter from "#modules/payroll-entries/payroll-entry.router.js";
import paymentRouter from "#modules/payments/payment.router.js";
import financialAdjustmentRouter from "#modules/financial-adjustments/financial-adjustment.router.js";
import leaveBalanceRouter from "#modules/leave-balances/leave-balance.router.js";
import leaveRequestRouter from "#modules/leave-requests/leave-request.router.js";

const router = express.Router();

router.use("/docs", accessFor("PUBLIC"), docsRouter);
router.use("/auth", authRoutes);
router.use("/teams", isAuth, accessFor(ALL_ROLES), teamsRouter);
router.use("/events", isAuth, accessFor(ALL_ROLES), eventRouter);
router.use("/about-us", isAuth, accessFor(ALL_ROLES), aboutUsRouter);
router.use("/employees", isAuth, accessFor(ALL_ROLES), employeeRouter);
router.use("/hierarchy", isAuth, accessFor(ALL_ROLES), hierarchyRouter);
router.use("/profile", isAuth, accessFor(ALL_ROLES), profileRouter);
router.use("/projects/:projectId/time-types", isAuth, accessFor(ALL_ROLES), projectTimeTypeRouter);
router.use("/projects", isAuth, accessFor(ALL_ROLES), projectsRouter);
router.use("/estimates", isAuth, accessFor(ALL_ROLES), estimateRouter);
router.use("/time-types", isAuth, accessFor(ALL_ROLES), timeTypeRouter);
router.use("/time-entries", isAuth, accessFor(ALL_ROLES), timeEntryRouter);
router.use("/payrolls", isAuth, accessFor(ALL_ROLES), payrollRouter);
router.use("/payroll-settings", isAuth, accessFor(ALL_ROLES), payrollSettingsRouter);
router.use("/payroll-entries", isAuth, accessFor(ALL_ROLES), payrollEntryRouter);
router.use("/payments", isAuth, accessFor(ALL_ROLES), paymentRouter);
router.use("/financial-adjustments", isAuth, accessFor(ALL_ROLES), financialAdjustmentRouter);
router.use("/leave-balances", isAuth, accessFor(ALL_ROLES), leaveBalanceRouter);
router.use("/leave-requests", isAuth, accessFor(ALL_ROLES), leaveRequestRouter);

export default router;
