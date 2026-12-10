import express from "express";

import authPageRoutes from "#modules/auth-ssr/auth-ssr.routes.js";
import employeesPageRoutes from "#modules/employees-ssr/employees-ssr.routes.js";
import employeeProfilePageRoutes from "#modules/employee-profile-ssr/employee-profile-ssr.routes.js";
import hierarchyPageRoutes from "#modules/hierarchy-ssr/hierarchy-ssr.routes.js";
import calendarPageRoutes from "#modules/calendar-ssr/calendar-ssr.routes.js";
import projectsPageRoutes from "#modules/projects-ssr/projects-ssr.routes.js";
<<<<<<< HEAD
import timesheetPageRoutes from "#modules/timesheet-ssr/timesheet-ssr.routes.js";
import salaryPageRoutes from "#modules/salary-ssr/salary-ssr.routes.js";
=======
import roomsPageRoutes from "#modules/rooms-ssr/rooms-ssr.routes.js";
import timesheetPageRoutes from "#modules/timesheet-ssr/timesheet-ssr.routes.js";
>>>>>>> 5aee333cdf188e14ce0cf8ea25e5c0006ae17390

const router = express.Router();

router.use("/", employeesPageRoutes);
router.use("/", employeeProfilePageRoutes);
router.use("/", authPageRoutes);
router.use("/", hierarchyPageRoutes);
router.use("/", calendarPageRoutes);
router.use("/", projectsPageRoutes);
<<<<<<< HEAD
router.use("/", timesheetPageRoutes);
router.use("/", salaryPageRoutes);
=======
router.use("/", roomsPageRoutes);
router.use("/", timesheetPageRoutes);
>>>>>>> 5aee333cdf188e14ce0cf8ea25e5c0006ae17390

export default router;
