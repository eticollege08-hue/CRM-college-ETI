import "dotenv/config";
import { pathToFileURL } from "node:url";

import { Role } from "@prisma/client";

import { notificationsService } from "#modules/notifications/notifications.service.js";
import prisma from "#config/prisma.config.js";
import {
    MOCK_SEED_ACCOUNTS,
    MOCK_SEED_ESTIMATES,
    MOCK_SEED_PROJECTS,
} from "#config/seed.config.js";
import { hierarchyService } from "#modules/hierarchy/hierarchy.service.js";
import { leaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";
import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { hashPassword } from "#utils/password.util.js";

import { seedTimeTypes } from "./time-types-seed.script.js";

import type { Prisma } from "@prisma/client";
import type { MockSeedAccount } from "#config/seed.config.js";

// Monthly salaries for local checks; they are written only when an employee has no salary version yet.
const SEED_SALARY_BY_ROLE: Record<Role, number> = {
    [Role.OWNER]: 6000,
    [Role.MANAGER]: 4500,
    [Role.HR]: 3500,
    [Role.RECRUITER]: 3200,
    [Role.WORKER]: 2500,
};

const isBlank = (value: string | null) => value === null || value.trim() === "";

/*
 * Fills only empty profile fields, so manual edits survive reruns. The role is the exception:
 * earlier seeds created several owners per company, so a seed account whose role differs from
 * the config takes the configured role and name (credentials are never touched).
 */
async function syncSeedProfile(config: MockSeedAccount, employeeId: string) {
    const [employee, account] = await Promise.all([
        prisma.employee.findUnique({ where: { id: employeeId } }),
        prisma.userAccount.findUnique({ where: { email: config.email } }),
    ]);
    if (!employee || !account) return;

    const roleChanged = account.roleKey !== config.roleKey;
    if (roleChanged) {
        await prisma.userAccount.update({
            where: { id: account.id },
            data: { roleKey: config.roleKey },
        });
    }

    const { profile } = config;
    const textFields = [
        "position",
        "phoneNumber",
        "slack",
        "telegram",
        "viber",
        "whatsapp",
        "discord",
    ] as const;
    const data: Prisma.EmployeeUpdateInput = {};
    if (roleChanged) {
        data.fullName = config.name;
        data.position = profile.position;
    }
    for (const field of textFields) if (isBlank(employee[field])) data[field] = profile[field];
    if (employee.experience === null) data.experience = profile.experience;
    if (employee.certifications.length === 0) data.certifications = profile.certifications;
    if (Object.keys(data).length > 0)
        await prisma.employee.update({ where: { id: employeeId }, data });
}

export async function seedMockAccounts() {
    if (process.env.NODE_ENV !== "development") {
        throw new Error("Mock account seed is allowed only in development.");
    }

    const accountsByEmail = new Map<
        string,
        { accountId: string; employeeId: string; companyId: string }
    >();
    const companyIdsByName = new Map<string, string>();

    for (const config of MOCK_SEED_ACCOUNTS) {
        let account: { id: string; employeeId: string; companyId: string } | null =
            await userAccountService.getByEmail(config.email);
        if (!account) {
            const passwordHash = await hashPassword(config.password);
            account = await userAccountService.createSeedAccount(
                { email: config.email, passwordHash, roleKey: config.roleKey },
                config.name,
                config.companyName,
            );
        }

        const existingCompanyId = companyIdsByName.get(config.companyName);
        if (existingCompanyId && existingCompanyId !== account.companyId) {
            throw new Error("Seed accounts for a company must belong to the same tenant.");
        }
        const recipient = {
            companyId: account.companyId,
            recipientAccountIds: [account.id],
            type: "system.message" as const,
            payload: {},
        };
        await notificationsService.notify({
            ...recipient,
            deduplicationKey: "demo-welcome",
            title: "Welcome to your CRM inbox",
            body: "Your personal notifications will appear here.",
        });
        await notificationsService.notify({
            ...recipient,
            deduplicationKey: "demo-profile",
            title: "Profile available",
            body: "You can view your employee profile.",
            targetPath: "/profile",
            readAt: new Date(),
        });
        companyIdsByName.set(config.companyName, account.companyId);
        accountsByEmail.set(config.email, {
            accountId: account.id,
            employeeId: account.employeeId,
            companyId: account.companyId,
        });
    }

    for (const config of MOCK_SEED_ACCOUNTS) {
        const account = accountsByEmail.get(config.email);
        if (!account) continue;
        await syncSeedProfile(config, account.employeeId);

        const existing = await prisma.employeeSalary.findFirst({
            where: { employeeId: account.employeeId },
            select: { id: true },
        });
        if (existing) continue;

        const employee = await prisma.employee.findUniqueOrThrow({
            where: { id: account.employeeId },
            select: { hireDate: true },
        });
        // Applies from the hire date, so every payroll month of the employee has a rate.
        await prisma.employeeSalary.create({
            data: {
                employeeId: account.employeeId,
                companyId: account.companyId,
                amount: SEED_SALARY_BY_ROLE[config.roleKey],
                currency: "USD",
                effectiveFrom: employee.hireDate,
            },
        });
    }

    for (const config of MOCK_SEED_PROJECTS) {
        const owner = accountsByEmail.get(config.ownerEmail);
        const members = config.teamEmails
            .map((email) => accountsByEmail.get(email))
            .filter(
                (member): member is NonNullable<typeof member> =>
                    member !== undefined && member.companyId === owner?.companyId,
            );
        if (!owner || members.length !== config.teamEmails.length) {
            throw new Error("Seed project references must stay within the same tenant.");
        }

        const existing = await prisma.project.findFirst({
            where: { companyId: owner.companyId, title: config.title },
            select: { id: true },
        });
        if (existing) continue;

        await prisma.$transaction(async (tx) => {
            const project = await tx.project.create({
                data: {
                    title: config.title,
                    description: config.description,
                    companyId: owner.companyId,
                    ownerId: owner.employeeId,
                    budget: config.budget,
                    deadline: config.deadline ? new Date(`${config.deadline}T00:00:00.000Z`) : null,
                },
            });
            if (config.links.length) {
                await tx.projectLink.createMany({
                    data: config.links.map((url, sortOrder) => ({
                        projectId: project.id,
                        companyId: owner.companyId,
                        url,
                        sortOrder,
                    })),
                });
            }
            await tx.employeeProject.createMany({
                data: members.map((member) => ({
                    projectId: project.id,
                    employeeId: member.employeeId,
                    companyId: owner.companyId,
                })),
            });
        });
    }

    /*
     * An existing estimate (same company and name) is left untouched, so statuses switched by
     * hand survive reruns. A new one is enabled only in its configured projects.
     */
    for (const config of MOCK_SEED_ESTIMATES) {
        const creator = accountsByEmail.get(config.createdByEmail);
        if (!creator) throw new Error("Seed estimate creator must be a seed account.");

        const existing = await prisma.estimate.findFirst({
            where: { companyId: creator.companyId, name: config.name, deletedAt: null },
            select: { id: true },
        });
        if (existing) continue;

        const projects = await prisma.project.findMany({
            where: { companyId: creator.companyId, title: { in: config.enabledInProjects } },
            select: { id: true },
        });
        if (projects.length !== config.enabledInProjects.length) {
            throw new Error("Seed estimate projects must belong to the creator's company.");
        }

        await prisma.$transaction(async (tx) => {
            const estimate = await tx.estimate.create({
                data: {
                    name: config.name,
                    description: config.description,
                    timeMin: config.timeMin,
                    timeMax: config.timeMax,
                    paymentMin: config.paymentMin,
                    paymentMax: config.paymentMax,
                    currency: config.currency,
                    createdBy: creator.accountId,
                    companyId: creator.companyId,
                },
            });
            if (projects.length) {
                await tx.projectEstimate.createMany({
                    data: projects.map((project) => ({
                        projectId: project.id,
                        estimateId: estimate.id,
                        companyId: creator.companyId,
                    })),
                });
            }
        });
    }

    const relationshipsByCompany = new Map<
        string,
        Array<{ managerId: string; subordinateId: string }>
    >();
    for (const config of MOCK_SEED_ACCOUNTS) {
        if (!config.managerEmail) continue;

        const manager = accountsByEmail.get(config.managerEmail);
        const subordinate = accountsByEmail.get(config.email);
        if (!manager || !subordinate || manager.companyId !== subordinate.companyId) {
            throw new Error("Seed hierarchy references must stay within the same tenant.");
        }

        const relationships = relationshipsByCompany.get(subordinate.companyId) ?? [];
        relationships.push({
            managerId: manager.employeeId,
            subordinateId: subordinate.employeeId,
        });
        relationshipsByCompany.set(subordinate.companyId, relationships);
    }

    for (const [companyId, relationships] of relationshipsByCompany) {
        const existing = await hierarchyService.getAll(companyId);
        const existingPairs = new Set(
            existing.map(({ employeeId, subordinateId }) => `${employeeId}:${subordinateId}`),
        );
        const existingSubordinates = new Set(existing.map(({ subordinateId }) => subordinateId));

        for (const relationship of relationships) {
            const pair = `${relationship.managerId}:${relationship.subordinateId}`;
            if (existingPairs.has(pair) || existingSubordinates.has(relationship.subordinateId))
                continue;

            await hierarchyService.create(
                {
                    employeeId: relationship.managerId,
                    subordinateId: relationship.subordinateId,
                },
                companyId,
            );
            existingPairs.add(pair);
            existingSubordinates.add(relationship.subordinateId);
        }
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    seedMockAccounts()
        .then(() => seedTimeTypes())
        // Seeded employees get their leave balances and initial grants.
        .then(() => leaveBalanceService.processAll())
        .then(() => {
            console.log("Seed completed.");
        })
        .catch(() => {
            console.error("Seed failed. Check development environment and database availability.");
            process.exitCode = 1;
        })
        .finally(async () => {
            await prisma.$disconnect();
        });
}
