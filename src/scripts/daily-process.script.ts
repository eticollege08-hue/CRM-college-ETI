import "dotenv/config";

import prisma from "#config/prisma.config.js";
import { leaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";
import { payrollService } from "#modules/payrolls/payroll.service.js";
import { emailNotificationsService } from "#modules/email-notifications/email-notifications.service.js";
import { projectNotifications } from "#modules/projects/projects.notifications.js";
import { telegramService } from "#modules/telegram/telegram.service.js";

// Daily run (e.g. cron). Both jobs are also done lazily on first need; this keeps them current
// when nobody touches a company:
// - opens the current payroll month of every company, pulling in its approved days, approved
//   paid leave days and adjustments effective in it (never a future month);
// - settles leave balances: missing balances, pending initial grants and every accrual period
//   that has ended, plus the days of approved leave that have come;
// - reminds project owners and teams of deadlines a week ahead, the day before and on the day
//   (deduplicated, so a second run on the same day sends nothing).
// A failing job does not stop the others; the exit code reports it.
async function run() {
    try {
        const companies = await payrollService.openCurrentMonths();
        console.log(`Current payroll month opened for ${companies} companies.`);
    } catch {
        console.error("Opening payroll months failed. Check database availability.");
        process.exitCode = 1;
    }

    try {
        const companies = await leaveBalanceService.processAll();
        console.log(`Leave balances processed for ${companies} companies.`);
    } catch {
        console.error("Leave processing failed. Check database availability.");
        process.exitCode = 1;
    }

    try {
        // Reminders are queued here and sent by the app's delivery workers.
        telegramService.registerChannel();
        emailNotificationsService.registerChannel();
        const sent = await projectNotifications.remindDeadlines();
        console.log(`Project deadline reminders sent: ${sent}.`);
    } catch {
        console.error("Project deadline reminders failed. Check database availability.");
        process.exitCode = 1;
    }
}

run().finally(async () => {
    await prisma.$disconnect();
});
