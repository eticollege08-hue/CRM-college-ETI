import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

import { Prisma, PrismaClient } from "@prisma/client";

// Opt-in suite for the finance flow against real PostgreSQL: migrations, row locks, Serializable
// retries and the constraints that only the database enforces. It creates and removes only its
// own fresh, randomly named schema and never starts the server or touches Google Calendar.
// It is deliberately excluded from Vitest's **/*.test.ts unit-test discovery.
if (process.env.NODE_ENV !== "development") {
    throw new Error("Finance database checks require NODE_ENV=development.");
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");

const schemaName = "finance_check_" + randomBytes(12).toString("hex");
assert.match(schemaName, /^finance_check_[a-f0-9]{24}$/);
const url = new URL(process.env.DATABASE_URL);
const base = new PrismaClient({ datasources: { db: { url: url.toString() } }, log: [] });
url.searchParams.set("schema", schemaName);
// The services below use the shared lazy client, which reads this on its first query.
process.env.DATABASE_URL = url.toString();
process.env.GOOGLE_CALENDAR_ENABLED = "false";
const db = new PrismaClient({ datasources: { db: { url: url.toString() } }, log: [] });
let created = false;
let phase = "schema setup";

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

type Settled<T> = PromiseSettledResult<T>;

function statusOf(result: Settled<unknown>) {
    if (result.status === "fulfilled") return "ok";
    const reason: unknown = result.reason;
    if (reason && typeof reason === "object" && "status" in reason) return String(reason.status);
    return "error";
}

// A lost race must end as a clean 409, never as a raw database error.
function assertOkOr409(results: Settled<unknown>[], what: string) {
    for (const result of results) {
        assert.ok(["ok", "409"].includes(statusOf(result)), `${what}: unexpected outcome`);
    }
}

async function run() {
    const existing = await base.$queryRaw<
        { schema_name: string }[]
    >`SELECT schema_name FROM information_schema.schemata WHERE schema_name = ${schemaName}`;
    assert.equal(existing.length, 0);
    // PostgreSQL identifiers cannot be bound parameters; the identifier is generated above, never user input.
    await base.$executeRawUnsafe('CREATE SCHEMA "' + schemaName + '"');
    created = true;
    for (let attempt = 0; attempt < 2; attempt++) {
        const result = spawnSync(
            process.execPath,
            ["node_modules/prisma/build/index.js", "migrate", "deploy"],
            { env: process.env, stdio: "ignore" },
        );
        assert.equal(
            result.status,
            0,
            "Migrations must apply and be repeatable on an empty schema.",
        );
    }
    console.log("PASS: migrations apply to an empty schema and a rerun changes nothing.");

    phase = "service setup";
    const { payrollRepository } = await import("../../src/modules/payrolls/payroll.repository.js");
    const { payrollService } = await import("../../src/modules/payrolls/payroll.service.js");
    const { workDayService } = await import("../../src/modules/work-days/work-day.service.js");
    const { salaryService } = await import("../../src/modules/salaries/salary.service.js");
    const { paymentService } = await import("../../src/modules/payments/payment.service.js");
    const { default: sharedPrisma } = await import("../../src/config/prisma.config.js");

    phase = "data setup";
    const { id: companyId } = await db.company.create({ data: { name: "Finance check" } });
    async function person(fullName: string, role: "OWNER" | "HR" | "WORKER", hireDate?: Date) {
        const employee = await db.employee.create({
            data: { fullName, companyId, ...(hireDate ? { hireDate } : {}) },
        });
        const account = await db.userAccount.create({
            data: {
                email: `${role.toLowerCase()}@example.invalid`,
                // Never used to sign in: the services are called directly.
                passwordHash: "not-a-real-hash",
                roleKey: role,
                employeeId: employee.id,
                companyId,
            },
        });
        return { employeeId: employee.id, actor: { userId: account.id, role, companyId } };
    }
    const owner = await person("Owner", "OWNER");
    const hr = await person("HR", "HR");
    const worker = await person("Worker", "WORKER", date("2026-10-01"));
    await db.hierarchy.create({
        data: { companyId, employeeId: owner.employeeId, subordinateId: worker.employeeId },
    });
    const timeType = await db.timeType.create({
        data: {
            companyId,
            type: "WORK",
            codeName: "work",
            name: "Work",
            nameKey: "work",
        },
    });
    await db.workTimePolicy.create({
        data: { timeTypeId: timeType.id, companyId, defaultMultiplier: 1 },
    });
    const project = await db.project.create({
        data: {
            companyId,
            title: "Check",
            description: "Finance check",
            ownerId: owner.employeeId,
        },
    });
    await db.employeeProject.create({
        data: { companyId, projectId: project.id, employeeId: worker.employeeId },
    });
    const projectType = await db.projectTimeType.create({
        data: {
            companyId,
            projectId: project.id,
            timeTypeId: timeType.id,
            activeTimeTypeId: timeType.id,
            multiplier: 1,
        },
    });
    // 16 800 / 168 working hours of November 2026 = 100 an hour.
    await salaryService.create(hr.actor, worker.employeeId, {
        amount: 16800,
        currency: "UAH",
        effectiveFrom: date("2026-10-01"),
    });

    phase = "concurrent month opening";
    const november = date("2026-11-01");
    const openings = await Promise.allSettled(
        Array.from({ length: 4 }, () =>
            payrollRepository.transaction((tx) =>
                payrollService.openMonth(companyId, november, tx),
            ),
        ),
    );
    assertOkOr409(openings, "Opening a month");
    const payrolls = await db.employeePayroll.findMany({ where: { companyId } });
    assert.equal(payrolls.length, 1, "Concurrent opening must create the month once.");
    const payroll = payrolls[0];
    const opened = openings.flatMap((result) =>
        result.status === "fulfilled" ? [result.value.id] : [],
    );
    assert.ok(opened.length > 0 && opened.every((id) => id === payroll.id));
    assert.equal(payroll.workingHours, 168);
    const entries = await db.employeePayrollEntry.findMany({ where: { payrollId: payroll.id } });
    // Owner and HR are hired today, after November: only the worker belongs to the month.
    assert.deepEqual(
        entries.map(({ employeeId }) => employeeId),
        [worker.employeeId],
    );
    console.log("PASS: concurrent opening creates one month with one entry per employee.");

    phase = "concurrent time logging";
    const log = (workDate: string, time: string) =>
        workDayService.logTime(worker.actor, {
            workDate: date(workDate),
            projectId: project.id,
            typeId: projectType.id,
            time: Number.parseInt(time, 10) * 60,
        });
    const logs = await Promise.allSettled(Array.from({ length: 4 }, () => log("2026-11-10", "1")));
    assertOkOr409(logs, "Logging time");
    const logged = logs.filter((result) => result.status === "fulfilled").length;
    const sameDay = await db.employeeTimeEntry.findMany({
        where: { employeeId: worker.employeeId, workDay: { workDate: date("2026-11-10") } },
    });
    assert.equal(sameDay.length, 1, "The same project and type on a day stay one entry.");
    assert.equal(sameDay[0].minutes, logged * 60, "Every successful log adds its time once.");
    console.log(`PASS: ${logged} of 4 concurrent logs merged into one entry without losing time.`);

    phase = "approval";
    const later = await log("2026-11-20", "2");
    const tenth = await db.employeeWorkDay.findFirstOrThrow({
        where: { employeeId: worker.employeeId, workDate: date("2026-11-10") },
    });
    for (const dayId of [tenth.id, later.id]) {
        await workDayService.submit(worker.actor, dayId);
    }
    const approvals = await Promise.allSettled([
        workDayService.approve(owner.actor, tenth.id),
        workDayService.approve(owner.actor, tenth.id),
    ]);
    assert.deepEqual(approvals.map(statusOf).sort(), ["409", "ok"], "A day is approved once.");
    await workDayService.approve(owner.actor, later.id);
    const counted = await db.payrollEntryTime.count({ where: { employeeId: worker.employeeId } });
    assert.equal(counted, 2, "Each approved entry is counted in payroll exactly once.");
    console.log("PASS: a day is approved and counted once even when approved twice at once.");

    phase = "salary change against close";
    // From Nov 16 the rate doubles: 33 600 / 168 = 200.
    const [salaryChange, closing] = await Promise.allSettled([
        salaryService.create(hr.actor, worker.employeeId, {
            amount: 33600,
            currency: "UAH",
            effectiveFrom: date("2026-11-16"),
        }),
        payrollService.close(companyId, payroll.id),
    ]);
    assertOkOr409([salaryChange, closing], "Salary change against close");
    const afterRace = await db.employeePayroll.findUniqueOrThrow({ where: { id: payroll.id } });
    if (afterRace.status === "OPEN") await payrollService.close(companyId, payroll.id);
    const rows = await db.payrollEntryTime.findMany({
        where: { employeeId: worker.employeeId },
        orderBy: { workDate: "asc" },
    });
    const [early, late] = rows;
    assert.equal(
        early.hourlyRate.toString(),
        "100",
        "Days before the new version keep their rate.",
    );
    const newRate = statusOf(salaryChange) === "ok" ? "200" : "100";
    assert.equal(late.hourlyRate.toString(), newRate, "A closed month is never re-rated.");
    const entry = await db.employeePayrollEntry.findFirstOrThrow({
        where: { payrollId: payroll.id, employeeId: worker.employeeId },
    });
    const rowSum = rows.reduce((sum, row) => sum.add(row.amount), new Prisma.Decimal(0));
    assert.ok(entry.totalAmount.equals(rowSum), "The total is the exact sum of its rows.");
    console.log(
        `PASS: salary change and close serialize (salary ${statusOf(salaryChange)}, close ${statusOf(closing)}); totals stay consistent.`,
    );

    phase = "pay against cancel";
    const payment = await paymentService.create(companyId, {
        payrollEntryId: entry.id,
        amount: 50,
    });
    await paymentService.submit(companyId, payment.id);
    await paymentService.approve(companyId, payment.id);
    const [paid, cancelled] = await Promise.allSettled([
        paymentService.pay(companyId, payment.id),
        paymentService.cancel(hr.actor, payment.id, { cancelReason: "Wrong account" }),
    ]);
    assert.deepEqual(
        [statusOf(paid), statusOf(cancelled)].sort(),
        ["409", "ok"],
        "Exactly one of pay and cancel wins.",
    );
    const finalPayment = await db.employeePayment.findUniqueOrThrow({ where: { id: payment.id } });
    assert.equal(finalPayment.status, statusOf(paid) === "ok" ? "PAID" : "CANCELLED");
    console.log(`PASS: pay and cancel race leaves one outcome (${finalPayment.status}).`);

    phase = "same-date salary versions";
    const sameDate = await Promise.allSettled(
        [20000, 21000].map((amount) =>
            salaryService.create(hr.actor, worker.employeeId, {
                amount,
                currency: "UAH",
                effectiveFrom: date("2026-12-01"),
            }),
        ),
    );
    assert.deepEqual(sameDate.map(statusOf).sort(), ["409", "ok"]);
    assert.equal(
        await db.employeeSalary.count({
            where: {
                employeeId: worker.employeeId,
                effectiveFrom: date("2026-12-01"),
                supersededAt: null,
            },
        }),
        1,
    );
    assert.equal(
        statusOf(
            (
                await Promise.allSettled([
                    salaryService.create(hr.actor, worker.employeeId, {
                        amount: 1,
                        currency: "UAH",
                        effectiveFrom: date("2026-11-30"),
                    }),
                ])
            )[0],
        ),
        "409",
        "No salary version may start inside a closed month.",
    );
    console.log("PASS: one active salary version per date, none inside a closed month.");

    phase = "database guards";
    const salary = await db.employeeSalary.findFirstOrThrow({
        where: { employeeId: worker.employeeId },
    });
    await assert.rejects(
        db.employeeSalary.update({ where: { id: salary.id }, data: { amount: 1 } }),
        "Salary versions are immutable.",
    );
    await assert.rejects(db.employeeSalary.delete({ where: { id: salary.id } }));
    await assert.rejects(
        db.employeePayroll.create({
            data: {
                companyId,
                periodStart: date("2026-12-02"),
                periodEnd: date("2027-01-02"),
                workingHours: 160,
            },
        }),
        "A payroll is always a calendar month.",
    );
    await assert.rejects(
        db.employeeTimeEntry.update({ where: { id: sameDay[0].id }, data: { minutes: 0 } }),
    );
    const draft = await db.employeePayment.create({
        data: { companyId, payrollEntryId: entry.id, amount: 1, status: "DRAFT" },
    });
    await assert.rejects(
        db.employeePayment.update({ where: { id: draft.id }, data: { status: "CANCELLED" } }),
        "A cancelled payment always has its reason, author and time.",
    );
    console.log("PASS: the database rejects changed salaries, odd months and incomplete rows.");

    await sharedPrisma.$disconnect();
}

try {
    await run();
} catch (error: unknown) {
    console.error(
        "Finance integration check failed during " +
            phase +
            ". Raw errors withheld to protect credentials.",
    );
    if (error instanceof assert.AssertionError) console.error("Failed assertion: " + error.message);
    process.exitCode = 1;
} finally {
    await db.$disconnect();
    if (created) {
        await base.$executeRawUnsafe('DROP SCHEMA "' + schemaName + '" CASCADE');
        console.log("Temporary finance schema removed. Existing schemas were not modified.");
    }
    await base.$disconnect();
}
