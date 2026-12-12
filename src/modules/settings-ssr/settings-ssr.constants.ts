import type { Role } from "@prisma/client";

export const PAGE_PATH = { SETTINGS: "pages/settings" };

export const PAGE_DATA = {
    SETTINGS: { css: "settings", js: "settings", activePage: "settings", hideBrand: true },
};

// Same roles that may change time types, leave policies and rooms through the API.
export const SETTINGS_ROLES = ["OWNER", "MANAGER"] as const satisfies readonly Role[];

export const SETTINGS_TABS = ["work", "leave"] as const;
