export const PAGE_PATH = {
    LOGIN: "pages/login",
    HOME: "pages/home",
    PROFILE: "pages/profile",
    COMING_SOON: "pages/coming-soon",
};
export const PAGE_DATA = {
    LOGIN: { css: "login", js: "login", activePage: "login" },
    HOME: { css: "home", js: "", activePage: "home" },
    PROFILE: { css: "profile", js: "profile", activePage: "profile" },
};

// The profile shows the latest requests at once and loads older balance history on demand.
export const LEAVE_BANK_LIMITS = {
    REQUESTS: 100,
    TRANSACTIONS: 10,
};
