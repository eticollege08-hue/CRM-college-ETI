import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { eventService } from "#modules/events/event.service.js";
import { leaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";
import { leaveRequestService } from "#modules/leave-requests/leave-request.service.js";
import { timeTypeService } from "#modules/time-types/time-type.service.js";
import { todayLocal } from "#utils/leave-accrual.util.js";

import { LEAVE_BANK_LIMITS, PAGE_DATA } from "./auth-ssr.constants.js";
import { buildLeaveBank } from "./auth-ssr.leave-bank.js";

import type { JWT } from "#types/common.types.js";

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
    async getHomePageData(accountId?: string) {
        const pageData = { ...PAGE_DATA.HOME, todayEvents: [] };
        if (!accountId) return pageData;

        const profileData = await this.getProfilePageData(accountId);
        const events = await eventService.getParticipantEventsToday(
            profileData.profile.employee.id,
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

        return { ...pageData, profile: profileData.profile, todayEvents };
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
            hideBrand: true,
            pageTitle,
            profile,
        };
    },
};
