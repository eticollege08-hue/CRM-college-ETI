import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { eventService } from "#modules/events/event.service.js";
import { leaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";
import { leaveRequestService } from "#modules/leave-requests/leave-request.service.js";
import { paymentService } from "#modules/payments/payment.service.js";
import { timeTypeService } from "#modules/time-types/time-type.service.js";
import { todayLocal } from "#utils/leave-accrual.util.js";

import { LEAVE_BANK_LIMITS, PAGE_DATA } from "./auth-ssr.constants.js";
import { buildHomeLeave } from "./auth-ssr.home-leave.js";
import { buildLeaveBank } from "./auth-ssr.leave-bank.js";
import { homeRepository } from "./home.repository.js";

import type { Role } from "@prisma/client";
import type { JWT } from "#types/common.types.js";

const PAYMENT_REVIEW_ROLES: Role[] = ["OWNER", "HR", "MANAGER"];

export const authPageService = {
    async getLoginPageData({ next, reason }: { next?: string; reason?: "expired" } = {}) {
        // A guest bounced from a protected page gets told why, then is sent back after sign-in.
        const notice =
            reason === "expired"
                ? "Your session has expired. Please sign in again."
                : next
                  ? "Please sign in to continue."
                  : undefined;
        return { ...PAGE_DATA.LOGIN, next, notice };
    },
    async getHomePageData(actor?: Pick<JWT, "userId" | "role" | "companyId">) {
        const pageData = { ...PAGE_DATA.HOME, todayEvents: [] };
        if (!actor) return pageData;

        const [{ profile }, overview] = await Promise.all([
            this.getProfilePageData(actor.userId),
            homeRepository.overview(actor.companyId, {
                accountId: actor.userId,
                role: actor.role,
            }),
        ]);
        const now = new Date();
        const timeZone = "Europe/Kyiv";
        const events = await eventService.getParticipantEventsToday(
            profile.employee.id,
            actor.companyId,
            now,
        );
        const todayEvents = events.map((event) => ({
            name: event.title,
            startTime: event.startsAt.toLocaleTimeString(undefined, {
                hour: "2-digit",
                minute: "2-digit",
            }),
            endTime: event.endsAt.toLocaleTimeString(undefined, {
                hour: "2-digit",
                minute: "2-digit",
            }),
        }));

        // Only the worker's dashboard has a leave balance card.
        const vacation =
            actor.role === "WORKER"
                ? buildHomeLeave(await this.getLeaveBankData(actor, profile.employee.id))
                : null;
        const leaveReviewCount = await homeRepository.leaveReviewCount(actor.companyId, {
            employeeId: profile.employee.id,
            role: actor.role,
        });

        // PENDING payments the viewer may see; only payroll roles get the card.
        const paymentReviewCount = PAYMENT_REVIEW_ROLES.includes(actor.role)
            ? ((await paymentService.countByStatus(actor, {})).PENDING ?? 0)
            : 0;

        const today = now.toLocaleDateString("sv-SE", { timeZone });
        const hour = Number(now.toLocaleString("en-GB", { timeZone, hour: "2-digit" }));
        const counts = { All: 0, Overdue: 0, Urgent: 0, Current: 0 };
        const tasks = overview.deadlines.flatMap(({ id, title, deadline }) => {
            if (!deadline) return [];
            const date = deadline.toISOString().slice(0, 10);
            const priority = date < today ? "Overdue" : date === today ? "Urgent" : "Current";
            counts[priority]++;
            counts.All++;
            return [{ id, title, priority, date }];
        });
        return {
            ...pageData,
            profile,
            todayEvents,
            vacation,
            leaveReviewCount,
            paymentReviewCount,
            firstName: profile.employee.fullName?.trim().split(/\s+/)[0] || "there",
            greeting: hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening",
            date: now.toLocaleDateString("en-GB", { timeZone, dateStyle: "full" }),
            updated: now.toLocaleTimeString("en-GB", { timeZone, timeStyle: "short" }),
            employees: overview.employees,
            projects: overview.projects,
            month: now.toLocaleString("en-GB", { timeZone, month: "long" }),
            dueThisMonth: tasks.filter((task) => task.date.startsWith(today.slice(0, 7))).length,
            unread: overview.unread,
            tasks,
            counts,
            activity: overview.activity.map(({ title, body, createdAt }) => ({
                title,
                body,
                time: createdAt.toLocaleString("en-GB", {
                    timeZone,
                    dateStyle: "medium",
                    timeStyle: "short",
                }),
            })),
        };
    },
    async getProfilePageData(accountId: string) {
        const account = await userAccountService.getProfileById(accountId);
        const initials = (account.employee.fullName ?? "?")
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((part) => part[0]?.toLocaleUpperCase() ?? "")
            .join("");
        const profile = { ...account, initials };
        return { ...PAGE_DATA.PROFILE, profile };
    },
    // Own balances, requests and balance history for the profile's leave bank. Each read settles
    // the balances first, so they run one after another rather than as competing transactions.
    async getLeaveBankData(actor: Pick<JWT, "userId" | "role" | "companyId">, employeeId: string) {
        const balances = await leaveBalanceService.getBalances(actor);
        const { leaveRequests } = await leaveRequestService.list(actor, {
            employeeId,
            page: 1,
            limit: LEAVE_BANK_LIMITS.REQUESTS,
        });
        const transactions = await leaveBalanceService.getTransactions(actor, {
            page: 1,
            limit: LEAVE_BANK_LIMITS.TRANSACTIONS,
        });
        const timeTypes = await timeTypeService.getAll(actor.companyId);

        return buildLeaveBank({
            balances,
            requests: leaveRequests,
            transactions,
            timeTypes,
            today: todayLocal(),
        });
    },
    async getComingSoonPageData(accountId: string, pageTitle: string, activePage: string) {
        const { profile } = await this.getProfilePageData(accountId);
        return {
            css: "coming-soon",
            activePage,
            pageTitle,
            profile,
        };
    },
};
