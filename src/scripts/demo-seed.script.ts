import "dotenv/config";
import { pathToFileURL } from "node:url";

import { Temporal } from "@js-temporal/polyfill";

import prisma from "#config/prisma.config.js";
import { MOCK_SEED_ACCOUNTS } from "#config/seed.config.js";
import { aboutUsService } from "#modules/about-us/about-us.service.js";
import { employeeService } from "#modules/employees/employee.service.js";
import { estimateService } from "#modules/estimates/estimate.service.js";
import { eventService } from "#modules/events/event.service.js";
import { financialAdjustmentService } from "#modules/financial-adjustments/financial-adjustment.service.js";
import { leaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";
import { leaveRequestService } from "#modules/leave-requests/leave-request.service.js";
import { notificationsService } from "#modules/notifications/notifications.service.js";
import { paymentService } from "#modules/payments/payment.service.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { payrollService } from "#modules/payrolls/payroll.service.js";
import { projectTimeTypeService } from "#modules/project-time-types/project-time-type.service.js";
import { projectsService } from "#modules/projects/projects.service.js";
import { roomsService } from "#modules/rooms/rooms.service.js";
import { salaryService } from "#modules/salaries/salary.service.js";
import { teamsService } from "#modules/teams/teams.service.js";
import { timeTypeService } from "#modules/time-types/time-type.service.js";
import { workDayService } from "#modules/work-days/work-day.service.js";
import { ApiError } from "#utils/error.util.js";
import { dateToDb, todayLocal } from "#utils/leave-accrual.util.js";

import type { Currency, Role } from "@prisma/client";

/*
 * Bulk demo data for manual testing on top of `npm run db:seed`. Everything goes through the
 * domain services, so it obeys the same rules as the API. Development only, applied once.
 */

type Actor = { userId: string; role: Role; companyId: string };
type Person = {
    id: string;
    actor: Actor;
    managerId: string | null;
    hireDate: Temporal.PlainDate;
    currency: Currency;
    baseSalary: number;
};
type ProjectRef = { id: string; types: Record<WorkCode, string> };
type WorkCode = "work" | "overtime_work";

const DEMO_EMAIL_DOMAIN = "example.com";
const HISTORY_MONTHS = 4;
const EXTRA_EMPLOYEES_PER_COMPANY = 20;
const PROJECTS_PER_COMPANY = 8;
const DEMO_BILLING_TYPES = ["HOURLY", "MONTHLY", "FIXED", "NON_BILLABLE"] as const;

const FIRST_NAMES = [
    "Olena",
    "Andrii",
    "Iryna",
    "Taras",
    "Sofiia",
    "Maksym",
    "Daryna",
    "Yurii",
    "Nazar",
    "Kateryna",
    "Bohdana",
    "Ostap",
    "Marta",
    "Roman",
    "Yana",
    "Denys",
    "Alina",
    "Pavlo",
    "Viktoriia",
    "Ihor",
];
const LAST_NAMES = [
    "Kovalenko",
    "Shevchenko",
    "Bondarenko",
    "Tkachenko",
    "Kravchenko",
    "Melnyk",
    "Boiko",
    "Marchenko",
    "Lysenko",
    "Rudenko",
    "Savchenko",
    "Petrenko",
    "Moroz",
    "Hryshchenko",
    "Pavlenko",
    "Klymenko",
    "Vasylenko",
    "Zakharchenko",
    "Honchar",
    "Sydorenko",
];
const PROJECT_TITLES = [
    "Mobile App",
    "Data Warehouse",
    "Billing Revamp",
    "Support Desk",
    "Marketing Site",
    "Recruiting Portal",
    "Internal Wiki",
    "Analytics Dashboard",
];
const TEAM_NAMES = ["Backend", "Frontend", "Design", "People Ops", "Quality"];
const COMMENTS = [
    "Feature work",
    "Code review",
    "Bug fixing",
    "Planning and estimation",
    "Client call",
    "Documentation",
    "Release preparation",
    "Testing",
];

// Small deterministic generator: reruns on a fresh database give the same data.
function createRandom(seed: number) {
    let state = seed >>> 0;

    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

        return state / 2 ** 32;
    };
}

const random = createRandom(20261208);
const stats: Record<string, number> = {};

function count(key: string, amount = 1) {
    stats[key] = (stats[key] ?? 0) + amount;
}

function pick<T>(items: readonly T[]): T {
    return items[Math.floor(random() * items.length)];
}

function money(value: number) {
    return Math.round(value * 100) / 100;
}

// A business rule may legitimately refuse a random combination; anything else is a real failure.
async function attempt<T>(what: string, operation: () => Promise<T>): Promise<T | null> {
    try {
        return await operation();
    } catch (error: unknown) {
        if (!(error instanceof ApiError)) throw error;
        count(`skipped ${what}: ${error.message}`);

        return null;
    }
}

function firstMonday(month: Temporal.PlainDate, week: number) {
    const first = month.with({ day: 1 });

    return first.add({ days: ((8 - first.dayOfWeek) % 7) + week * 7 });
}

export function reviewerOf(person: Person, people: Person[]): Person {
    // A manager's days are reviewed by the manager (or their own manager).
    if (person.actor.role === "MANAGER") return person;
    const others = people.filter((other) => other.id !== person.id);
    const direct = others.find((other) => other.id === person.managerId);
    if (direct && ["OWNER", "HR", "MANAGER"].includes(direct.actor.role)) return direct;
    const fallback = others.find((other) => ["OWNER", "HR"].includes(other.actor.role));
    if (!fallback) throw new Error("No reviewer is available for demo work days.");

    return fallback;
}

async function loadPeople(companyId: string): Promise<Person[]> {
    const rows = await prisma.employee.findMany({
        where: { companyId, deletedAt: null, userAccount: { isActive: true } },
        include: {
            userAccount: true,
            managers: { select: { employeeId: true } },
            salaries: { where: { supersededAt: null }, orderBy: { effectiveFrom: "desc" } },
        },
        orderBy: { userAccount: { email: "asc" } },
    });

    return rows.flatMap((row) =>
        row.userAccount
            ? [
                  {
                      id: row.id,
                      actor: {
                          userId: row.userAccount.id,
                          role: row.userAccount.roleKey,
                          companyId,
                      },
                      managerId: row.managers[0]?.employeeId ?? null,
                      hireDate: Temporal.PlainDate.from(row.hireDate.toISOString().slice(0, 10)),
                      currency: row.salaries[0]?.currency ?? "USD",
                      baseSalary: Number(row.salaries[0]?.amount ?? 3000),
                  },
              ]
            : [],
    );
}

/* STEPS */

async function configureLeavePolicies(companyId: string) {
    const types = await timeTypeService.getAll(companyId);
    const policies = {
        paid_time_off: {
            initialGrant: 5,
            accrualAmount: 2,
            accrualInterval: 1,
            accrualUnit: "MONTH" as const,
        },
        personal_leave: {
            initialGrant: 3,
            accrualAmount: 3,
            accrualInterval: 1,
            accrualUnit: "YEAR" as const,
        },
        paid_day_off: {
            accrualAmount: 1,
            accrualInterval: 3,
            accrualUnit: "MONTH" as const,
            allowNegativeBalance: true,
        },
        // The company's own yearly limits for types without a balance; CRM sets none itself.
        paid_sick_leave: { yearlyLimit: 15 },
        unpaid_sick_leave: { yearlyLimit: 10 },
        unpaid_leave: { yearlyLimit: 10 },
        unpaid_day_off: { yearlyLimit: 8 },
    };
    for (const [codeName, policy] of Object.entries(policies)) {
        const type = types.find((item) => item.codeName === codeName);
        if (type) await timeTypeService.updateLeavePolicy(companyId, type.id, policy);
    }
}

// Moves the seed accounts' hire dates into the past, which also starts their leave accrual.
async function backdateHireDates(owner: Person, people: Person[], today: Temporal.PlainDate) {
    for (const [index, person] of people.entries()) {
        const hireDate = today.subtract({ months: 8 + (index % 14) }).with({ day: 1 });
        await employeeService.update(person.id, owner.actor, { hireDate: dateToDb(hireDate) });
    }
}

async function createEmployees(
    owner: Person,
    people: Person[],
    companyIndex: number,
    today: Temporal.PlainDate,
) {
    const managers = people.filter((person) => person.actor.role === "MANAGER");
    for (let index = 0; index < EXTRA_EMPLOYEES_PER_COMPANY; index++) {
        const number = companyIndex * EXTRA_EMPLOYEES_PER_COMPANY + index + 1;
        const role: Role =
            index < 2 ? "MANAGER" : index < 4 ? "HR" : index < 6 ? "RECRUITER" : "WORKER";
        const currency: Currency = index % 7 === 0 ? "EUR" : index % 4 === 0 ? "UAH" : "USD";
        // The last three joined recently, in the middle of a month.
        const hireDate =
            index >= EXTRA_EMPLOYEES_PER_COMPANY - 3
                ? today.subtract({ months: index - 16 }).with({ day: 12 })
                : today.subtract({ months: 6 + (index % 18) }).with({ day: 1 });
        const base = (role === "WORKER" ? 2200 : 3300) + index * 75;
        const lastName = LAST_NAMES[(index + companyIndex * 7) % LAST_NAMES.length];
        await employeeService.create(owner.actor, {
            email: `demo${number}@${DEMO_EMAIL_DOMAIN}`,
            // The same local development password as the seed accounts.
            password: MOCK_SEED_ACCOUNTS[0].password,
            role,
            fullName: `${FIRST_NAMES[index % FIRST_NAMES.length]} ${lastName}`,
            position: role === "WORKER" ? pick(["Developer", "Designer", "QA Engineer"]) : role,
            phoneNumber: `+380 50 000 ${String(number).padStart(4, "0")}`,
            experience: index % 9,
            managerId: managers[index % managers.length]?.id,
            salary: currency === "UAH" ? base * 40 : base,
            currency,
            hireDate: hireDate.toString(),
        });
        count("employees");
    }
}

// Salary history: a lower first version, raises for some, one mid-month raise and a correction.
async function addSalaryHistory(
    owner: Person,
    people: Person[],
    seedAccounts: Set<string>,
    month: Temporal.PlainDate,
) {
    for (const [index, person] of people.entries()) {
        const add = async (effectiveFrom: Temporal.PlainDate, factor: number) => {
            const salary = await attempt("salary version", () =>
                salaryService.create(owner.actor, person.id, {
                    amount: money(person.baseSalary * factor),
                    currency: person.currency,
                    effectiveFrom: dateToDb(effectiveFrom),
                }),
            );
            if (salary) count("salary versions");

            return salary;
        };
        // New employees already have a first version from their hire date.
        if (seedAccounts.has(person.id)) await add(person.hireDate, 0.85);
        if (index % 3 === 0 && seedAccounts.has(person.id)) {
            await add(month.subtract({ months: 2 }), 0.92);
        }
        if (index % 7 === 0 && seedAccounts.has(person.id)) {
            const raise = await add(month.subtract({ months: 1 }).with({ day: 16 }), 0.97);
            if (raise && index % 14 === 0) {
                await salaryService.replace(owner.actor, person.id, raise.id, {
                    amount: money(person.baseSalary * 0.98),
                    currency: person.currency,
                });
                count("salary corrections");
            }
        }
    }
}

async function createProjects(
    companyId: string,
    people: Person[],
    month: Temporal.PlainDate,
): Promise<Map<string, ProjectRef[]>> {
    const managers = people.filter((person) => person.actor.role === "MANAGER");
    for (let index = 0; index < PROJECTS_PER_COMPANY; index++) {
        const members = people.filter(
            (_, position) =>
                position % PROJECTS_PER_COMPANY === index ||
                (position + 3) % PROJECTS_PER_COMPANY === index,
        );
        await projectsService.create(
            {
                title: PROJECT_TITLES[index],
                description: `Demo project: ${PROJECT_TITLES[index].toLowerCase()}.`,
                ownerId: managers[index % managers.length].id,
                budget: `${5000 + index * 2500}.00`,
                deadline: month.add({ months: 2 + index }).toString(),
                links: [`https://example.com/projects/${index + 1}`],
                teamIds: members.map((member) => member.id),
                currency: index % 4 === 3 ? "EUR" : "USD",
                billingType: DEMO_BILLING_TYPES[index % DEMO_BILLING_TYPES.length],
                // Demo time is logged on every project, so all of them stay active.
                status: "ACTIVE",
                isPrivate: index === PROJECTS_PER_COMPANY - 1,
                clientName: `Demo Client ${String.fromCharCode(65 + (index % 5))}`,
                clientContact: `client${(index % 5) + 1}@example.com`,
            },
            companyId,
        );
        count("projects");
    }

    const types = await timeTypeService.getAll(companyId);
    const projects = await prisma.project.findMany({
        where: { companyId },
        include: { memberships: { select: { employeeId: true } } },
        orderBy: { title: "asc" },
    });
    const byEmployee = new Map<string, ProjectRef[]>();
    for (const [index, project] of projects.entries()) {
        const ids = {} as Record<WorkCode, string>;
        // Projects made through projectsService already carry copies of the company rates;
        // seed projects created before the time types do not.
        const projectTypes = await projectTimeTypeService.getAll(companyId, project.id);
        for (const codeName of ["work", "overtime_work"] as const) {
            const type = types.find((item) => item.codeName === codeName);
            if (!type) throw new Error("Run npm run db:seed before the demo seed.");
            const multiplier = codeName === "overtime_work" && index % 2 === 0 ? 1.5 : undefined;
            let rate = projectTypes.find((item) => item.timeTypeId === type.id);
            if (!rate) {
                rate = await projectTimeTypeService.create(companyId, project.id, {
                    timeTypeId: type.id,
                    ...(multiplier === undefined ? {} : { multiplier }),
                });
            } else if (multiplier !== undefined && rate.multiplier !== multiplier) {
                rate = await projectTimeTypeService.updateMultiplier(
                    companyId,
                    project.id,
                    rate.id,
                    {
                        multiplier,
                    },
                );
            }
            ids[codeName] = rate.id;
        }
        const memberIds = new Set(project.memberships.map((member) => member.employeeId));
        if (project.ownerId) memberIds.add(project.ownerId);
        for (const employeeId of memberIds) {
            byEmployee.set(employeeId, [
                ...(byEmployee.get(employeeId) ?? []),
                { id: project.id, types: ids },
            ]);
        }
    }

    // Anyone left without a project joins the first one, so everybody can log time.
    const first = projects[0];
    for (const person of people) {
        if (byEmployee.has(person.id)) continue;
        await prisma.employeeProject.create({
            data: { companyId, projectId: first.id, employeeId: person.id },
        });
        const shared = [...byEmployee.values()].flat().find((ref) => ref.id === first.id);
        if (shared) byEmployee.set(person.id, [shared]);
    }

    return byEmployee;
}

// Changes one project's overtime multiplier between months, so history keeps the old one.
async function raiseOvertime(companyId: string, byEmployee: Map<string, ProjectRef[]>) {
    const project = [...byEmployee.values()][0]?.[0];
    if (!project) return;
    const updated = await projectTimeTypeService.updateMultiplier(
        companyId,
        project.id,
        project.types.overtime_work,
        { multiplier: 2.5 },
    );
    const previous = project.types.overtime_work;
    for (const refs of byEmployee.values()) {
        for (const ref of refs) {
            if (ref.types.overtime_work === previous) ref.types.overtime_work = updated.id;
        }
    }
}

async function createLeave(
    companyId: string,
    people: Person[],
    month: Temporal.PlainDate,
    today: Temporal.PlainDate,
) {
    const types = await timeTypeService.getAll(companyId);
    const typeId = (codeName: string) => {
        const type = types.find((item) => item.codeName === codeName);
        if (!type) throw new Error("Run npm run db:seed before the demo seed.");

        return type.id;
    };
    const owner = people.find((person) => person.actor.role === "OWNER");

    type Plan = {
        start: Temporal.PlainDate;
        days: number;
        code: string;
        outcome: "approve" | "reject" | "pending" | "cancel";
    };
    for (const [index, person] of people.entries()) {
        // The first Monday at least two weeks ahead, so these requests have not started.
        const soon = today.add({ days: 14 });
        const future = soon.add({ days: (8 - soon.dayOfWeek) % 7 });
        const plans: Plan[] = [
            {
                start: firstMonday(month.subtract({ months: 4 - (index % 4) }), index % 3),
                days: 2 + (index % 4),
                code: "paid_time_off",
                outcome: "approve",
            },
        ];
        if (index % 2 === 0) {
            plans.push({
                start: firstMonday(month.subtract({ months: 1 }), 3),
                days: 1 + (index % 2),
                code: pick(["paid_sick_leave", "unpaid_sick_leave", "paid_day_off"]),
                outcome: "approve",
            });
        }
        if (index % 6 === 1) {
            plans.push({
                start: firstMonday(month.subtract({ months: 2 }), 3),
                days: 3,
                code: "unpaid_leave",
                outcome: "reject",
            });
        }
        plans.push({
            start: future.add({ days: (index % 3) * 7 }),
            days: 1 + (index % 5),
            code: pick([
                "paid_time_off",
                "personal_leave",
                "paid_day_off",
                "unpaid_day_off",
                "paid_sick_leave",
            ]),
            outcome: (["pending", "approve", "pending", "cancel", "reject"] as const)[index % 5],
        });

        const manager = people.find((other) => other.id === person.managerId);
        const reviewer = manager ?? (owner && owner.id !== person.id ? owner : null);
        for (const plan of plans) {
            if (Temporal.PlainDate.compare(plan.start, person.hireDate) < 0) continue;
            // A pending paid request blocks closing its month, so past requests are only made
            // when someone can review them.
            const past = Temporal.PlainDate.compare(plan.start, today) < 0;
            if (past && !reviewer) continue;
            const request = await attempt("leave request", () =>
                leaveRequestService.create(person.actor, {
                    timeTypeId: typeId(plan.code),
                    startDate: plan.start.toString(),
                    endDate: plan.start.add({ days: plan.days - 1 }).toString(),
                    comment: "Demo request",
                }),
            );
            if (!request) continue;
            count("leave requests");
            if (!reviewer || plan.outcome === "pending") continue;
            if (plan.outcome === "reject") {
                await leaveRequestService.reject(reviewer.actor, request.id, {
                    rejectionReason: "The team is short-handed on these dates.",
                });
                continue;
            }
            const approved = await attempt("leave approval", () =>
                leaveRequestService.approve(reviewer.actor, request.id),
            );
            // A past request whose approval was refused is withdrawn instead of left pending.
            if ((approved && plan.outcome === "cancel") || (!approved && past)) {
                await leaveRequestService.cancel(person.actor, request.id);
            }
        }
    }
}

type DayOutcome = "approve" | "pending" | "reject" | "draft";

function dayOutcome(date: Temporal.PlainDate, today: Temporal.PlainDate): DayOutcome {
    const age = date.until(today).days;
    if (date.month !== today.month || date.year !== today.year) {
        // A few forgotten drafts in the last month show what closing it removes.
        return date.until(today).days < 40 && random() < 0.005 ? "draft" : "approve";
    }
    if (age <= 1) return "draft";
    if (age <= 4) return random() < 0.25 ? "reject" : "pending";

    return "approve";
}

async function createWorkDays(
    people: Person[],
    byEmployee: Map<string, ProjectRef[]>,
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    today: Temporal.PlainDate,
) {
    for (const person of people) {
        const projects = byEmployee.get(person.id);
        if (!projects?.length) continue;
        const reviewer = reviewerOf(person, people);
        const leave = await prisma.employeeLeaveRequest.findMany({
            where: { employeeId: person.id, status: { in: ["PENDING", "APPROVED", "COMPLETED"] } },
            select: { startDate: true, endDate: true },
        });

        for (
            let date = from;
            Temporal.PlainDate.compare(date, to) <= 0;
            date = date.add({ days: 1 })
        ) {
            if (Temporal.PlainDate.compare(date, person.hireDate) < 0) continue;
            const workDate = dateToDb(date);
            const weekend = date.dayOfWeek > 5;
            if (weekend ? random() > 0.02 : random() < 0.03) continue;
            if (
                !weekend &&
                leave.some(({ startDate, endDate }) => workDate >= startDate && workDate <= endDate)
            ) {
                continue;
            }

            const entries: { project: ProjectRef; code: WorkCode; minutes: number }[] = [];
            const main = pick(projects);
            if (weekend) {
                entries.push({ project: main, code: "overtime_work", minutes: 240 });
            } else {
                const total = pick([420, 450, 480, 480, 480, 510]);
                const other = pick(projects);
                if (other.id !== main.id && random() < 0.5) {
                    const share = pick([60, 90, 120, 180]);
                    entries.push({ project: main, code: "work", minutes: total - share });
                    entries.push({ project: other, code: "work", minutes: share });
                } else {
                    entries.push({ project: main, code: "work", minutes: total });
                }
                if (random() < 0.07) {
                    entries.push({ project: main, code: "overtime_work", minutes: 90 });
                }
            }

            let dayId: string | null = null;
            for (const entry of entries) {
                const day = await attempt("time entry", () =>
                    workDayService.logTime(person.actor, {
                        workDate,
                        projectId: entry.project.id,
                        typeId: entry.project.types[entry.code],
                        time: entry.minutes,
                        ...(random() < 0.3 ? { comment: pick(COMMENTS) } : {}),
                    }),
                );
                if (day) {
                    dayId = day.id;
                    count("time entries");
                }
            }
            if (!dayId) continue;
            count("work days");

            const outcome = dayOutcome(date, today);
            if (outcome === "draft") continue;
            const id = dayId;
            await workDayService.submit(person.actor, id);
            if (outcome === "approve") await workDayService.approve(reviewer.actor, id);
            if (outcome === "reject") {
                await workDayService.reject(reviewer.actor, id, {
                    rejectionReason: "Please split the time between the projects.",
                });
            }
        }
    }
}

async function createAdjustments(
    companyId: string,
    people: Person[],
    month: Temporal.PlainDate,
    today: Temporal.PlainDate,
) {
    const create = async (person: Person, date: Temporal.PlainDate, bonus: boolean) => {
        const amount = (person.currency === "UAH" ? 40 : 1) * pick([50, 100, 150, 250, 500]);
        const adjustment = await attempt("adjustment", () =>
            financialAdjustmentService.create(companyId, {
                employeeId: person.id,
                type: bonus ? "BONUS" : "DEDUCTION",
                amount: bonus ? amount : money(amount / 2),
                currency: person.currency,
                reason: bonus
                    ? pick(["Quarterly bonus", "Release bonus", "Referral bonus"])
                    : pick(["Equipment compensation", "Advance repayment"]),
                effectiveAt: new Date(`${date.toString()}T12:00:00.000Z`),
            }),
        );
        if (adjustment) count("adjustments");

        return adjustment;
    };

    for (let offset = HISTORY_MONTHS; offset >= 0; offset--) {
        const date = month.subtract({ months: offset }).with({ day: 3 });
        const eligible = people.filter(
            (person) => Temporal.PlainDate.compare(person.hireDate, date) <= 0,
        );
        for (let index = 0; index < 8; index++) {
            await create(pick(eligible), date, index % 4 !== 3);
        }
    }
    await create(people[1], today.add({ months: 1 }).with({ day: 5 }), true);
    const removed = await create(people[2], month, false);
    if (removed) await financialAdjustmentService.delete(companyId, removed.id);
}

// Two oldest months are closed and fully paid, the third is closed with payments in every
// status; the previous month stays OPEN and ready to close.
async function closeAndPay(owner: Person, month: Temporal.PlainDate) {
    const { companyId } = owner.actor;
    for (const offset of [4, 3, 2]) {
        const periodStart = month.subtract({ months: offset }).toString();
        const payroll = (await payrollService.getAll(companyId)).find(
            (item) => item.periodStart === periodStart,
        );
        if (!payroll) continue;
        await payrollService.close(companyId, payroll.id);
        count("closed months");

        const entries = await payrollEntryService.listByPayroll(owner.actor, payroll.id);
        const payable = entries.filter((entry) => entry.totalAmount > 0);
        for (const [index, entry] of payable.entries()) {
            const add = async (amount: number) => {
                const payment = await paymentService.create(companyId, {
                    payrollEntryId: entry.id,
                    amount: money(amount),
                });
                count("payments");

                return payment.id;
            };
            const pay = async (id: string) => {
                await paymentService.submit(companyId, id);
                await paymentService.approve(companyId, id);
                await paymentService.pay(companyId, id);
            };

            if (offset > 2) {
                if (index % 5 === 0) {
                    const advance = money(entry.totalAmount * 0.4);
                    await pay(await add(advance));
                    await pay(await add(entry.totalAmount - advance));
                } else {
                    await pay(await add(entry.totalAmount));
                }
                continue;
            }

            const state = index % 7;
            if (state === 6) continue;
            const id = await add(state === 5 ? entry.totalAmount / 2 : entry.totalAmount);
            if (state === 0) continue;
            await paymentService.submit(companyId, id);
            if (state === 1) continue;
            if (state === 2) {
                await paymentService.reject(companyId, id);
                continue;
            }
            await paymentService.approve(companyId, id);
            if (state === 3) {
                await paymentService.cancel(owner.actor, id, {
                    cancelReason: "Bank details have to be updated.",
                });
            }
            if (state === 5) await paymentService.pay(companyId, id);
        }
    }
}

async function createOfficeData(
    companyId: string,
    companyName: string,
    people: Person[],
    today: Temporal.PlainDate,
) {
    for (const [index, name] of TEAM_NAMES.entries()) {
        const team = await teamsService.create(companyId, name);
        for (const person of people.filter((_, position) => position % 5 === index)) {
            await teamsService.add(companyId, team.id, person.id);
        }
        count("teams");
    }

    const rooms: Awaited<ReturnType<typeof roomsService.create>>[] = [];
    for (const [index, name] of ["Blue room", "Green room", "Board room"].entries()) {
        rooms.push(
            await roomsService.create(
                { name, description: "Demo room", capacity: 6 + index * 4, tags: [] },
                companyId,
            ),
        );
        count("rooms");
    }

    const titles = ["Daily sync", "Sprint planning", "Design review", "1:1", "Demo day"];
    for (let index = 0; index < 40; index++) {
        let date = today.add({ days: 1 + (index % 28) });
        if (date.dayOfWeek > 5) date = date.add({ days: 8 - date.dayOfWeek });
        const hour = 9 + (index % 8);
        const at = (value: number, minutes: string) =>
            Temporal.PlainDateTime.from(
                `${date.toString()}T${String(value).padStart(2, "0")}:${minutes}`,
            )
                .toZonedDateTime("Europe/Kyiv")
                .toInstant()
                .toString();
        const participants = [0, 1, 2].map(
            (shift) => people[(index * 3 + shift) % people.length].id,
        );
        const event = await attempt("event", () =>
            eventService.create(
                {
                    type: index % 5 === 4 ? "ROOM_BOOKING" : "MEETING",
                    roomId: index % 5 === 4 ? rooms[index % rooms.length].id : null,
                    title: `${titles[index % titles.length]} #${index + 1}`,
                    description: "Demo event",
                    startsAt: at(hour, "00"),
                    endsAt: at(hour, "45"),
                    timeZone: "Europe/Kyiv",
                    participantIds: participants,
                },
                { accountId: people[index % people.length].actor.userId, companyId },
            ),
        );
        if (event) count("events");
    }

    const author = people[0].actor.userId;
    for (let index = 0; index < 15; index++) {
        await estimateService.create(
            {
                name: `${PROJECT_TITLES[index % PROJECT_TITLES.length]} estimate ${index + 1}`,
                description: "Demo estimate of scope, time and cost.",
                time: 8 * (index + 1),
                payment: 400 * (index + 1),
                currency: "USD",
                isActive: true,
            },
            author,
            companyId,
        );
        count("estimates");
    }

    for (const title of ["Our mission", "How we work", "Benefits", "Office"]) {
        await aboutUsService.create(
            { title, description: `${title} of ${companyName}. Demo text for testing.` },
            companyId,
        );
        count("about us blocks");
    }

    const accountIds = people.map((person) => person.actor.userId);
    for (let index = 1; index <= 6; index++) {
        await notificationsService.notify({
            companyId,
            recipientAccountIds: accountIds,
            type: "system.message",
            payload: {},
            title: `Demo notification ${index}`,
            body: "A message for checking the inbox, counters and pagination.",
            deduplicationKey: `demo-bulk-${index}`,
        });
    }
}

export async function seedDemoData() {
    if (process.env.NODE_ENV !== "development") {
        throw new Error("The demo seed runs only with NODE_ENV=development.");
    }
    // Demo leave and events must never reach a real calendar or send invitations.
    process.env.GOOGLE_CALENDAR_ENABLED = "false";

    const marker = await prisma.userAccount.findUnique({
        where: { email: `demo1@${DEMO_EMAIL_DOMAIN}` },
        select: { id: true },
    });
    if (marker) {
        console.log("Demo data already exists; nothing was changed.");
        return;
    }

    const today = todayLocal();
    const month = today.with({ day: 1 });
    const companies = await prisma.company.findMany({
        where: {
            deletedAt: null,
            name: { in: [...new Set(MOCK_SEED_ACCOUNTS.map((a) => a.companyName))] },
        },
        orderBy: { name: "asc" },
    });
    if (!companies.length) throw new Error("Run npm run db:seed before the demo seed.");
    // Checked before anything is written: a half-made demo set cannot be completed by a rerun.
    for (const company of companies) {
        const codes = new Set((await timeTypeService.getAll(company.id)).map((t) => t.codeName));
        if (!["work", "overtime_work"].every((code) => codes.has(code))) {
            throw new Error("Run npm run db:seed before the demo seed.");
        }
    }

    for (const [companyIndex, company] of companies.entries()) {
        console.log(`${company.name}: people, salaries and projects...`);
        const seedPeople = await loadPeople(company.id);
        const owner = seedPeople.find((person) => person.actor.role === "OWNER");
        if (!owner) throw new Error("Run npm run db:seed before the demo seed.");
        const seedIds = new Set(seedPeople.map((person) => person.id));

        // Policies first: grants apply only to balances opened after the change.
        await configureLeavePolicies(company.id);
        await backdateHireDates(owner, seedPeople, today);
        await createEmployees(owner, seedPeople, companyIndex, today);
        let people = await loadPeople(company.id);
        await addSalaryHistory(owner, people, seedIds, month);
        const byEmployee = await createProjects(company.id, people, month);

        console.log(`${company.name}: leave requests...`);
        await createLeave(company.id, people, month, today);

        // The last new employee leaves the company after working through the history.
        const leaving = people.find(
            (person) => person.hireDate.day === 12 && person.actor.role === "WORKER",
        );

        for (let offset = HISTORY_MONTHS; offset >= 0; offset--) {
            const from = month.subtract({ months: offset });
            const to = offset === 0 ? today : from.add({ months: 1 }).subtract({ days: 1 });
            console.log(`${company.name}: work days of ${from.toString().slice(0, 7)}...`);
            if (offset === 1) await raiseOvertime(company.id, byEmployee);
            const working = offset === 0 ? people.filter((p) => p.id !== leaving?.id) : people;
            await createWorkDays(working, byEmployee, from, to, today);
        }

        console.log(`${company.name}: adjustments, closing months and payments...`);
        await createAdjustments(company.id, people, month, today);
        await closeAndPay(owner, month);
        if (leaving) {
            await employeeService.dismiss(leaving.id, owner.actor, undefined);
            count("dismissed employees");
            people = people.filter((person) => person.id !== leaving.id);
        }
        await createOfficeData(company.id, company.name, people, today);
    }

    await leaveBalanceService.processAll();
    console.table(stats);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        await seedDemoData();
        console.log("Demo seed completed.");
    } catch (error: unknown) {
        // Development data only, so the reason is safe to show; connection strings are not.
        const message = error instanceof Error ? error.message : "Unknown error";
        console.error("Demo seed failed: " + message.replace(/\w+:\/\/\S+/g, "<url>").slice(-1500));
        process.exitCode = 1;
    } finally {
        await prisma.$disconnect();
    }
}
