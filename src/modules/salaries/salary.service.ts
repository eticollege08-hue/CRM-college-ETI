import { HttpStatus } from "#constants/http-status.constants.js";
import { employeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { ApiError } from "#utils/error.util.js";
import { dateToDb, todayLocal } from "#utils/leave-accrual.util.js";

import { SALARY_MESSAGES } from "./salary.constants.js";
import { salaryRepository } from "./salary.repository.js";

import type { Currency, Prisma } from "@prisma/client";
import type { EmployeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import type { PayrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import type { UserAccountService } from "#modules/user-accounts/user-account.service.js";
import type { JWT } from "#types/common.types.js";
import type { SalaryRecord, SalaryRepository } from "./salary.repository.js";
import type { SalaryCreateInput, SalaryReplaceInput } from "./salary.types.js";

type Actor = Pick<JWT, "userId" | "role" | "companyId">;
type Tx = Prisma.TransactionClient;
type NewVersion = { amount: number; currency: Currency; effectiveFrom: Date };

function notFound(): never {
    throw new ApiError(HttpStatus.NOT_FOUND, SALARY_MESSAGES.NOT_FOUND);
}

function toDateString(value: Date) {
    return value.toISOString().slice(0, 10);
}

export function serializeSalary(salary: SalaryRecord) {
    return {
        ...salary,
        amount: Number(salary.amount.toString()),
        effectiveFrom: toDateString(salary.effectiveFrom),
    };
}

// A currency may only switch on the 1st, so every payroll month has one currency. Both edges
// of the new version count: the switch into it and the switch to the version after it.
export function assertCurrencyEdges(
    version: NewVersion,
    previous: Pick<SalaryRecord, "currency"> | undefined,
    next: Pick<SalaryRecord, "currency" | "effectiveFrom"> | undefined,
) {
    const switchesIn = previous !== undefined && previous.currency !== version.currency;
    const switchesOut = next !== undefined && next.currency !== version.currency;
    if (
        (switchesIn && version.effectiveFrom.getUTCDate() !== 1) ||
        (switchesOut && next.effectiveFrom.getUTCDate() !== 1)
    ) {
        throw new ApiError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            SALARY_MESSAGES.CURRENCY_NOT_FROM_FIRST,
        );
    }
}

export class SalaryService {
    constructor(
        private readonly repository: SalaryRepository = salaryRepository,
        private readonly personalData: EmployeePersonalDataService = employeePersonalDataService,
        private readonly userAccounts: UserAccountService = userAccountService,
        private readonly payrollEntries: PayrollEntryService = payrollEntryService,
    ) {}

    async list(actor: Actor, employeeId: string) {
        await this.assertAccess(actor, employeeId, "view");
        const salaries = await this.repository.listByEmployee(actor.companyId, employeeId);

        return salaries.map(serializeSalary);
    }

    async create(actor: Actor, employeeId: string, data: SalaryCreateInput) {
        const authorId = await this.assertAccess(actor, employeeId, "edit");
        const version = {
            amount: data.amount,
            currency: data.currency,
            effectiveFrom: data.effectiveFrom ?? dateToDb(todayLocal()),
        };

        const salary = await this.repository.transaction(async (tx) => {
            const active = await this.repository.listActive(actor.companyId, employeeId, tx);
            if (
                active.some(
                    ({ effectiveFrom }) =>
                        effectiveFrom.getTime() === version.effectiveFrom.getTime(),
                )
            ) {
                throw new ApiError(HttpStatus.CONFLICT, SALARY_MESSAGES.DATE_TAKEN);
            }

            return await this.write(actor.companyId, employeeId, authorId, version, active, tx);
        });

        return serializeSalary(salary);
    }

    // Fixes a mistake: the old version is kept as superseded (who and when) and the new one
    // applies from the same date.
    async replace(actor: Actor, employeeId: string, id: string, data: SalaryReplaceInput) {
        const authorId = await this.assertAccess(actor, employeeId, "edit");

        const salary = await this.repository.transaction(async (tx) => {
            const old = await this.repository.findById(actor.companyId, employeeId, id, tx);
            if (!old) notFound();
            if (old.supersededAt) {
                throw new ApiError(HttpStatus.CONFLICT, SALARY_MESSAGES.ALREADY_REPLACED);
            }

            const version = { ...data, effectiveFrom: old.effectiveFrom };
            const active = (
                await this.repository.listActive(actor.companyId, employeeId, tx)
            ).filter((salary) => salary.id !== old.id);
            if (!(await this.repository.supersede(actor.companyId, old.id, authorId, tx))) {
                throw new ApiError(HttpStatus.CONFLICT, SALARY_MESSAGES.ALREADY_REPLACED);
            }

            return await this.write(actor.companyId, employeeId, authorId, version, active, tx);
        });

        return serializeSalary(salary);
    }

    /* HELPERS */

    // Writes the version and re-rates open payroll rows from its date until the next version.
    // `active` are the other active versions of the employee, oldest first.
    private async write(
        companyId: string,
        employeeId: string,
        authorId: string,
        version: NewVersion,
        active: SalaryRecord[],
        tx: Tx,
    ) {
        const previous = active
            .filter(({ effectiveFrom }) => effectiveFrom < version.effectiveFrom)
            .at(-1);
        const next = active.find(({ effectiveFrom }) => effectiveFrom > version.effectiveFrom);
        assertCurrencyEdges(version, previous, next);
        await this.assertNotClosed(companyId, version.effectiveFrom, tx);

        const salary = await this.repository.create(
            { companyId, employeeId, createdById: authorId, ...version },
            tx,
        );
        await this.payrollEntries.applySalaryVersion(
            companyId,
            employeeId,
            version.effectiveFrom,
            next?.effectiveFrom ?? null,
            tx,
        );

        return salary;
    }

    // Closed and paid months are final: no version may start before the end of the latest one.
    private async assertNotClosed(companyId: string, effectiveFrom: Date, tx: Tx) {
        await this.repository.lockOpenPayrollsFrom(companyId, effectiveFrom, tx);
        const closedUntil = await this.repository.lastClosedPeriodEnd(companyId, tx);
        if (closedUntil && effectiveFrom < closedUntil) {
            throw new ApiError(HttpStatus.CONFLICT, SALARY_MESSAGES.PERIOD_CLOSED);
        }
    }

    // Returns the actor's employee id, recorded as the author. No access is the same 404 as a
    // missing employee.
    private async assertAccess(actor: Actor, employeeId: string, action: "view" | "edit") {
        const employee = await this.repository.findEmployee(actor.companyId, employeeId);
        if (!employee || !(await this.personalData.mayAccess(actor, employee, "salary", action))) {
            notFound();
        }
        const author = await this.userAccounts.getEmployeeByAccountId(actor.userId);
        if (!author || author.companyId !== actor.companyId) notFound();

        return author.id;
    }
}

export const salaryService = new SalaryService();
