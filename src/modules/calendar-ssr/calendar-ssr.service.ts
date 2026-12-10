import { Temporal } from "@js-temporal/polyfill";
import { EventType } from "@prisma/client";

import { employeeService } from "#modules/employees/employee.service.js";
import { eventService } from "#modules/events/event.service.js";
import { roomsService } from "#modules/rooms/rooms.service.js";
import { monthBounds } from "#utils/event-time.util.js";

import type { CalendarQuery } from "#modules/events/event.types.js";
import type { JWT } from "#types/common.types.js";

export const calendarPageService = {
    async getPageData(query: CalendarQuery, actor: JWT | string) {
        const companyId = typeof actor === "string" ? actor : actor.companyId;
        const today = Temporal.Now.plainDateISO(query.timeZone);
        const month = query.month ?? today.toPlainYearMonth().toString();
        const { from, to } = monthBounds(month, query.timeZone);
        const [events, employees, rooms, roomTags] = await Promise.all([
            // The calendar is personal: only events the viewer authored or takes part in.
            eventService.getRange(
                {
                    from: from.toISOString(),
                    to: to.toISOString(),
                    timeZone: query.timeZone,
                    scope: "mine",
                },
                companyId,
                typeof actor === "string" ? undefined : { accountId: actor.userId, companyId },
            ),
            employeeService.getAll(actor),
            roomsService.getAll(companyId),
            roomsService.getTagCatalog(companyId),
        ]);
        return {
            currentDate: today.toString(),
            month,
            timeZone: query.timeZone,
            range: { from: from.toISOString(), to: to.toISOString() },
            events,
            eventTypes: Object.values(EventType),
            employees: employees.map(({ id, fullName, imageId, position }) => ({
                id,
                fullName,
                imageId,
                position,
            })),
            rooms: rooms.map(({ id, name, capacity, tags }) => ({
                id,
                name,
                capacity,
                tags,
            })),
            roomTags,
        };
    },
};
