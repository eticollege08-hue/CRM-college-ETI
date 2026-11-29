import { describe, expect, it, vi } from "vitest";

import { EMPLOYEE_MESSAGES } from "../../src/modules/employees/employee.constants.js";
import { EmployeeService } from "../../src/modules/employees/employee.service.js";

import type { Role } from "@prisma/client";
import type { EmployeeRepository } from "../../src/modules/employees/employee.repository.js";
import type { Prisma } from "@prisma/client";
import type { EmployeePersonalDataService } from "../../src/modules/employees/employee-personal-data.service.js";
import type { HierarchyService } from "../../src/modules/hierarchy/hierarchy.service.js";
import type { PayrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import type { UserAccountService } from "../../src/modules/user-accounts/user-account.service.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const otherCompanyId = "550e8400-e29b-41d4-a716-4466554400c2";
const accountId = "550e8400-e29b-41d4-a716-446655440010";
const managerEmployeeId = "550e8400-e29b-41d4-a716-446655440001";
const targetId = "550e8400-e29b-41d4-a716-446655440002";
const data = { position: "Developer" };

const employee = (id: string, employeeCompanyId = companyId) => ({
    id,
    companyId: employeeCompanyId,
    fullName: null,
    imageId: null,
    level: null,
    position: null,
    phoneNumber: null,
    slack: null,
    telegram: null,
    viber: null,
    whatsapp: null,
    discord: null,
});

const actor = (role: Role) => ({ userId: accountId, role, companyId });

function setup({
    target = employee(targetId),
    actorEmployee = employee(managerEmployeeId),
    isManager = true,
}: {
    target?: ReturnType<typeof employee> | null;
    actorEmployee?: ReturnType<typeof employee> | null;
    isManager?: boolean;
} = {}) {
    const repository = {
        getById: vi.fn().mockResolvedValue(target),
        getWithCompensation: vi.fn().mockResolvedValue(target),
        update: vi.fn().mockResolvedValue(target),
    };
    const hierarchy = { isManager: vi.fn().mockResolvedValue(isManager) };
    const userAccounts = { getEmployeeByAccountId: vi.fn().mockResolvedValue(actorEmployee) };
    const service = new EmployeeService(
        repository as unknown as EmployeeRepository,
        hierarchy as unknown as HierarchyService,
        userAccounts as unknown as UserAccountService,
    );

    return { service, repository, hierarchy, userAccounts };
}

describe("EmployeeService.update", () => {
    it("lets a manager update a direct subordinate", async () => {
        const { service, repository, hierarchy, userAccounts } = setup();

        await service.update(targetId, actor("MANAGER"), data);

        expect(userAccounts.getEmployeeByAccountId).toHaveBeenCalledWith(accountId);
        expect(hierarchy.isManager).toHaveBeenCalledWith(targetId, managerEmployeeId, companyId);
        expect(repository.update).toHaveBeenCalledWith(targetId, companyId, data);
    });

    it("rejects a manager updating an employee who is not a direct subordinate", async () => {
        const { service, repository } = setup({ isManager: false });

        await expect(service.update(targetId, actor("MANAGER"), data)).rejects.toMatchObject({
            status: 404,
            message: EMPLOYEE_MESSAGES.NOT_FOUND,
        });
        expect(repository.update).not.toHaveBeenCalled();
    });

    it("rejects a manager whose account has no employee in the company", async () => {
        const { service, repository, hierarchy } = setup({
            actorEmployee: employee(managerEmployeeId, otherCompanyId),
        });

        await expect(service.update(targetId, actor("MANAGER"), data)).rejects.toMatchObject({
            status: 404,
        });
        expect(hierarchy.isManager).not.toHaveBeenCalled();
        expect(repository.update).not.toHaveBeenCalled();
    });

    it("rejects a manager whose account has no employee", async () => {
        const { service, repository } = setup({ actorEmployee: null });

        await expect(service.update(targetId, actor("MANAGER"), data)).rejects.toMatchObject({
            status: 404,
        });
        expect(repository.update).not.toHaveBeenCalled();
    });

    it.each<Role>(["OWNER", "HR"])(
        "lets %s update any employee in the company without a hierarchy check",
        async (role) => {
            const { service, repository, hierarchy, userAccounts } = setup({ isManager: false });

            await service.update(targetId, actor(role), data);

            expect(userAccounts.getEmployeeByAccountId).not.toHaveBeenCalled();
            expect(hierarchy.isManager).not.toHaveBeenCalled();
            expect(repository.update).toHaveBeenCalledWith(targetId, companyId, data);
        },
    );

    it.each<Role>(["MANAGER", "OWNER"])(
        "returns 404 to %s when the employee is missing in the company",
        async (role) => {
            const { service, repository, hierarchy } = setup({ target: null });

            await expect(service.update(targetId, actor(role), data)).rejects.toMatchObject({
                status: 404,
                message: EMPLOYEE_MESSAGES.NOT_FOUND,
            });
            expect(repository.getById).toHaveBeenCalledWith(targetId, companyId, undefined);
            expect(hierarchy.isManager).not.toHaveBeenCalled();
            expect(repository.update).not.toHaveBeenCalled();
        },
    );
});

describe("EmployeeService.updateSalary", () => {
    const tx = {} as Prisma.TransactionClient;
    const compensation = { salary: { toString: () => "32000" }, currency: "UAH" };

    function salarySetup(mayEdit = true) {
        const repository = {
            getById: vi.fn().mockResolvedValue(employee(targetId)),
            transaction: vi.fn((operation: (client: Prisma.TransactionClient) => unknown) =>
                operation(tx),
            ),
            upsertCompensation: vi.fn().mockResolvedValue(compensation),
        };
        const personalData = { mayAccess: vi.fn().mockResolvedValue(mayEdit) };
        const payrollEntries = { applySalaryChange: vi.fn() };
        const service = new EmployeeService(
            repository as unknown as EmployeeRepository,
            { isManager: vi.fn() } as unknown as HierarchyService,
            { getEmployeeByAccountId: vi.fn() } as unknown as UserAccountService,
            personalData as unknown as EmployeePersonalDataService,
            payrollEntries as unknown as PayrollEntryService,
        );

        return { service, repository, payrollEntries };
    }

    it("stores the salary and re-rates open payroll entries in one transaction", async () => {
        const { service, repository, payrollEntries } = salarySetup();

        await expect(
            service.updateSalary(targetId, actor("HR"), { salary: 32000, currency: "UAH" }),
        ).resolves.toBe(compensation);

        expect(repository.transaction).toHaveBeenCalledTimes(1);
        expect(repository.upsertCompensation).toHaveBeenCalledWith(
            targetId,
            companyId,
            32000,
            "UAH",
            tx,
        );
        expect(payrollEntries.applySalaryChange).toHaveBeenCalledWith(
            companyId,
            targetId,
            { salary: compensation.salary, currency: "UAH" },
            tx,
        );
    });

    it("changes nothing when the actor may not edit salaries", async () => {
        const { service, repository, payrollEntries } = salarySetup(false);

        await expect(
            service.updateSalary(targetId, actor("MANAGER"), { salary: 32000 }),
        ).rejects.toMatchObject({ message: EMPLOYEE_MESSAGES.NOT_FOUND });
        expect(repository.transaction).not.toHaveBeenCalled();
        expect(payrollEntries.applySalaryChange).not.toHaveBeenCalled();
    });
});
