export const PREDEFINED_ROOM_TAGS = [
    "Projector",
    "Whiteboard",
    "Air conditioning",
    "TV/Display",
    "Video conferencing",
    "Speakerphone",
    "Soundproof",
    "Power outlets",
    "HDMI / USB-C",
    "Wireless casting",
    "Ethernet",
    "Flipchart",
    "Natural light",
    "Wheelchair accessible",
    "Phone booth",
    "Interactive board",
] as const;

export const ROOM_MESSAGES = {
    CREATED: "Room created successfully.",
    UPDATED: "Room updated successfully.",
    DELETED: "Room deleted successfully.",
    NOT_FOUND: "Room not found.",
    NAME_EXISTS: "A room with this name or number already exists in the company.",
    FUTURE_BOOKINGS_CONFIRM:
        "This room has upcoming bookings. Confirm deletion to remove the room and unlink it from those events.",
    TRANSACTION_CONFLICT: "Rooms changed concurrently. Please try again.",
} as const;

export const ROOM_TRANSACTION_MAX_ATTEMPTS = 3;
