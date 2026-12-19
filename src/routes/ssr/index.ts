import express from "express";
import { invoicePages } from "#modules/invoices/invoice.router.js";

import authPageRoutes from "#modules/auth-ssr/auth-ssr.routes.js";
import employeesPageRoutes from "#modules/employees-ssr/employees-ssr.routes.js";
import employeeProfilePageRoutes from "#modules/employee-profile-ssr/employee-profile-ssr.routes.js";
import hierarchyPageRoutes from "#modules/hierarchy-ssr/hierarchy-ssr.routes.js";
import calendarPageRoutes from "#modules/calendar-ssr/calendar-ssr.routes.js";
import projectsPageRoutes from "#modules/projects-ssr/projects-ssr.routes.js";
import roomsPageRoutes from "#modules/rooms-ssr/rooms-ssr.routes.js";
import timesheetPageRoutes from "#modules/timesheet-ssr/timesheet-ssr.routes.js";
import salaryPageRoutes from "#modules/salary-ssr/salary-ssr.routes.js";
import settingsPageRoutes from "#modules/settings-ssr/settings-ssr.routes.js";
import payrollPageRoutes from "#modules/payroll-ssr/payroll-ssr.routes.js";

const router = express.Router();
router.use("/", invoicePages);

router.use("/", employeesPageRoutes);
router.use("/", employeeProfilePageRoutes);
router.use("/", authPageRoutes);
router.use("/", hierarchyPageRoutes);
router.use("/", calendarPageRoutes);
router.use("/", projectsPageRoutes);
router.use("/", roomsPageRoutes);
router.use("/", timesheetPageRoutes);
router.use("/", salaryPageRoutes);
router.use("/", settingsPageRoutes);
router.use("/", payrollPageRoutes);

export default router;
