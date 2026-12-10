import { beforeEach, describe, expect, it, vi } from "vitest";

import { EventService, toGoogleEventId } from "../../src/modules/events/event.service.js";

import type { Prisma } from "@prisma/client";
import type { EventRepository } from "../../src/modules/events/event.repository.js";
import type { UserAccountRepository } from "../../src/modules/user-accounts/user-account.repository.js";
import type { GoogleCalendarService } from "../../src/services/google-calendar.service.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const actorId = "550e8400-e29b-41d4-a716-446655440001";
const employeeId = "550e8400-e29b-41d4-a716-446655440002";
const anotherId = "550e8400-e29b-41d4-a716-446655440003";
const eventId = "550e8400-e29b-41d4-a716-446655440004";
const roomId = "550e8400-e29b-41d4-a716-446655440099";
const actor = { accountId: actorId, companyId };
const otherActor = { accountId: anotherId, companyId };
const input = {
    type: "MEETING" as const,
    title: "Planning",
    description: "Details",
    startsAt: "2026-10-26T10:00:00Z",
    endsAt: "2026-10-26T11:00:00Z",
    timeZone: "UTC",
    participantIds: [employeeId],
};
const existing = {
    id: eventId,
    ownerAccountId: actorId,
    companyId,
    type: input.type,
    title: input.title,
    description: input.description,
    startsAt: new Date(input.startsAt),
    endsAt: new Date(input.endsAt),
    timeZone: "UTC",
    googleEventId: toGoogleEventId(eventId),
    roomId: null,
    room: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    participants: [
        { employee: { id: employeeId, fullName: "Employee", imageId: null, position: null } },
    ],
};

describe("EventService", () => {
    const tx = {} as Prisma.TransactionClient;
    const repository = {
        transaction: vi.fn(async <T>(operation: (client: Prisma.TransactionClient) => Promise<T>) =>
            operation(tx),
        ),
        getById: vi.fn(),
        getRange: vi.fn(),
        getParticipantRange: vi.fn(),
        getEmployees: vi.fn(),
        getAttendeeEmails: vi.fn(),
        hasConflict: vi.fn(),
        getRoom: vi.fn(),
        hasRoomConflict: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        getByLeaveRequest: vi.fn(),
    };
    const accounts = { getById: vi.fn() };
    const calendar = {
        isEnabled: vi.fn(),
        insertEvent: vi.fn(),
        updateEvent: vi.fn(),
        deleteEvent: vi.fn(),
    };
    // Fixed "today" before the sample dates, so backdating checks are deterministic.
    const today = new Date("2026-10-20T09:00:00Z");
    const service = new EventService(
        repository as unknown as EventRepository,
        accounts as unknown as UserAccountRepository,
        calendar as unknown as GoogleCalendarService,
        () => today,
    );

    beforeEach(() => {
        repository.getById.mockResolvedValue(structuredClone(existing));
        repository.getEmployees.mockImplementation(async (ids: string[]) =>
            ids.map((id) => ({ id })),
        );
        repository.hasConflict.mockResolvedValue(false);
        repository.getRoom.mockResolvedValue({ id: roomId, capacity: 10 });
        repository.hasRoomConflict.mockResolvedValue(false);
        repository.getAttendeeEmails.mockResolvedValue(["olena@example.com"]);
        repository.create.mockResolvedValue(existing);
        repository.update.mockResolvedValue(existing);
        calendar.isEnabled.mockReturnValue(true);
        calendar.insertEvent.mockResolvedValue(undefined);
        calendar.updateEvent.mockResolvedValue(undefined);
        calendar.deleteEvent.mockResolvedValue(undefined);
        accounts.getById.mockResolvedValue({
            id: actorId,
            isActive: true,
            employeeId: anotherId,
            companyId,
        });
    });

    it("loads a participant's events for the server's current day", async () => {
        const now = new Date(2026, 10, 10, 14, 30);
        const from = new Date(now);
        from.setHours(0, 0, 0, 0);
        const to = new Date(from);
        to.setDate(to.getDate() + 1);
        repository.getParticipantRange.mockResolvedValue([]);

        const events = await service.getParticipantEventsToday(employeeId, now);

        expect(events).toEqual([]);
        expect(repository.getParticipantRange).toHaveBeenCalledExactlyOnceWith(
            employeeId,
            from,
            to,
        );
    });

    it("loads a participant's events for the server's current day", async () => {
        const now = new Date(2026, 10, 10, 14, 30);
        const from = new Date(now);
        from.setHours(0, 0, 0, 0);
        const to = new Date(from);
        to.setDate(to.getDate() + 1);
        repository.getParticipantRange.mockResolvedValue([]);

        const events = await service.getParticipantEventsToday(employeeId, now);

        expect(events).toEqual([]);
        expect(repository.getParticipantRange).toHaveBeenCalledExactlyOnceWith(
            employeeId,
            from,
            to,
        );
    });

    it("uses the account ID as owner and does not automatically occupy the creator", async () => {
        await service.create(input, actor);
        expect(repository.create).toHaveBeenCalledWith(
            expect.any(String),
            actorId,
            companyId,
            expect.objectContaining({
                startsAt: new Date(input.startsAt),
                endsAt: new Date(input.endsAt),
            }),
            [employeeId],
            tx,
        );
        expect(repository.getEmployees).toHaveBeenCalledWith([employeeId], companyId, tx);
        expect(repository.hasConflict).toHaveBeenCalledWith(
            [employeeId],
            expect.any(Date),
            expect.any(Date),
            companyId,
            tx,
            undefined,
        );
    });
    it.each([null, { isActive: false, companyId }, { isActive: true, companyId: "other-company" }])(
        "rejects an unavailable creator account",
        async (account) => {
            accounts.getById.mockResolvedValue(account);
            await expect(service.create(input, actor)).rejects.toMatchObject({ status: 401 });
            expect(repository.create).not.toHaveBeenCalled();
            expect(calendar.insertEvent).not.toHaveBeenCalled();
        },
    );
    it("rejects a participant outside the company before writing", async () => {
        repository.getEmployees.mockResolvedValue([]);
        await expect(service.create(input, actor)).rejects.toMatchObject({ status: 404 });
        expect(repository.create).not.toHaveBeenCalled();
    });
    it("rejects scheduling conflicts", async () => {
        repository.hasConflict.mockResolvedValue(true);
        await expect(service.create(input, actor)).rejects.toMatchObject({ status: 409 });
        expect(repository.create).not.toHaveBeenCalled();
    });
    it.each(["LEAVE", "SICK_LEAVE", "VACATION", "TIME_OFF"] as const)(
        "sends a new %s to leave requests instead of creating it",
        async (type) => {
            const range = { startsAt: "2026-10-26T00:00:00Z", endsAt: "2026-10-30T00:00:00Z" };
            await expect(service.create({ ...input, ...range, type }, actor)).rejects.toMatchObject(
                { status: 422, details: [{ field: "type" }] },
            );
            expect(repository.create).not.toHaveBeenCalled();
        },
    );
    it("does not turn an existing event into an absence", async () => {
        await expect(service.update(eventId, { type: "VACATION" }, actor)).rejects.toMatchObject({
            status: 422,
        });
        expect(repository.update).not.toHaveBeenCalled();
    });
    it("keeps the absence of a leave request out of the events API", async () => {
        repository.getById.mockResolvedValue({
            ...structuredClone(existing),
            type: "VACATION",
            leaveRequestId: "request-1",
        });

        await expect(service.update(eventId, { title: "New" }, actor)).rejects.toMatchObject({
            status: 409,
        });
        await expect(service.delete(eventId, input.title, actor)).rejects.toMatchObject({
            status: 409,
        });
        expect(repository.update).not.toHaveBeenCalled();
        expect(repository.delete).not.toHaveBeenCalled();
    });
    it("creates the absence of an approved leave request under the request's id", async () => {
        const leave = {
            leaveRequestId: eventId,
            companyId,
            ownerAccountId: actorId,
            employeeId,
            type: "VACATION" as const,
            title: "Paid Time Off",
            description: "",
            startsAt: new Date("2026-10-18T21:00:00Z"),
            endsAt: new Date("2026-10-20T21:00:00Z"),
            timeZone: "Europe/Kyiv",
        };

        const undo = await service.createLeaveEvent(leave, tx);

        expect(repository.create).toHaveBeenCalledWith(
            eventId,
            actorId,
            companyId,
            expect.objectContaining({
                type: "VACATION",
                leaveRequestId: eventId,
                googleEventId: toGoogleEventId(eventId),
            }),
            [employeeId],
            tx,
        );
        expect(calendar.insertEvent).toHaveBeenCalledWith(
            toGoogleEventId(eventId),
            expect.anything(),
        );
        await undo?.();
        expect(calendar.deleteEvent).toHaveBeenCalledWith(toGoogleEventId(eventId));
    });
    it("removes the absence of a cancelled leave request with its Google copy", async () => {
        repository.getByLeaveRequest.mockResolvedValue(structuredClone(existing));

        const undo = await service.deleteLeaveEvent("request-1", companyId, tx);

        expect(repository.getByLeaveRequest).toHaveBeenCalledWith("request-1", companyId, tx);
        expect(repository.delete).toHaveBeenCalledWith(eventId, companyId, tx);
        expect(calendar.deleteEvent).toHaveBeenCalledWith(toGoogleEventId(eventId));
        await undo?.();
        expect(calendar.insertEvent).toHaveBeenCalledWith(
            toGoogleEventId(eventId),
            expect.anything(),
        );
    });
    it("does nothing for a leave request without an absence", async () => {
        repository.getByLeaveRequest.mockResolvedValue(null);

        await expect(service.deleteLeaveEvent("request-1", companyId, tx)).resolves.toBeNull();
        expect(repository.delete).not.toHaveBeenCalled();
    });
    it.each(["MEETING", "ROOM_BOOKING"] as const)("keeps a %s within one day", async (type) => {
        const range = { startsAt: "2026-10-26T10:00:00Z", endsAt: "2026-10-27T10:00:00Z" };
        await expect(service.create({ ...input, ...range, type }, actor)).rejects.toMatchObject({
            status: 422,
        });
        expect(repository.create).not.toHaveBeenCalled();
    });
    it("rejects creating an event on a date before today", async () => {
        const range = { startsAt: "2026-10-19T10:00:00Z", endsAt: "2026-10-19T11:00:00Z" };
        await expect(service.create({ ...input, ...range }, actor)).rejects.toMatchObject({
            status: 422,
            details: [{ field: "startsAt" }],
        });
        expect(repository.create).not.toHaveBeenCalled();
    });
    it("allows an event earlier today, since backdating is judged by date", async () => {
        const range = { startsAt: "2026-10-20T06:00:00Z", endsAt: "2026-10-20T07:00:00Z" };
        await service.create({ ...input, ...range }, actor);
        expect(repository.create).toHaveBeenCalled();
    });
    it("rejects moving an upcoming event to a past date", async () => {
        await expect(
            service.update(
                eventId,
                { startsAt: "2026-10-19T10:00:00Z", endsAt: "2026-10-19T11:00:00Z" },
                actor,
            ),
        ).rejects.toMatchObject({ status: 422 });
        expect(repository.update).not.toHaveBeenCalled();
    });
    it.each([
        ["update", () => service.update(eventId, { title: "Renamed" }, actor)],
        ["delete", () => service.delete(eventId, existing.title, actor)],
        ["add participants to", () => service.addParticipants(eventId, [anotherId], actor)],
        ["remove participants from", () => service.removeParticipant(eventId, employeeId, actor)],
    ])("does not let the author %s a finished event", async (_name, operation) => {
        repository.getById.mockResolvedValue({
            ...structuredClone(existing),
            startsAt: new Date("2026-10-01T10:00:00Z"),
            endsAt: new Date("2026-10-01T11:00:00Z"),
        });
        await expect(operation()).rejects.toMatchObject({ status: 422 });
        expect(repository.update).not.toHaveBeenCalled();
        expect(repository.delete).not.toHaveBeenCalled();
    });
    it("lets the author shorten an ongoing absence that started before today", async () => {
        repository.getById.mockResolvedValue({
            ...structuredClone(existing),
            type: "VACATION",
            startsAt: new Date("2026-10-18T00:00:00Z"),
            endsAt: new Date("2026-10-25T00:00:00Z"),
        });
        await service.update(eventId, { endsAt: "2026-10-22T00:00:00Z" }, actor);
        expect(repository.update).toHaveBeenCalledWith(
            eventId,
            companyId,
            expect.objectContaining({ endsAt: new Date("2026-10-22T00:00:00Z") }),
            [employeeId],
            tx,
        );
    });
    it("rejects ending an ongoing absence before today", async () => {
        repository.getById.mockResolvedValue({
            ...structuredClone(existing),
            type: "VACATION",
            startsAt: new Date("2026-10-18T00:00:00Z"),
            endsAt: new Date("2026-10-25T00:00:00Z"),
        });
        await expect(
            service.update(eventId, { endsAt: "2026-10-19T00:00:00Z" }, actor),
        ).rejects.toMatchObject({ status: 422, details: [{ field: "endsAt" }] });
    });
    it("validates the merged PATCH time range", async () => {
        await expect(
            service.update(eventId, { startsAt: "2026-10-26T12:00:00Z" }, actor),
        ).rejects.toMatchObject({ status: 422 });
        expect(repository.update).not.toHaveBeenCalled();
    });
    it("excludes the current event during update conflict checks", async () => {
        await service.update(eventId, { title: "Updated" }, actor);
        expect(repository.getById).toHaveBeenCalledWith(eventId, companyId, tx);
        expect(repository.hasConflict).toHaveBeenCalledWith(
            [employeeId],
            existing.startsAt,
            existing.endsAt,
            companyId,
            tx,
            eventId,
        );
        expect(repository.update).toHaveBeenCalledWith(
            eventId,
            companyId,
            expect.objectContaining({ title: "Updated" }),
            [employeeId],
            tx,
        );
    });
    it.each(["update", "delete", "add", "remove"])("only the author can %s", async (operation) => {
        const action =
            operation === "update"
                ? service.update(eventId, { title: "Other" }, otherActor)
                : operation === "delete"
                  ? service.delete(eventId, input.title, otherActor)
                  : operation === "add"
                    ? service.addParticipants(eventId, [anotherId], otherActor)
                    : service.removeParticipant(eventId, employeeId, otherActor);
        await expect(action).rejects.toMatchObject({ status: 404 });
        expect(repository.update).not.toHaveBeenCalled();
        expect(repository.delete).not.toHaveBeenCalled();
    });
    it("returns 404 for an event missing from the company", async () => {
        repository.getById.mockResolvedValue(null);
        await expect(service.getById(eventId, companyId)).rejects.toMatchObject({ status: 404 });
        expect(repository.getById).toHaveBeenCalledWith(eventId, companyId, undefined);
    });
    it.each(["planning", "Planning ", "Wrong"])(
        "requires the exact current title: %s",
        async (title) => {
            await expect(service.delete(eventId, title, actor)).rejects.toMatchObject({
                status: 422,
                details: [{ field: "confirmationTitle", message: expect.any(String) }],
            });
            expect(repository.delete).not.toHaveBeenCalled();
        },
    );
    it("deletes a confirmed event inside the transaction", async () => {
        await service.delete(eventId, input.title, actor);
        expect(repository.delete).toHaveBeenCalledWith(eventId, companyId, tx);
    });
    it("adds participants idempotently and checks the resulting schedule", async () => {
        await service.addParticipants(eventId, [employeeId, anotherId], actor);
        expect(repository.update).toHaveBeenCalledWith(
            eventId,
            companyId,
            expect.any(Object),
            [employeeId, anotherId],
            tx,
        );
    });
    it("rejects adding a busy participant without changing membership", async () => {
        repository.hasConflict.mockResolvedValue(true);
        await expect(service.addParticipants(eventId, [anotherId], actor)).rejects.toMatchObject({
            status: 409,
        });
        expect(repository.update).not.toHaveBeenCalled();
    });
    it("rejects removing the last participant", async () => {
        await expect(service.removeParticipant(eventId, employeeId, actor)).rejects.toMatchObject({
            status: 422,
        });
    });
    it("returns 404 if the employee is not an event participant", async () => {
        await expect(service.removeParticipant(eventId, anotherId, actor)).rejects.toMatchObject({
            status: 404,
        });
    });
    it("removes a participant while preserving the others", async () => {
        repository.getById.mockResolvedValue({
            ...existing,
            participants: [...existing.participants, { employee: { id: anotherId } }],
        });
        await service.removeParticipant(eventId, anotherId, actor);
        expect(repository.update).toHaveBeenCalledWith(
            eventId,
            companyId,
            expect.any(Object),
            [employeeId],
            tx,
        );
    });
    it("mirrors a created event into Google with a deterministic ID and private properties", async () => {
        await service.create(input, actor);
        const [id, , , data] = repository.create.mock.calls[0];
        expect(id).toMatch(/^[0-9a-f-]{36}$/);
        expect(data).toMatchObject({ googleEventId: toGoogleEventId(id) });
        expect(calendar.insertEvent).toHaveBeenCalledWith(toGoogleEventId(id), {
            summary: input.title,
            description: input.description,
            start: { dateTime: "2026-10-26T10:00:00.000Z", timeZone: "UTC" },
            end: { dateTime: "2026-10-26T11:00:00.000Z", timeZone: "UTC" },
            attendees: [{ email: "olena@example.com" }],
            extendedProperties: {
                private: {
                    crmEventId: eventId,
                    companyId,
                    ownerAccountId: actorId,
                    type: "MEETING",
                    [`employee_${employeeId.replace(/-/g, "")}`]: "1",
                },
            },
        });
    });
    it("invites participants by the login email of their accounts in the company", async () => {
        await service.create(input, actor);
        expect(repository.getAttendeeEmails).toHaveBeenCalledWith([employeeId], companyId, tx);
    });
    it("invites updated participants and restores the previous guest list on failure", async () => {
        repository.update.mockResolvedValue({
            ...existing,
            participants: [...existing.participants, { employee: { id: anotherId } }],
        });
        repository.getAttendeeEmails.mockImplementation(async (ids: string[]) =>
            ids.map((id) => `${id}@example.com`),
        );
        repository.transaction.mockImplementationOnce(
            async <T>(operation: (client: Prisma.TransactionClient) => Promise<T>) => {
                await operation(tx);
                throw new Error("commit failed");
            },
        );
        await expect(service.addParticipants(eventId, [anotherId], actor)).rejects.toThrow(
            "commit failed",
        );
        expect(calendar.updateEvent.mock.calls[0][1].attendees).toEqual([
            { email: `${employeeId}@example.com` },
            { email: `${anotherId}@example.com` },
        ]);
        expect(calendar.updateEvent.mock.calls[1][1].attendees).toEqual([
            { email: `${employeeId}@example.com` },
        ]);
    });
    it("keeps working without Google when the sync is disabled", async () => {
        calendar.isEnabled.mockReturnValue(false);
        await service.create(input, actor);
        expect(repository.create.mock.calls[0][3]).toMatchObject({ googleEventId: null });
        expect(calendar.insertEvent).not.toHaveBeenCalled();
    });
    it("propagates a Google failure so the database transaction rolls back", async () => {
        const failure = Object.assign(new Error("Google"), { status: 502 });
        calendar.insertEvent.mockRejectedValue(failure);
        await expect(service.create(input, actor)).rejects.toBe(failure);
        expect(calendar.deleteEvent).not.toHaveBeenCalled();
    });
    it("removes the Google copy if the database commit fails after the Google write", async () => {
        const failure = new Error("commit failed");
        repository.transaction.mockImplementationOnce(
            async <T>(operation: (client: Prisma.TransactionClient) => Promise<T>) => {
                await operation(tx);
                throw failure;
            },
        );
        await expect(service.create(input, actor)).rejects.toBe(failure);
        const [id] = repository.create.mock.calls[0];
        expect(calendar.deleteEvent).toHaveBeenCalledWith(toGoogleEventId(id));
    });
    it("replaces the Google event after an update and restores it if the commit fails", async () => {
        repository.update.mockResolvedValue({ ...existing, title: "Updated" });
        repository.transaction.mockImplementationOnce(
            async <T>(operation: (client: Prisma.TransactionClient) => Promise<T>) => {
                await operation(tx);
                throw new Error("commit failed");
            },
        );
        await expect(service.update(eventId, { title: "Updated" }, actor)).rejects.toThrow(
            "commit failed",
        );
        expect(calendar.updateEvent).toHaveBeenNthCalledWith(
            1,
            existing.googleEventId,
            expect.objectContaining({ summary: "Updated" }),
        );
        expect(calendar.updateEvent).toHaveBeenNthCalledWith(
            2,
            existing.googleEventId,
            expect.objectContaining({ summary: input.title }),
        );
    });
    it("mirrors a not yet synchronized event on its first edit", async () => {
        repository.getById.mockResolvedValue({ ...structuredClone(existing), googleEventId: null });
        await service.update(eventId, { title: "Updated" }, actor);
        expect(repository.update.mock.calls[0][2]).toMatchObject({
            googleEventId: toGoogleEventId(eventId),
        });
        expect(calendar.updateEvent).toHaveBeenCalledWith(
            toGoogleEventId(eventId),
            expect.any(Object),
        );
    });
    it("deletes the Google copy together with the event", async () => {
        await service.delete(eventId, input.title, actor);
        expect(calendar.deleteEvent).toHaveBeenCalledWith(existing.googleEventId);
    });
    it("does not touch Google when a change is rejected by business rules", async () => {
        repository.hasConflict.mockResolvedValue(true);
        await expect(service.update(eventId, { title: "Other" }, actor)).rejects.toMatchObject({
            status: 409,
        });
        expect(calendar.updateEvent).not.toHaveBeenCalled();
    });
    it("translates a local day into the correct UTC query interval", async () => {
        await service.getRange(
            { date: "2026-10-26", timeZone: "Europe/Kyiv", scope: "all" },
            companyId,
            actor,
        );
        expect(repository.getRange).toHaveBeenCalledWith(
            new Date("2026-10-25T22:00:00Z"),
            new Date("2026-10-26T22:00:00Z"),
            companyId,
            undefined,
        );
    });
    it("limits scope mine to the caller's account and employee", async () => {
        await service.getRange(
            { date: "2026-10-26", timeZone: "UTC", scope: "mine" },
            companyId,
            actor,
        );
        expect(repository.getRange).toHaveBeenCalledWith(
            expect.any(Date),
            expect.any(Date),
            companyId,
            { accountId: actorId, employeeId: anotherId },
        );
    });
    it("creates a ROOM_BOOKING when room exists and has no overlapping booking", async () => {
        await service.create({ ...input, type: "ROOM_BOOKING", roomId }, actor);
        expect(repository.getRoom).toHaveBeenCalledWith(roomId, companyId, tx);
        expect(repository.hasRoomConflict).toHaveBeenCalledWith(
            roomId,
            new Date(input.startsAt),
            new Date(input.endsAt),
            companyId,
            tx,
            undefined,
        );
        expect(repository.create).toHaveBeenCalled();
    });
    it("rejects ROOM_BOOKING without roomId (422)", async () => {
        await expect(
            service.create({ ...input, type: "ROOM_BOOKING" }, actor),
        ).rejects.toMatchObject({ status: 422, details: [{ field: "roomId" }] });
    });
    it("rejects ROOM_BOOKING when room is already booked for overlapping time (409)", async () => {
        repository.hasRoomConflict.mockResolvedValue(true);
        await expect(
            service.create({ ...input, type: "ROOM_BOOKING", roomId }, actor),
        ).rejects.toMatchObject({ status: 409, details: [{ field: "roomId" }] });
        expect(repository.create).not.toHaveBeenCalled();
    });
    it("rejects assigning roomId to a non-ROOM_BOOKING event (422)", async () => {
        await expect(
            service.create({ ...input, type: "MEETING", roomId }, actor),
        ).rejects.toMatchObject({ status: 422, details: [{ field: "roomId" }] });
    });
});
