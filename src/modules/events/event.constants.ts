export const EVENT_MESSAGES = {
    CREATED: "Event created successfully.",
    UPDATED: "Event updated successfully.",
    DELETED: "Event deleted successfully.",
    PARTICIPANTS_UPDATED: "Event participants updated successfully.",
    NOT_FOUND: "Event not found.",
    NOT_OWNER: "Only the event owner can modify this event.",
    EMPLOYEE_NOT_FOUND: "One or more participants do not exist.",
    ACCOUNT_UNAVAILABLE: "An active account is required.",
    CONFLICT: "One or more participants already have an event at this time.",
    ROOM_REQUIRED: "Select a room for a room booking.",
    ROOM_NOT_FOUND: "Selected room does not exist.",
    ROOM_CONFLICT: "This room is already booked for the selected time.",
    ROOM_ONLY_FOR_BOOKING: "Rooms can only be assigned to Room Booking events.",
    TRANSACTION_CONFLICT: "The schedule changed concurrently. Please try again.",
    CONFIRMATION_MISMATCH: "Enter the exact event title to confirm deletion.",
    NOT_PARTICIPANT: "Employee is not a participant of this event.",
    PAST_DATE: "Events cannot be created or moved to a date before today.",
    PAST_EVENT_LOCKED: "Past events cannot be changed or deleted.",
    LEAVE_MANAGED: "This absence belongs to a leave request; cancel the request instead.",
    ABSENCE_VIA_LEAVE: "Absences are requested as leave requests and appear once approved.",
    DATE_RANGE:
        "Event must start before it ends. Meetings and room bookings must stay within one local day and cannot last a full day; absences may last up to 366 days.",
};

// Absences belong to one person and may span several days; other types stay within one day.
export const ABSENCE_EVENT_TYPES: ReadonlySet<string> = new Set([
    "LEAVE",
    "SICK_LEAVE",
    "VACATION",
    "TIME_OFF",
]);

export const EVENT_TRANSACTION_MAX_ATTEMPTS = 3;
// Google Calendar writes run inside the transaction, so it outlives their request timeouts.
export const EVENT_TRANSACTION_TIMEOUT_MS = 30_000;
export const EVENT_TRANSACTION_MAX_WAIT_MS = 5_000;
export const EVENT_MAX_RANGE_DAYS = 366;
