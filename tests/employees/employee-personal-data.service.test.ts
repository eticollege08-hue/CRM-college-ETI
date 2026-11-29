import { describe, expect, it, vi } from "vitest";

import {
    EmployeePersonalDataService,
    salaryScopeWhere,
} from "../../src/modules/employees/employee-personal-data.service.js";

import type { Role } from "@prisma/client";
import type { HierarchyService } from "../../src/modules/hierarchy/hierarchy.service.js";
import type { UserAccountService } from "../../src/modules/user-accounts/user-account.service.js";

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const accountId = "550e8400-e29b-41d4-a716-446655440010";
const viewerEmployeeId = "550e8400-e29b-41d4-a716-446655440011";
const targetId = "550e8400-e29b-41d4-a716-446655440012";

const actor = (role: Role) => ({ userId: accountId, role, companyId });
const employee = {
    id: targetId,
    companyId,
    fullName: "Olena Kovalenko",
    compensation: { salary: { toString: () => "4200.50" }, currency: "USD" },
};

function setup({ directManager = false, ownEmployeeId = viewerEmployeeId } = {}) {
    const hierarchy = { isManager: vi.fn().mockResolvedValue(directManager) };
    const userAccounts = {
        getEmployeeByAccountId: vi.fn().mockResolvedValue({ id: ownEmployeeId, companyId }),
    };
    const service = new EmployeePersonalDataService(
        hierarchy as unknown as HierarchyService,
        userAccounts as unknown as UserAccountService,
    );
    return { service, hierarchy, userAccounts };
}

describe("EmployeePersonalDataService", () => {
    it("returns salary for OWNER without hierarchy lookups", async () => {
        const { service, hierarchy, userAccounts } = setup();

        await expect(service.serialize(employee, actor("OWNER"))).resolves.toMatchObject({
            salary: 4200.5,
            currency: "USD",
        });
        expect(userAccounts.getEmployeeByAccountId).not.toHaveBeenCalled();
        expect(hierarchy.isManager).not.toHaveBeenCalled();
    });

    it("returns salary for HR without hierarchy lookups", async () => {
        const { service, hierarchy } = setup();

        await expect(service.serialize(employee, actor("HR"))).resolves.toMatchObject({
            salary: 4200.5,
        });
        expect(hierarchy.isManager).not.toHaveBeenCalled();
    });

    it.each<Role>(["WORKER", "RECRUITER", "MANAGER"])(
        "shows %s their own salary without a hierarchy lookup",
        async (role) => {
            const { service, hierarchy } = setup({ ownEmployeeId: targetId });

            await expect(service.serialize(employee, actor(role))).resolves.toMatchObject({
                salary: 4200.5,
                currency: "USD",
            });
            expect(hierarchy.isManager).not.toHaveBeenCalled();
        },
    );

    it.each<Role>(["WORKER", "MANAGER"])("does not let %s edit their own salary", async (role) => {
        const { service } = setup({ ownEmployeeId: targetId });

        await expect(service.mayAccess(actor(role), employee, "salary", "edit")).resolves.toBe(
            false,
        );
    });

    it("hides salary when the account's employee belongs to another company", async () => {
        const { service, userAccounts } = setup({ ownEmployeeId: targetId });
        userAccounts.getEmployeeByAccountId.mockResolvedValue({
            id: targetId,
            companyId: "other",
        });

        await expect(service.mayAccess(actor("WORKER"), employee, "salary", "view")).resolves.toBe(
            false,
        );
    });

    it("hides salary of another company's employee even from OWNER", async () => {
        const { service } = setup();

        await expect(
            service.mayAccess(
                actor("OWNER"),
                { id: targetId, companyId: "other" },
                "salary",
                "view",
            ),
        ).resolves.toBe(false);
    });

    describe("getSalaryViewScope", () => {
        it.each<Role>(["OWNER", "HR"])("gives %s the whole company", async (role) => {
            const { service, userAccounts } = setup();

            await expect(service.getSalaryViewScope(actor(role))).resolves.toEqual({ all: true });
            expect(userAccounts.getEmployeeByAccountId).not.toHaveBeenCalled();
        });

        it("gives a MANAGER themselves plus direct subordinates", async () => {
            const { service } = setup();

            await expect(service.getSalaryViewScope(actor("MANAGER"))).resolves.toEqual({
                all: false,
                employeeId: viewerEmployeeId,
                includeSubordinates: true,
            });
        });

        it.each<Role>(["WORKER", "RECRUITER"])("gives %s only themselves", async (role) => {
            const { service } = setup();

            await expect(service.getSalaryViewScope(actor(role))).resolves.toEqual({
                all: false,
                employeeId: viewerEmployeeId,
                includeSubordinates: false,
            });
        });

        it("gives nothing without an employee in the JWT company", async () => {
            const { service, userAccounts } = setup();
            userAccounts.getEmployeeByAccountId.mockResolvedValue(null);

            await expect(service.getSalaryViewScope(actor("WORKER"))).resolves.toBeNull();
        });
    });

    describe("salaryScopeWhere", () => {
        it("adds no filter for company-wide access", () => {
            expect(salaryScopeWhere({ all: true })).toEqual({});
        });

        it("limits to the viewer only", () => {
            expect(
                salaryScopeWhere({ all: false, employeeId: "me", includeSubordinates: false }),
            ).toEqual({ id: "me" });
        });

        it("adds direct subordinates through a Hierarchy row", () => {
            expect(
                salaryScopeWhere({ all: false, employeeId: "me", includeSubordinates: true }),
            ).toEqual({
                OR: [{ id: "me" }, { managers: { some: { employeeId: "me" } } }],
            });
        });
    });

    it("lets the direct manager view and edit salary", async () => {
        const { service, hierarchy } = setup({ directManager: true });

        await expect(service.serialize(employee, actor("MANAGER"))).resolves.toMatchObject({
            salary: 4200.5,
        });
        await expect(service.mayAccess(actor("MANAGER"), employee, "salary", "edit")).resolves.toBe(
            true,
        );
        expect(hierarchy.isManager).toHaveBeenCalledWith(targetId, viewerEmployeeId, companyId);
    });

    it("does not let a higher-level manager edit salary", async () => {
        const { service } = setup({ directManager: false });

        await expect(service.mayAccess(actor("MANAGER"), employee, "salary", "edit")).resolves.toBe(
            false,
        );
    });

    it.each<Role>(["WORKER", "RECRUITER"])("does not let %s edit salary", async (role) => {
        const { service } = setup({ directManager: true });

        await expect(service.mayAccess(actor(role), employee, "salary", "edit")).resolves.toBe(
            false,
        );
    });

    it("omits salary completely for a higher-level manager", async () => {
        const { service } = setup({ directManager: false });

        const result = await service.serialize(employee, actor("MANAGER"));

        expect(result).not.toHaveProperty("salary");
        expect(result).not.toHaveProperty("currency");
        expect(result).not.toHaveProperty("compensation");
    });

    it.each<Role>(["WORKER", "RECRUITER"])("omits salary for %s", async (role) => {
        const { service } = setup();

        const result = await service.serialize(employee, actor(role));

        expect(result).not.toHaveProperty("salary");
        expect(result).not.toHaveProperty("currency");
        expect(result).not.toHaveProperty("compensation");
    });
});
