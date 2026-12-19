import { afterEach, describe, expect, it, vi } from "vitest";

import { authPageService } from "../../src/modules/auth-ssr/auth-ssr.service.js";
import { payrollPageController } from "../../src/modules/payroll-ssr/payroll-ssr.controller.js";
import { payrollPageService } from "../../src/modules/payroll-ssr/payroll-ssr.service.js";

import type { Request, Response } from "express";

vi.mock("../../src/modules/auth-ssr/auth-ssr.service.js", () => ({
    authPageService: { getProfilePageData: vi.fn() },
}));
vi.mock("../../src/modules/payroll-ssr/payroll-ssr.service.js", () => ({
    payrollPageService: { payrolls: vi.fn(), payrollMonth: vi.fn(), payments: vi.fn() },
}));

const PAYROLL_ID = "44444444-4444-4444-8444-444444444444";
const EMPLOYEE_ID = "33333333-3333-4333-8333-333333333333";
const actor = { userId: "account", companyId: "company", role: "HR" };
const profileData = { profile: { roleKey: "HR" } } as unknown as Awaited<
    ReturnType<typeof authPageService.getProfilePageData>
>;

function request(extra: { query?: Record<string, unknown>; params?: Record<string, string> }) {
    vi.mocked(authPageService.getProfilePageData).mockResolvedValue(profileData);
    const req = { user: actor, query: {}, params: {}, ...extra } as unknown as Request;
    const res = { setHeader: vi.fn(), render: vi.fn() };
    return { req, res };
}

describe("payrollPageController", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("renders the payroll months of the JWT actor", async () => {
        vi.mocked(payrollPageService.payrolls).mockResolvedValue({ months: [] } as never);
        const { req, res } = request({});

        await payrollPageController.payrolls(req, res as unknown as Response);

        expect(payrollPageService.payrolls).toHaveBeenCalledExactlyOnceWith(actor);
        expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
        expect(res.render).toHaveBeenCalledWith("pages/payroll", {
            ...profileData,
            css: "payroll",
            js: "payroll",
            activePage: "payroll",
            hideBrand: true,
            months: [],
        });
    });

    it("renders one month by its validated id", async () => {
        vi.mocked(payrollPageService.payrollMonth).mockResolvedValue({ entries: [] } as never);
        const { req, res } = request({ params: { id: PAYROLL_ID } });

        await payrollPageController.payrollMonth(req, res as unknown as Response);

        expect(payrollPageService.payrollMonth).toHaveBeenCalledExactlyOnceWith(actor, PAYROLL_ID);
        expect(res.render).toHaveBeenCalledWith(
            "pages/payroll-month",
            expect.objectContaining({ activePage: "payroll", entries: [] }),
        );
    });

    it("refuses a malformed month id before loading anything", async () => {
        const { req, res } = request({ params: { id: "nope" } });

        await expect(
            payrollPageController.payrollMonth(req, res as unknown as Response),
        ).rejects.toThrow();
        expect(payrollPageService.payrollMonth).not.toHaveBeenCalled();
    });

    it("passes payment filters through and defaults to the PENDING queue", async () => {
        vi.mocked(payrollPageService.payments).mockResolvedValue({} as never);
        const first = request({});
        await payrollPageController.payments(first.req, first.res as unknown as Response);
        const second = request({
            query: {
                status: "APPROVED",
                payrollId: PAYROLL_ID,
                employeeId: EMPLOYEE_ID,
                page: "3",
            },
        });
        await payrollPageController.payments(second.req, second.res as unknown as Response);

        expect(payrollPageService.payments).toHaveBeenNthCalledWith(1, actor, {
            status: "PENDING",
            page: 1,
        });
        expect(payrollPageService.payments).toHaveBeenNthCalledWith(2, actor, {
            status: "APPROVED",
            payrollId: PAYROLL_ID,
            employeeId: EMPLOYEE_ID,
            page: 3,
        });
        expect(second.res.render).toHaveBeenCalledWith(
            "pages/payments",
            expect.objectContaining({ activePage: "payments" }),
        );
    });

    it("falls back to defaults for stale or hand-edited filters", async () => {
        vi.mocked(payrollPageService.payments).mockResolvedValue({} as never);
        const { req, res } = request({
            query: { status: "DONE", payrollId: "x", employeeId: "y", page: "-2" },
        });

        await payrollPageController.payments(req, res as unknown as Response);

        expect(payrollPageService.payments).toHaveBeenCalledWith(actor, {
            status: "PENDING",
            page: 1,
        });
    });
});
