import { hierarchyService } from "#modules/hierarchy/hierarchy.service.js";
import { userAccountService } from "#modules/user-accounts/user-account.service.js";

import type { Prisma } from "@prisma/client";
import type { JWT } from "#types/common.types.js";
import type { HierarchyService } from "#modules/hierarchy/hierarchy.service.js";
import type { UserAccountService } from "#modules/user-accounts/user-account.service.js";

export type ProtectedEmployeeField = "salary";
export type ProtectedFieldAction = "view" | "edit";

type Actor = Pick<JWT, "userId" | "role" | "companyId">;

// Who an actor may see salary-derived data of: everyone in the company, or themselves plus
// (for a MANAGER) direct subordinates. null means nobody.
export type SalaryViewScope =
    { all: true } | { all: false; employeeId: string; includeSubordinates: boolean };

// Prisma filter equivalent of mayAccess(..., "view") for lists that must paginate correctly.
export function salaryScopeWhere(scope: SalaryViewScope): Prisma.EmployeeWhereInput {
    if (scope.all) return {};
    if (!scope.includeSubordinates) return { id: scope.employeeId };

    return {
        OR: [
            { id: scope.employeeId },
            // Same pair hierarchyService.isManager looks up: a direct Hierarchy row.
            { managers: { some: { employeeId: scope.employeeId } } },
        ],
    };
}

type EmployeeWithCompensation = {
    id: string;
    companyId: string;
    compensation?: { salary: { toString(): string } | null; currency: string | null } | null;
};

export class EmployeePersonalDataService {
    constructor(
        private readonly hierarchy: HierarchyService = hierarchyService,
        private readonly userAccounts: UserAccountService = userAccountService,
    ) {}

    // OWNER/HR: anyone in the company. A direct MANAGER: view and edit subordinates.
    // Every employee may view (not edit) their own salary.
    async mayAccess(
        actor: Actor,
        employee: Pick<EmployeeWithCompensation, "id" | "companyId">,
        field: ProtectedEmployeeField,
        action: ProtectedFieldAction,
    ) {
        if (field !== "salary" || employee.companyId !== actor.companyId) return false;
        if (actor.role === "OWNER" || actor.role === "HR") return true;

        const actorEmployee = await this.getActorEmployee(actor);
        if (!actorEmployee) return false;
        if (actorEmployee.id === employee.id) return action === "view";
        if (actor.role !== "MANAGER") return false;

        return await this.hierarchy.isManager(employee.id, actorEmployee.id, actor.companyId);
    }

    async getSalaryViewScope(actor: Actor): Promise<SalaryViewScope | null> {
        if (actor.role === "OWNER" || actor.role === "HR") return { all: true };

        const actorEmployee = await this.getActorEmployee(actor);
        if (!actorEmployee) return null;

        return {
            all: false,
            employeeId: actorEmployee.id,
            includeSubordinates: actor.role === "MANAGER",
        };
    }

    private async getActorEmployee(actor: Actor) {
        const employee = await this.userAccounts.getEmployeeByAccountId(actor.userId);
        if (!employee || employee.companyId !== actor.companyId) return null;

        return employee;
    }

    async serialize<T extends EmployeeWithCompensation>(
        employee: T,
        actor: Pick<JWT, "userId" | "role" | "companyId">,
    ) {
        const publicEmployee = { ...employee };
        delete publicEmployee.compensation;
        if (!(await this.mayAccess(actor, employee, "salary", "view")) || !employee.compensation) {
            return publicEmployee;
        }
        return {
            ...publicEmployee,
            salary:
                employee.compensation.salary === null
                    ? null
                    : Number(employee.compensation.salary.toString()),
            currency: employee.compensation.currency,
        };
    }

    async serializeMany<T extends EmployeeWithCompensation>(
        employees: T[],
        actor: Pick<JWT, "userId" | "role" | "companyId">,
    ) {
        return await Promise.all(employees.map((employee) => this.serialize(employee, actor)));
    }
}

export const employeePersonalDataService = new EmployeePersonalDataService();
