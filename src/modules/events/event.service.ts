import { randomUUID } from "node:crypto";

import { HttpStatus } from "#constants/http-status.constants.js";
import { userAccountRepository } from "#modules/user-accounts/user-account.repository.js";
import { googleCalendarService } from "#services/google-calendar.service.js";
import { ApiError } from "#utils/error.util.js";
import { dayBounds, localDate, validEventRange } from "#utils/event-time.util.js";

import { ABSENCE_EVENT_TYPES, EVENT_MAX_RANGE_DAYS, EVENT_MESSAGES } from "./event.constants.js";
import { eventRepository } from "./event.repository.js";

import type { EventType, Prisma } from "@prisma/client";
import type { UserAccountRepository } from "#modules/user-accounts/user-account.repository.js";
import type {
    GoogleCalendarEventBody,
    GoogleCalendarService,
} from "#services/google-calendar.service.js";
import type { EventRepository } from "./event.repository.js";
import type {
    EventActor,
    EventCreateInput,
    EventUpdateInput,
    EventListInput,
    EventWrite,
} from "./event.types.js";

type StoredEvent = NonNullable<Awaited<ReturnType<EventRepository["getById"]>>>;
type SetUndo = (undo: () => Promise<void>) => void;
export type CalendarUndo = (() => Promise<void>) | null;

export type LeaveEventInput = {
    leaveRequestId: string;
    companyId: string;
    ownerAccountId: string;
    employeeId: string;
    type: EventType;
    title: string;
    description: string;
    startsAt: Date;
    endsAt: Date;
    timeZone: string;
};

// Google event IDs allow only base32hex characters; a UUID without dashes always fits.
export function toGoogleEventId(eventId: string): string {
    return eventId.replace(/-/g, "").toLowerCase();
}

export class EventService {
    constructor(
        private readonly repository: EventRepository = eventRepository,
        private readonly accounts: UserAccountRepository = userAccountRepository,
        private readonly calendar: GoogleCalendarService = googleCalendarService,
        private readonly now: () => Date = () => new Date(),
    ) {}

    // The actor is only needed for scope "mine"; the SSR page lists the whole company.
    async getRange(query: EventListInput, companyId: string, actor?: EventActor) {
        const person =
            query.scope === "mine" && actor
                ? {
                      accountId: actor.accountId,
                      employeeId:
                          (await this.accounts.getById(actor.accountId))?.employeeId ?? null,
                  }
                : undefined;
        if (query.date) {
            const { from, to } = dayBounds(query.date, query.timeZone);
            return await this.repository.getRange(from, to, companyId, person);
        }
        // HTTP and SSR validate the query before reaching this service.
        if (!query.from || !query.to)
            throw new ApiError(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "Provide date or both from and to.",
            );
        return await this.repository.getRange(
            new Date(query.from),
            new Date(query.to),
            companyId,
            person,
        );
    }

    async getParticipantEventsToday(employeeId: string, now = new Date()) {
        const from = new Date(now);
        from.setHours(0, 0, 0, 0);
        const to = new Date(from);
        to.setDate(to.getDate() + 1);

        return await this.repository.getParticipantRange(employeeId, from, to);
    }

    async getById(id: string, companyId: string, tx?: Prisma.TransactionClient) {
        const event = await this.repository.getById(id, companyId, tx);
        if (!event) throw new ApiError(HttpStatus.NOT_FOUND, EVENT_MESSAGES.NOT_FOUND);
        return event;
    }

    async create(input: EventCreateInput, actor: EventActor) {
        const account = await this.accounts.getById(actor.accountId);

        if (!account?.isActive || account.companyId !== actor.companyId)
            throw new ApiError(HttpStatus.UNAUTHORIZED, EVENT_MESSAGES.ACCOUNT_UNAVAILABLE);

        const { participantIds, startsAt, endsAt, roomId, ...fields } = input;
        const data: EventWrite = {
            ...fields,
            startsAt: new Date(startsAt),
            endsAt: new Date(endsAt),
            roomId: roomId ?? null,
        };
        this.assertNoDirectAbsence(data.type);
        this.assertNotBackdated(data);

        const id = randomUUID();
        const googleEventId = this.calendar.isEnabled() ? toGoogleEventId(id) : null;

        return await this.mutate(async (tx, setUndo) => {
            await this.checkSchedule(data, participantIds, actor.companyId, tx);
            const created = await this.repository.create(
                id,
                actor.accountId,
                actor.companyId,
                { ...data, googleEventId },
                participantIds,
                tx,
            );
            if (googleEventId) {
                await this.calendar.insertEvent(
                    googleEventId,
                    await this.toGoogleEvent(created, tx),
                );
                setUndo(() => this.calendar.deleteEvent(googleEventId));
            }
            return created;
        });
    }

    async update(id: string, input: EventUpdateInput, actor: EventActor) {
        return await this.mutate(async (tx, setUndo) => {
            const event = await this.ownedEvent(id, actor, tx);
            const data = this.updatedFields(event, input);
            if (data.type !== event.type) this.assertNoDirectAbsence(data.type);
            // An ongoing event keeps its past start; a moved start must not be backdated.
            if (data.startsAt.getTime() !== event.startsAt.getTime()) this.assertNotBackdated(data);
            if (this.hasEnded(data)) this.throwPastDate("endsAt");
            const ids = input.participantIds ?? this.participantIds(event);
            return await this.save(event, data, ids, tx, setUndo);
        });
    }

    async delete(id: string, confirmationTitle: string, actor: EventActor) {
        await this.mutate(async (tx, setUndo) => {
            const event = await this.ownedEvent(id, actor, tx);
            if (confirmationTitle !== event.title) {
                throw new ApiError(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    EVENT_MESSAGES.CONFIRMATION_MISMATCH,
                    [{ field: "confirmationTitle", message: EVENT_MESSAGES.CONFIRMATION_MISMATCH }],
                );
            }
            const { googleEventId } = event;
            const restore =
                googleEventId && this.calendar.isEnabled()
                    ? await this.toGoogleEvent(event, tx)
                    : null;
            await this.repository.delete(id, actor.companyId, tx);
            if (googleEventId && restore) {
                await this.calendar.deleteEvent(googleEventId);
                setUndo(() => this.calendar.insertEvent(googleEventId, restore));
            }
        });
    }

    async addParticipants(id: string, participantIds: string[], actor: EventActor) {
        return await this.mutate(async (tx, setUndo) => {
            const event = await this.ownedEvent(id, actor, tx);
            const ids = [...new Set([...this.participantIds(event), ...participantIds])];
            return await this.save(event, this.updatedFields(event, {}), ids, tx, setUndo);
        });
    }

    async removeParticipant(id: string, employeeId: string, actor: EventActor) {
        return await this.mutate(async (tx, setUndo) => {
            const event = await this.ownedEvent(id, actor, tx);
            const before = this.participantIds(event);
            if (!before.includes(employeeId))
                throw new ApiError(HttpStatus.NOT_FOUND, EVENT_MESSAGES.NOT_PARTICIPANT);
            const ids = before.filter((value) => value !== employeeId);
            return await this.save(event, this.updatedFields(event, {}), ids, tx, setUndo);
        });
    }

    /*
     * Absence of an approved leave request, written inside the request's transaction: past days
     * and other events of the employee do not block it, since the request was already checked.
     * Returns how to take the Google copy back if that transaction fails afterwards.
     */
    async createLeaveEvent(
        input: LeaveEventInput,
        tx: Prisma.TransactionClient,
    ): Promise<CalendarUndo> {
        const { leaveRequestId, companyId, ownerAccountId, employeeId, ...data } = input;
        // A request has at most one event, so its id is reused: a retried transaction writes
        // the same Google event instead of leaving a stray copy.
        const id = leaveRequestId;
        const googleEventId = this.calendar.isEnabled() ? toGoogleEventId(id) : null;
        const created = await this.repository.create(
            id,
            ownerAccountId,
            companyId,
            { ...data, roomId: null, googleEventId, leaveRequestId },
            [employeeId],
            tx,
        );
        if (!googleEventId) return null;

        await this.calendar.insertEvent(googleEventId, await this.toGoogleEvent(created, tx));
        return () => this.calendar.deleteEvent(googleEventId);
    }

    // Removes the absence of a cancelled leave request, if it has one.
    async deleteLeaveEvent(
        leaveRequestId: string,
        companyId: string,
        tx: Prisma.TransactionClient,
    ): Promise<CalendarUndo> {
        const event = await this.repository.getByLeaveRequest(leaveRequestId, companyId, tx);
        if (!event) return null;

        const { googleEventId } = event;
        const restore =
            googleEventId && this.calendar.isEnabled() ? await this.toGoogleEvent(event, tx) : null;
        await this.repository.delete(event.id, companyId, tx);
        if (!googleEventId || !restore) return null;

        await this.calendar.deleteEvent(googleEventId);
        return () => this.calendar.insertEvent(googleEventId, restore);
    }

    /*
     * The database stays authoritative; Google is written last inside the transaction so a
     * Google failure rolls the database back. If the database still fails afterwards (commit
     * or exhausted retries), the recorded undo restores Google on a best-effort basis.
     */
    private async mutate<T>(
        operation: (tx: Prisma.TransactionClient, setUndo: SetUndo) => Promise<T>,
    ): Promise<T> {
        let undo: (() => Promise<void>) | undefined;
        // Every retry starts from the same committed state, so the first undo stays valid.
        const setUndo: SetUndo = (value) => {
            undo ??= value;
        };
        try {
            return await this.repository.transaction((tx) => operation(tx, setUndo));
        } catch (error: unknown) {
            if (undo) await undo().catch(() => undefined);
            throw error;
        }
    }

    private async save(
        event: StoredEvent,
        data: EventWrite,
        ids: string[],
        tx: Prisma.TransactionClient,
        setUndo: SetUndo,
    ) {
        await this.checkSchedule(data, ids, event.companyId, tx, event.id);
        // Events created before the sync (or while it was disabled) get mirrored on first edit.
        const googleEventId =
            event.googleEventId ?? (this.calendar.isEnabled() ? toGoogleEventId(event.id) : null);
        const updated = await this.repository.update(
            event.id,
            event.companyId,
            { ...data, googleEventId },
            ids,
            tx,
        );
        if (googleEventId && this.calendar.isEnabled()) {
            const previous = event.googleEventId ? await this.toGoogleEvent(event, tx) : null;
            await this.calendar.updateEvent(googleEventId, await this.toGoogleEvent(updated, tx));
            setUndo(() =>
                previous
                    ? this.calendar.updateEvent(googleEventId, previous)
                    : this.calendar.deleteEvent(googleEventId),
            );
        }
        return updated;
    }

    /*
     * Participants with an active account are invited by their login email, so the event shows
     * up in their own Google Calendar. Tenant, owner, type and all participant IDs (including
     * employees without an account) live in private properties visible only to the CRM account.
     */
    private async toGoogleEvent(
        event: StoredEvent,
        tx: Prisma.TransactionClient,
    ): Promise<GoogleCalendarEventBody> {
        const ids = this.participantIds(event);
        const emails = await this.repository.getAttendeeEmails(ids, event.companyId, tx);
        // Google silently drops private properties whose key exceeds 44 characters.
        const participants = Object.fromEntries(
            ids.map((employeeId) => [`employee_${employeeId.replace(/-/g, "")}`, "1"]),
        );
        return {
            summary: event.title,
            description: event.description,
            start: { dateTime: event.startsAt.toISOString(), timeZone: event.timeZone },
            end: { dateTime: event.endsAt.toISOString(), timeZone: event.timeZone },
            attendees: emails.map((email) => ({ email })),
            extendedProperties: {
                private: {
                    crmEventId: event.id,
                    companyId: event.companyId,
                    ownerAccountId: event.ownerAccountId,
                    type: event.type,
                    ...participants,
                },
            },
        };
    }

    private async ownedEvent(id: string, actor: EventActor, tx: Prisma.TransactionClient) {
        const event = await this.getById(id, actor.companyId, tx);
        if (event.ownerAccountId !== actor.accountId)
            throw new ApiError(HttpStatus.NOT_FOUND, EVENT_MESSAGES.NOT_FOUND);
        if (event.leaveRequestId) {
            throw new ApiError(HttpStatus.CONFLICT, EVENT_MESSAGES.LEAVE_MANAGED);
        }
        this.assertNotEnded(event);
        return event;
    }

    // The leave request is the source of an absence: it is created on approval, not here.
    // Absence events created before leave requests existed can still be edited and deleted.
    private assertNoDirectAbsence(type: string) {
        if (ABSENCE_EVENT_TYPES.has(type)) {
            throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, EVENT_MESSAGES.ABSENCE_VIA_LEAVE, [
                { field: "type", message: EVENT_MESSAGES.ABSENCE_VIA_LEAVE },
            ]);
        }
    }

    private participantIds(event: StoredEvent) {
        return event.participants.map(({ employee }) => employee.id);
    }

    private updatedFields(event: StoredEvent, input: EventUpdateInput): EventWrite {
        const type = input.type ?? event.type;
        const roomId =
            input.roomId !== undefined
                ? input.roomId
                : type === "ROOM_BOOKING"
                  ? event.roomId
                  : null;
        return {
            type,
            title: input.title ?? event.title,
            description: input.description ?? event.description,
            timeZone: input.timeZone ?? event.timeZone,
            startsAt: input.startsAt === undefined ? event.startsAt : new Date(input.startsAt),
            endsAt: input.endsAt === undefined ? event.endsAt : new Date(input.endsAt),
            roomId,
        };
    }

    // Backdating is judged by calendar date in the event's zone, so earlier today is still allowed.
    private assertNotBackdated(data: Pick<EventWrite, "startsAt" | "timeZone">) {
        if (localDate(data.startsAt, data.timeZone) < localDate(this.now(), data.timeZone))
            this.throwPastDate("startsAt");
    }

    // An event has ended when its last local day (the end is exclusive) is before today.
    private hasEnded(data: Pick<EventWrite, "endsAt" | "timeZone">) {
        const lastMoment = new Date(data.endsAt.getTime() - 1);
        return localDate(lastMoment, data.timeZone) < localDate(this.now(), data.timeZone);
    }

    private throwPastDate(field: "startsAt" | "endsAt"): never {
        throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, EVENT_MESSAGES.PAST_DATE, [
            { field, message: EVENT_MESSAGES.PAST_DATE },
        ]);
    }

    // Finished events are history: they can no longer be edited, deleted or re-staffed.
    private assertNotEnded(event: StoredEvent) {
        if (this.hasEnded(event)) {
            throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, EVENT_MESSAGES.PAST_EVENT_LOCKED);
        }
    }

    private async checkSchedule(
        data: EventWrite,
        ids: string[],
        companyId: string,
        tx: Prisma.TransactionClient,
        excludeId?: string,
    ) {
        const multiDay = ABSENCE_EVENT_TYPES.has(data.type)
            ? { maxDays: EVENT_MAX_RANGE_DAYS }
            : undefined;
        if (!validEventRange(data.startsAt, data.endsAt, data.timeZone, multiDay)) {
            throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, EVENT_MESSAGES.DATE_RANGE, [
                { field: "endsAt", message: EVENT_MESSAGES.DATE_RANGE },
            ]);
        }
        if (ids.length < 1 || ids.length > 200) {
            throw new ApiError(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "An event must have between 1 and 200 participants.",
                [{ field: "participantIds", message: "Choose between 1 and 200 employees." }],
            );
        }
        const employees = await this.repository.getEmployees(ids, companyId, tx);
        if (employees.length !== ids.length) {
            throw new ApiError(HttpStatus.NOT_FOUND, EVENT_MESSAGES.EMPLOYEE_NOT_FOUND);
        }
        if (
            await this.repository.hasConflict(
                ids,
                data.startsAt,
                data.endsAt,
                companyId,
                tx,
                excludeId,
            )
        ) {
            throw new ApiError(HttpStatus.CONFLICT, EVENT_MESSAGES.CONFLICT);
        }
        await this.checkRoomBooking(data, companyId, tx, excludeId);
    }

    private async checkRoomBooking(
        data: EventWrite,
        companyId: string,
        tx: Prisma.TransactionClient,
        excludeId?: string,
    ) {
        if (data.type !== "ROOM_BOOKING") {
            if (data.roomId !== null) {
                throw new ApiError(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    EVENT_MESSAGES.ROOM_ONLY_FOR_BOOKING,
                    [{ field: "roomId", message: EVENT_MESSAGES.ROOM_ONLY_FOR_BOOKING }],
                );
            }
            return;
        }
        if (!data.roomId) {
            throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, EVENT_MESSAGES.ROOM_REQUIRED, [
                { field: "roomId", message: EVENT_MESSAGES.ROOM_REQUIRED },
            ]);
        }
        const room = await this.repository.getRoom(data.roomId, companyId, tx);
        if (!room) {
            throw new ApiError(HttpStatus.NOT_FOUND, EVENT_MESSAGES.ROOM_NOT_FOUND);
        }
        if (
            await this.repository.hasRoomConflict(
                data.roomId,
                data.startsAt,
                data.endsAt,
                companyId,
                tx,
                excludeId,
            )
        ) {
            throw new ApiError(HttpStatus.CONFLICT, EVENT_MESSAGES.ROOM_CONFLICT, [
                { field: "roomId", message: EVENT_MESSAGES.ROOM_CONFLICT },
            ]);
        }
    }
}

export const eventService = new EventService();
