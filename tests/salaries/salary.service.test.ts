import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { SALARY_MESSAGES } from "../../src/modules/salaries/salary.constants.js";
import { SalaryService } from "../../src/modules/salaries/salary.service.js";

import type { Currency } from "@prisma/client";
import type { EmployeePersonalDataService } from "../../src/modules/employees/employee-personal-data.service.js";
import type { PayrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import type { SalaryRepository } from "../../src/modules/salaries/salary.repository.js";
import type { UserAccountService } from "../../src/modules/user-accounts/user-account.service.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const EMPLOYEE_ID = "employee-1";
const AUTHOR_ID = "author-1";
const actor = { userId: "account-1", role: "HR", companyId: COMPANY_ID } as const;
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

function version(id: string, effectiveFrom: string, currency: Currency = "UAH", amount = "30000") {
    return {
        id,
        employeeId: EMPLOYEE_ID,
        amount: new Prisma.Decimal(amount),
        currency,
        effectiveFrom: date(effectiveFrom),
        createdById: AUTHOR_ID,
        createdAt: date("2026-10-01"),
        supersededAt: null as Date | null,
        supersededById: null as string | null,
    };
}

function makeService({
    active = [version("v1", "2026-10-01")],
    closedUntil = null as Date | null,
    mayAccess = true,
} = {}) {
    const tx = { tx: true };
    const repository = {
        transaction: vi.fn(async (operation: (client: unknown) => Promise<unknown>) =>
            operation(tx),
        ),
        findEmployee: vi.fn().mockResolvedValue({ id: EMPLOYEE_ID, companyId: COMPANY_ID }),
        listByEmployee: vi.fn().mockResolvedValue(active),
        findById: vi.fn(
            async (_c: string, _e: string, id: string) =>
                active.find((salary) => salary.id === id) ?? null,
        ),
        listActive: vi.fn().mockResolvedValue(active),
        lockOpenPayrollsFrom: vi.fn(),
        lastClosedPeriodEnd: vi.fn().mockResolvedValue(closedUntil),
        supersede: vi.fn().mockResolvedValue(true),
        create: vi.fn(
            async (data: { effectiveFrom: Date; currency: Currency; amount: number }) => ({
                ...version("new", data.effectiveFrom.toISOString().slice(0, 10), data.currency),
                amount: new Prisma.Decimal(data.amount),
            }),
        ),
    };
    const personalData = { mayAccess: vi.fn().mockResolvedValue(mayAccess) };
    const userAccounts = {
        getEmployeeByAccountId: vi.fn().mockResolvedValue({ id: AUTHOR_ID, companyId: COMPANY_ID }),
    };
    const payrollEntries = { applySalaryVersion: vi.fn() };
    const service = new SalaryService(
        repository as unknown as SalaryRepository,
        personalData as unknown as EmployeePersonalDataService,
        userAccounts as unknown as UserAccountService,
        payrollEntries as unknown as PayrollEntryService,
    );

    return { service, repository, personalData, payrollEntries, tx };
}

afterEach(() => {
    vi.useRealTimers();
});

describe("SalaryService.create", () => {
    it("adds a version and re-rates open payroll rows from its date until the next one", async () => {
        const { service, repository, payrollEntries, tx } = makeService({
            active: [version("v1", "2026-10-01"), version("v3", "2027-01-01")],
        });

        const salary = await service.create(actor, EMPLOYEE_ID, {
            amount: 32000.5,
            currency: "UAH",
            effectiveFrom: date("2026-11-16"),
        });

        expect(salary).toMatchObject({ amount: 32000.5, effectiveFrom: "2026-11-16" });
        expect(repository.create).toHaveBeenCalledWith(
            {
                companyId: COMPANY_ID,
                employeeId: EMPLOYEE_ID,
                createdById: AUTHOR_ID,
                amount: 32000.5,
                currency: "UAH",
                effectiveFrom: date("2026-11-16"),
            },
            tx,
        );
        expect(repository.lockOpenPayrollsFrom).toHaveBeenCalledWith(
            COMPANY_ID,
            date("2026-11-16"),
            tx,
        );
        expect(payrollEntries.applySalaryVersion).toHaveBeenCalledWith(
            COMPANY_ID,
            EMPLOYEE_ID,
            date("2026-11-16"),
            date("2027-01-01"),
            tx,
        );
    });

    it("applies from today in Kyiv by default, open-ended without a later version", async () => {
        vi.useFakeTimers();
        // 22:30 UTC on Nov 30 is already Dec 1 in Kyiv.
        vi.setSystemTime(new Date("2026-11-30T22:30:00.000Z"));
        const { service, payrollEntries, tx } = makeService();

        await service.create(actor, EMPLOYEE_ID, { amount: 1, currency: "UAH" });

        expect(payrollEntries.applySalaryVersion).toHaveBeenCalledWith(
            COMPANY_ID,
            EMPLOYEE_ID,
            date("2026-12-01"),
            null,
            tx,
        );
    });

    it("refuses a second active version on the same date: it must be replaced", async () => {
        const { service, repository } = makeService();

        await expect(
            service.create(actor, EMPLOYEE_ID, {
                amount: 1,
                currency: "UAH",
                effectiveFrom: date("2026-10-01"),
            }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: SALARY_MESSAGES.DATE_TAKEN,
        });
        expect(repository.create).not.toHaveBeenCalled();
    });

    it("refuses a date before the end of the latest closed month", async () => {
        const { service, repository, payrollEntries } = makeService({
            closedUntil: date("2026-12-01"),
        });

        await expect(
            service.create(actor, EMPLOYEE_ID, {
                amount: 1,
                currency: "UAH",
                effectiveFrom: date("2026-11-30"),
            }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: SALARY_MESSAGES.PERIOD_CLOSED,
        });
        expect(repository.create).not.toHaveBeenCalled();
        expect(payrollEntries.applySalaryVersion).not.toHaveBeenCalled();

        await expect(
            service.create(actor, EMPLOYEE_ID, {
                amount: 1,
                currency: "UAH",
                effectiveFrom: date("2026-12-01"),
            }),
        ).resolves.toMatchObject({ effectiveFrom: "2026-12-01" });
    });

    it("lets the currency change only from the 1st", async () => {
        const { service, repository } = makeService();

        await expect(
            service.create(actor, EMPLOYEE_ID, {
                amount: 1,
                currency: "USD",
                effectiveFrom: date("2026-11-16"),
            }),
        ).rejects.toMatchObject({
            status: HttpStatus.UNPROCESSABLE_ENTITY,
            message: SALARY_MESSAGES.CURRENCY_NOT_FROM_FIRST,
        });
        expect(repository.create).not.toHaveBeenCalled();

        await expect(
            service.create(actor, EMPLOYEE_ID, {
                amount: 1,
                currency: "USD",
                effectiveFrom: date("2026-11-01"),
            }),
        ).resolves.toMatchObject({ currency: "USD" });
    });

    it("refuses a version mid-month whose next version switches currency", async () => {
        const { service } = makeService({
            active: [version("v1", "2026-10-01", "USD"), version("v2", "2026-12-01", "UAH")],
        });

        // USD from Nov 16 to Dec 1 is fine: the switch to UAH stays on Dec 1.
        await expect(
            service.create(actor, EMPLOYEE_ID, {
                amount: 1,
                currency: "USD",
                effectiveFrom: date("2026-11-16"),
            }),
        ).resolves.toBeDefined();
        // UAH from Nov 16 would switch the currency mid-month.
        await expect(
            service.create(actor, EMPLOYEE_ID, {
                amount: 1,
                currency: "UAH",
                effectiveFrom: date("2026-11-16"),
            }),
        ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });
    });

    it("answers 404 without salary edit access and changes nothing", async () => {
        const { service, repository, personalData } = makeService({ mayAccess: false });

        await expect(
            service.create({ ...actor, role: "MANAGER" }, EMPLOYEE_ID, {
                amount: 1,
                currency: "UAH",
            }),
        ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
        expect(personalData.mayAccess).toHaveBeenCalledWith(
            { ...actor, role: "MANAGER" },
            { id: EMPLOYEE_ID, companyId: COMPANY_ID },
            "salary",
            "edit",
        );
        expect(repository.transaction).not.toHaveBeenCalled();
    });

    it("answers 404 for an employee outside the company", async () => {
        const { service, repository } = makeService();
        repository.findEmployee.mockResolvedValueOnce(null);

        await expect(
            service.create(actor, EMPLOYEE_ID, { amount: 1, currency: "UAH" }),
        ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
    });
});

describe("SalaryService.replace", () => {
    it("supersedes the version and adds the fixed one on the same date", async () => {
        const { service, repository, payrollEntries, tx } = makeService({
            active: [version("v1", "2026-10-01"), version("v2", "2026-11-16")],
        });

        const salary = await service.replace(actor, EMPLOYEE_ID, "v2", {
            amount: 31000,
            currency: "UAH",
        });

        expect(salary).toMatchObject({ amount: 31000, effectiveFrom: "2026-11-16" });
        expect(repository.supersede).toHaveBeenCalledWith(COMPANY_ID, "v2", AUTHOR_ID, tx);
        expect(payrollEntries.applySalaryVersion).toHaveBeenCalledWith(
            COMPANY_ID,
            EMPLOYEE_ID,
            date("2026-11-16"),
            null,
            tx,
        );
    });

    it("may change the currency of a version that starts on the 1st", async () => {
        const { service } = makeService({
            active: [version("v1", "2026-10-01"), version("v2", "2026-11-01")],
        });

        await expect(
            service.replace(actor, EMPLOYEE_ID, "v2", { amount: 1000, currency: "USD" }),
        ).resolves.toMatchObject({ currency: "USD" });
    });

    it("refuses a version already replaced, also when a concurrent replace wins", async () => {
        const replaced = { ...version("v1", "2026-10-01"), supersededAt: date("2026-11-02") };
        const { service, repository } = makeService({ active: [replaced] });

        await expect(
            service.replace(actor, EMPLOYEE_ID, "v1", { amount: 1, currency: "UAH" }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: SALARY_MESSAGES.ALREADY_REPLACED,
        });

        const second = makeService();
        second.repository.supersede.mockResolvedValueOnce(false);
        await expect(
            second.service.replace(actor, EMPLOYEE_ID, "v1", { amount: 1, currency: "UAH" }),
        ).rejects.toMatchObject({ status: HttpStatus.CONFLICT });
        expect(second.repository.create).not.toHaveBeenCalled();
        expect(repository.create).not.toHaveBeenCalled();
    });

    it("refuses to fix a version inside a closed month", async () => {
        const { service, repository } = makeService({ closedUntil: date("2026-11-01") });

        await expect(
            service.replace(actor, EMPLOYEE_ID, "v1", { amount: 1, currency: "UAH" }),
        ).rejects.toMatchObject({ message: SALARY_MESSAGES.PERIOD_CLOSED });
        expect(repository.create).not.toHaveBeenCalled();
    });

    it("answers 404 for an unknown version", async () => {
        const { service } = makeService();

        await expect(
            service.replace(actor, EMPLOYEE_ID, "missing", { amount: 1, currency: "UAH" }),
        ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
    });
});

describe("SalaryService.list", () => {
    it("returns the history with plain dates and numeric amounts to those who may view", async () => {
        const { service, personalData } = makeService();

        await expect(service.list(actor, EMPLOYEE_ID)).resolves.toEqual([
            expect.objectContaining({ id: "v1", amount: 30000, effectiveFrom: "2026-10-01" }),
        ]);
        expect(personalData.mayAccess).toHaveBeenCalledWith(
            actor,
            { id: EMPLOYEE_ID, companyId: COMPANY_ID },
            "salary",
            "view",
        );
    });
});
