import "dotenv/config";

import prisma from "#config/prisma.config.js";
import { leaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";

// Balances are also settled lazily on every read; this run (e.g. a daily cron) keeps them current
// for everyone: missing balances, pending initial grants and every accrual period that has ended.
leaveBalanceService
    .processAll()
    .then((companies) => {
        console.log(`Leave balances processed for ${companies} companies.`);
    })
    .catch(() => {
        console.error("Leave processing failed. Check database availability.");
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
