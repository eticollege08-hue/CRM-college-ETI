import { Role } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import prisma from "../../src/config/prisma.config.js";
import {
    MOCK_SEED_ACCOUNTS,
    MOCK_SEED_COMPANY_NAME,
    MOCK_SEED_ESTIMATES,
    MOCK_SEED_PROJECTS,
    MOCK_SEED_SECOND_COMPANY_NAME,
} from "../../src/config/seed.config.js";
import { hierarchyService } from "../../src/modules/hierarchy/hierarchy.service.js";
import { userAccountService } from "../../src/modules/user-accounts/user-account.service.js";
import { seedMockAccounts } from "../../src/scripts/auth-seed.script.js";
import { hashPassword } from "../../src/utils/password.util.js";

vi.mock("#modules/notifications/notifications.service.js", () => ({
    notificationsService: { notify: vi.fn() },
}));
vi.mock("#config/prisma.config.js", () => {
    const client: Record<string, unknown> = {
        $transaction: vi.fn((operation: (tx: unknown) => unknown) => operation(client)),
        $disconnect: vi.fn(),
        projectLink: { createMany: vi.fn() },
        employeeProject: { createMany: vi.fn() },
        employeeSalary: { findFirst: vi.fn(), create: vi.fn() },
        employee: {
            findUnique: vi.fn(),
            findUniqueOrThrow: vi.fn(async () => ({ hireDate: new Date("2026-12-01") })),
            update: vi.fn(),
        },
        userAccount: { findUnique: vi.fn(), update: vi.fn() },
        project: {
            findFirst: vi.fn(),
            findMany: vi.fn(),
            create: vi.fn(async () => ({ id: "project-id" })),
        },
        estimate: { findFirst: vi.fn(), create: vi.fn() },
        projectEstimate: { createMany: vi.fn() },
    };
    return { default: client };
});
vi.mock("#modules/hierarchy/hierarchy.service.js", () => ({
    hierarchyService: { getAll: vi.fn(), create: vi.fn() },
}));
vi.mock("#modules/user-accounts/user-account.service.js", () => ({
    userAccountService: { getByEmail: vi.fn(), createSeedAccount: vi.fn() },
}));
vi.mock("#utils/password.util.js", () => ({ hashPassword: vi.fn() }));

type SeedAccountRow = NonNullable<Awaited<ReturnType<typeof userAccountService.getByEmail>>>;
type SeedRelationship = {
    id: string;
    employeeId: string;
    subordinateId: string;
    companyId: string;
};

const accounts = new Map<string, SeedAccountRow>();
const relationships: SeedRelationship[] = [];

function makeAccount(
    email: string,
    passwordHash: string,
    roleKey: SeedAccountRow["roleKey"],
    companyName: string,
): SeedAccountRow {
    return {
        id: `account-${email}`,
        employeeId: `employee-${email}`,
        companyId: `company-${companyName}`,
        email,
        passwordHash,
        roleKey,
        isActive: true,
        lastLoginAt: null,
        emailNotificationsEnabled: false,
        company: { deletedAt: null },
    };
}

function emptyEmployee(overrides: Record<string, unknown> = {}) {
    return {
        fullName: null,
        position: null,
        phoneNumber: null,
        slack: null,
        telegram: null,
        viber: null,
        whatsapp: null,
        discord: null,
        experience: null,
        certifications: [],
        ...overrides,
    };
}

describe("seedMockAccounts", () => {
    beforeEach(() => {
        vi.stubEnv("NODE_ENV", "development");
        accounts.clear();
        relationships.length = 0;
        vi.mocked(userAccountService.getByEmail).mockImplementation(async (email) => {
            return accounts.get(email) ?? null;
        });
        vi.mocked(userAccountService.createSeedAccount).mockImplementation(
            async (data, _name, companyName) => {
                const account = makeAccount(
                    data.email,
                    data.passwordHash,
                    data.roleKey,
                    companyName,
                );
                accounts.set(data.email, account);
                return account;
            },
        );
        vi.mocked(hierarchyService.getAll).mockImplementation(async (companyId) => {
            return relationships.filter((relationship) => relationship.companyId === companyId);
        });
        vi.mocked(hierarchyService.create).mockImplementation(async (data, companyId) => {
            const relationship = {
                id: `hierarchy-${relationships.length + 1}`,
                companyId,
                ...data,
            };
            relationships.push(relationship);
            return relationship;
        });
        vi.mocked(hashPassword).mockResolvedValue("bcrypt-hash");
        vi.mocked(prisma.project.findMany).mockImplementation((async (args: {
            where: { companyId: string; title: { in: string[] } };
        }) =>
            args.where.title.in.map((title) => ({
                id: `project-${args.where.companyId}-${title}`,
            }))) as unknown as typeof prisma.project.findMany);
        vi.mocked(prisma.estimate.create).mockImplementation((async (args: {
            data: { name: string };
        }) => ({ id: `estimate-${args.data.name}` })) as unknown as typeof prisma.estimate.create);
        vi.mocked(prisma.employee.findUnique).mockImplementation((async () =>
            emptyEmployee()) as unknown as typeof prisma.employee.findUnique);
        vi.mocked(prisma.userAccount.findUnique).mockImplementation(
            (async (args: { where: { email: string } }) =>
                accounts.get(args.where.email) ??
                null) as unknown as typeof prisma.userAccount.findUnique,
        );
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("creates each configured account and its hierarchy links", async () => {
        await seedMockAccounts();

        expect(userAccountService.createSeedAccount).toHaveBeenCalledTimes(
            MOCK_SEED_ACCOUNTS.length,
        );
        expect(hierarchyService.create).toHaveBeenCalledTimes(38);
        for (const account of MOCK_SEED_ACCOUNTS) {
            expect(userAccountService.createSeedAccount).toHaveBeenCalledWith(
                { email: account.email, passwordHash: "bcrypt-hash", roleKey: account.roleKey },
                account.name,
                account.companyName,
            );
        }
    });

    it("seeds twenty employees with a single owner in each company", () => {
        const companies = new Set(MOCK_SEED_ACCOUNTS.map((account) => account.companyName));
        const emails = new Set(MOCK_SEED_ACCOUNTS.map((account) => account.email));

        expect(companies).toEqual(new Set([MOCK_SEED_COMPANY_NAME, MOCK_SEED_SECOND_COMPANY_NAME]));
        expect(emails.size).toBe(40);
        for (const company of companies) {
            const companyAccounts = MOCK_SEED_ACCOUNTS.filter(
                (account) => account.companyName === company,
            );
            expect(companyAccounts).toHaveLength(20);
            const roleCounts = new Map<string, number>();
            for (const account of companyAccounts) {
                roleCounts.set(account.roleKey, (roleCounts.get(account.roleKey) ?? 0) + 1);
            }
            expect(Object.fromEntries(roleCounts)).toEqual({
                [Role.OWNER]: 1,
                [Role.MANAGER]: 7,
                [Role.RECRUITER]: 4,
                [Role.HR]: 4,
                [Role.WORKER]: 4,
            });
        }
        expect(MOCK_SEED_ACCOUNTS.filter((account) => account.managerEmail)).toHaveLength(38);
        expect(
            MOCK_SEED_ACCOUNTS.filter(
                (account) =>
                    account.managerEmail &&
                    MOCK_SEED_ACCOUNTS.find((manager) => manager.email === account.managerEmail)
                        ?.companyName !== account.companyName,
            ),
        ).toHaveLength(0);
    });

    it("creates a salary version from the hire date for each seeded employee without one", async () => {
        vi.mocked(prisma.employeeSalary.findFirst).mockImplementation((async (args: {
            where: { employeeId: string };
        }) =>
            args.where.employeeId === accounts.get("example1@example.com")?.employeeId
                ? { id: "existing-salary" }
                : null) as never);

        await seedMockAccounts();

        expect(prisma.employeeSalary.create).toHaveBeenCalledTimes(MOCK_SEED_ACCOUNTS.length - 1);
        expect(prisma.employeeSalary.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                amount: 6000,
                currency: "USD",
                effectiveFrom: new Date("2026-12-01"),
            }),
        });
        expect(prisma.employeeSalary.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ amount: 2500 }),
        });
    });

    it("creates mock projects with owner, team and links, and skips ones that already exist", async () => {
        vi.mocked(prisma.project.create).mockResolvedValue({ id: "project-id" } as never);

        await seedMockAccounts();

        expect(prisma.project.create).toHaveBeenCalledTimes(MOCK_SEED_PROJECTS.length);
        expect(prisma.project.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                title: "CRM Platform",
                companyId: "company-Default company",
                ownerId: "employee-example1@example.com",
                budget: "15000.00",
                deadline: new Date("2027-03-31T00:00:00.000Z"),
            }),
        });
        expect(prisma.project.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                title: "Office Relocation",
                budget: null,
                deadline: null,
            }),
        });
        expect(prisma.projectLink.createMany).toHaveBeenCalledWith({
            data: [
                {
                    projectId: "project-id",
                    companyId: "company-Default company",
                    url: "https://github.com/example/crm",
                    sortOrder: 0,
                },
                {
                    projectId: "project-id",
                    companyId: "company-Default company",
                    url: "https://example.com/crm-roadmap",
                    sortOrder: 1,
                },
            ],
        });
        expect(prisma.employeeProject.createMany).toHaveBeenCalledWith({
            data: [
                {
                    projectId: "project-id",
                    employeeId: "employee-example2@example.com",
                    companyId: "company-Default company",
                },
                {
                    projectId: "project-id",
                    employeeId: "employee-example3@example.com",
                    companyId: "company-Default company",
                },
                {
                    projectId: "project-id",
                    employeeId: "employee-example5@example.com",
                    companyId: "company-Default company",
                },
            ],
        });

        vi.mocked(prisma.project.create).mockClear();
        vi.mocked(prisma.project.findFirst).mockResolvedValue({ id: "existing" } as never);
        await seedMockAccounts();
        expect(prisma.project.create).not.toHaveBeenCalled();
        vi.mocked(prisma.project.findFirst).mockReset();
    });

    it("creates mock estimates enabled only in their configured projects", async () => {
        await seedMockAccounts();

        expect(prisma.estimate.create).toHaveBeenCalledTimes(MOCK_SEED_ESTIMATES.length);
        expect(prisma.estimate.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                name: "Calendar integration",
                createdBy: "account-example1@example.com",
                companyId: "company-Default company",
                currency: "USD",
            }),
        });
        expect(prisma.projectEstimate.createMany).toHaveBeenCalledWith({
            data: [
                {
                    projectId: "project-company-Default company-CRM Platform",
                    estimateId: "estimate-Calendar integration",
                    companyId: "company-Default company",
                },
                {
                    projectId: "project-company-Default company-Office Relocation",
                    estimateId: "estimate-Calendar integration",
                    companyId: "company-Default company",
                },
            ],
        });
        // Estimates without projects stay disabled everywhere, so no status rows are written.
        const withProjects = MOCK_SEED_ESTIMATES.filter(
            (estimate) => estimate.enabledInProjects.length > 0,
        );
        expect(prisma.projectEstimate.createMany).toHaveBeenCalledTimes(withProjects.length);
        expect(MOCK_SEED_ESTIMATES.some((e) => e.enabledInProjects.length === 0)).toBe(true);
    });

    it("leaves existing estimates and their project statuses untouched on reruns", async () => {
        vi.mocked(prisma.estimate.findFirst).mockResolvedValue({ id: "existing" } as never);

        await seedMockAccounts();

        expect(prisma.estimate.create).not.toHaveBeenCalled();
        expect(prisma.projectEstimate.createMany).not.toHaveBeenCalled();
        vi.mocked(prisma.estimate.findFirst).mockReset();
    });

    it("keeps every mock estimate inside its creator's company projects", () => {
        for (const estimate of MOCK_SEED_ESTIMATES) {
            const creator = MOCK_SEED_ACCOUNTS.find(
                (account) => account.email === estimate.createdByEmail,
            );
            expect(creator).toBeDefined();
            for (const title of estimate.enabledInProjects) {
                const project = MOCK_SEED_PROJECTS.find((item) => item.title === title);
                const owner = MOCK_SEED_ACCOUNTS.find(
                    (account) => account.email === project?.ownerEmail,
                );
                expect(owner?.companyName).toBe(creator?.companyName);
            }
        }
    });

    it("does not change existing credentials or add duplicate hierarchy links on reruns", async () => {
        await seedMockAccounts();
        const firstAccount = accounts.get("example6@example.com");

        await seedMockAccounts();

        expect(userAccountService.createSeedAccount).toHaveBeenCalledTimes(
            MOCK_SEED_ACCOUNTS.length,
        );
        expect(hierarchyService.create).toHaveBeenCalledTimes(38);
        expect(accounts.get("example6@example.com")).toBe(firstAccount);
        expect(hashPassword).toHaveBeenCalledTimes(MOCK_SEED_ACCOUNTS.length);
        expect(
            relationships.filter(
                (relationship) => relationship.companyId === "company-Default company",
            ),
        ).toHaveLength(19);
        expect(
            relationships.filter(
                (relationship) => relationship.companyId === "company-Second company",
            ),
        ).toHaveLength(19);
    });

    it("skips accounts that already exist without changing their credentials", async () => {
        const existingConfig = MOCK_SEED_ACCOUNTS.find(
            (account) => account.email === "example6@example.com",
        );
        if (!existingConfig) throw new Error("Expected the second company owner seed account.");
        const existing = makeAccount(
            existingConfig.email,
            "existing-password-hash",
            existingConfig.roleKey,
            existingConfig.companyName,
        );
        accounts.set(existingConfig.email, existing);

        await seedMockAccounts();

        expect(userAccountService.createSeedAccount).toHaveBeenCalledTimes(
            MOCK_SEED_ACCOUNTS.length - 1,
        );
        expect(accounts.get(existingConfig.email)?.passwordHash).toBe("existing-password-hash");
    });

    it("gives every account a position matching its name and filled contacts", () => {
        const positions: Record<string, string> = {
            "Senior Manager": "Senior Project Manager",
            Owner: "Chief Executive Officer",
            Manager: "Project Manager",
            Recruiter: "Recruiter",
            HR: "HR Specialist",
            Worker: "Software Engineer",
        };
        for (const account of MOCK_SEED_ACCOUNTS) {
            const word = Object.keys(positions).find((key) => account.name.includes(key));
            expect(word).toBeDefined();
            expect(account.profile.position).toBe(positions[word ?? ""]);
            expect(account.profile.phoneNumber).toMatch(/^\+380 67 555 \d{2} \d{2}$/);
            for (const field of ["slack", "telegram", "viber", "whatsapp", "discord"] as const)
                expect(account.profile[field]).not.toBe("");
            expect(account.profile.experience).toBeGreaterThan(0);
            expect(account.profile.certifications.length).toBeGreaterThan(0);
        }
        expect(new Set(MOCK_SEED_ACCOUNTS.map((account) => account.profile.phoneNumber)).size).toBe(
            MOCK_SEED_ACCOUNTS.length,
        );
    });

    it("fills only empty profile fields of seeded employees", async () => {
        const owner = MOCK_SEED_ACCOUNTS[0];
        vi.mocked(prisma.employee.findUnique).mockImplementation((async (args: {
            where: { id: string };
        }) =>
            args.where.id === `employee-${owner.email}`
                ? emptyEmployee({ fullName: owner.name, position: "Founder", slack: "@me" })
                : emptyEmployee()) as unknown as typeof prisma.employee.findUnique);

        await seedMockAccounts();

        expect(prisma.employee.update).toHaveBeenCalledWith({
            where: { id: `employee-${owner.email}` },
            data: {
                phoneNumber: owner.profile.phoneNumber,
                telegram: owner.profile.telegram,
                viber: owner.profile.viber,
                whatsapp: owner.profile.whatsapp,
                discord: owner.profile.discord,
                experience: owner.profile.experience,
                certifications: owner.profile.certifications,
            },
        });
        expect(prisma.userAccount.update).not.toHaveBeenCalled();
    });

    it("turns an extra owner from an earlier seed into the configured role and name", async () => {
        const lead = MOCK_SEED_ACCOUNTS.find(
            (account) => account.name === "Example Senior Manager 2",
        );
        if (!lead) throw new Error("missing seed account");
        accounts.set(lead.email, makeAccount(lead.email, "old-hash", Role.OWNER, lead.companyName));
        vi.mocked(prisma.employee.findUnique).mockImplementation((async (args: {
            where: { id: string };
        }) =>
            args.where.id === `employee-${lead.email}`
                ? emptyEmployee({ fullName: "Example Owner 2", position: "Owner" })
                : emptyEmployee()) as unknown as typeof prisma.employee.findUnique);

        await seedMockAccounts();

        expect(prisma.userAccount.update).toHaveBeenCalledExactlyOnceWith({
            where: { id: `account-${lead.email}` },
            data: { roleKey: Role.MANAGER },
        });
        expect(prisma.employee.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: `employee-${lead.email}` },
                data: expect.objectContaining({
                    fullName: "Example Senior Manager 2",
                    position: "Senior Project Manager",
                }),
            }),
        );
        expect(accounts.get(lead.email)?.passwordHash).toBe("old-hash");
    });

    it("refuses to run outside development", async () => {
        vi.stubEnv("NODE_ENV", "production");

        await expect(seedMockAccounts()).rejects.toThrow(
            "Mock account seed is allowed only in development.",
        );
        expect(userAccountService.createSeedAccount).not.toHaveBeenCalled();
    });
});
