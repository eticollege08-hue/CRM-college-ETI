const root = document.querySelector("[data-calendar]");
if (root) {
    const LOCALE = "en-GB";
    const TYPE_LABELS = {
        MEETING: "Meeting",
        LEAVE: "Leave",
        SICK_LEAVE: "Sick Leave",
        VACATION: "Vacation",
        TIME_OFF: "Time Off",
        ROOM_BOOKING: "Room Booking",
    };
    const ALL_DAY_START = "00:00";
    const ALL_DAY_END = "23:59";
    const grid = document.querySelector("#calendar-grid");
    const title = document.querySelector("#period-title");
    const state = document.querySelector("#calendar-state");
    const typeDialog = document.querySelector("#type-dialog");
    const dialog = document.querySelector("#event-dialog");
    const membersDialog = document.querySelector("#members-dialog");
    const detailDialog = document.querySelector("#event-detail-dialog");
    const deleteDialog = document.querySelector("#delete-dialog");
    const form = document.querySelector("#event-form");
    const formMessage = document.querySelector("#event-form-message");
    const memberOptions = document.querySelector("#member-options");
    const memberChips = document.querySelector("#member-chips");
    const membersField = document.querySelector("#members-field");
    const endDateField = document.querySelector("#end-date-field");
    const whenRow = document.querySelector(".event-when");
    const addYourselfButton = document.querySelector("#add-yourself");
    const deleteInput = document.querySelector("#delete-confirmation");
    const deleteButton = document.querySelector("#confirm-delete");
    const timeZone = root.dataset.timeZone || "UTC";
    const ownEmployeeId = root.dataset.employeeId || "";
    const roomsBootstrapEl = document.querySelector("#calendar-rooms-bootstrap");
    const roomsBootstrap = roomsBootstrapEl ? JSON.parse(roomsBootstrapEl.textContent || "{}") : {};
    const rooms = Array.isArray(roomsBootstrap.rooms) ? roomsBootstrap.rooms : [];
    const roomTags = Array.isArray(roomsBootstrap.roomTags?.all) ? roomsBootstrap.roomTags.all : [];
    const roomField = document.querySelector("#room-field");
    const roomSummary = document.querySelector("#room-summary");
    const roomsDialog = document.querySelector("#rooms-dialog");
    const roomSearch = document.querySelector("#room-search");
    const roomFilterReset = document.querySelector("#room-filter-reset");
    const roomCount = document.querySelector("#room-count");
    const applyRoomButton = document.querySelector("#apply-room");
    const roomFilterCapacity = document.querySelector("#room-filter-capacity");
    const roomFilterTags = document.querySelector("#room-filter-tags");
    const roomSelectorList = document.querySelector("#room-selector-list");
    const roomCapacityWarning = document.querySelector("#room-capacity-warning");
    const events = new Map();
    const selectedMembers = new Map();
    const selectedRoomFilterTags = new Set();
    let selectedRoomId = null;
    // The dialog edits a draft choice; the form keeps its room until "Select room" is pressed.
    let pendingRoomId = null;
    let cursor = root.dataset.today?.startsWith(root.dataset.month)
        ? new Date(`${root.dataset.today}T12:00:00`)
        : new Date(`${root.dataset.month}-01T12:00:00`);
    let miniCursor = new Date(cursor.getFullYear(), cursor.getMonth(), 1, 12);
    let editing = null;
    let deleting = null;

    const formatDate = (date, options) =>
        new Intl.DateTimeFormat(LOCALE, { ...options, timeZone }).format(date);
    const formatTime = (date, zone = timeZone) =>
        new Intl.DateTimeFormat(LOCALE, {
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
            timeZone: zone,
        }).format(date);
    const dateKey = (date) => {
        const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
        }).formatToParts(date);
        const part = (type) => parts.find((item) => item.type === type)?.value || "";
        return `${part("year")}-${part("month")}-${part("day")}`;
    };
    // Calendar cells are local noon dates, so their key must not be shifted by the page time zone.
    const cellKey = (date) =>
        `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const dayAt = (date, delta) => {
        const value = new Date(date);
        value.setDate(value.getDate() + delta);
        return value;
    };
    const mondayOffset = (date) => (date.getDay() + 6) % 7;
    const localInput = (iso, zone = timeZone) => {
        const parts = new Intl.DateTimeFormat("sv-SE", {
            timeZone: zone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
        }).format(new Date(iso));
        return parts.replace(" ", "T");
    };
    const inputToIso = (value, zone = timeZone) => {
        const [date, time] = value.split("T");
        const [year, month, day] = date.split("-").map(Number);
        const [hour, minute] = time.split(":").map(Number);
        const local = new Date(Date.UTC(year, month - 1, day, hour, minute));
        const parts = new Intl.DateTimeFormat("en-GB", {
            timeZone: zone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
        }).formatToParts(local);
        const get = (key) => Number(parts.find((part) => part.type === key)?.value);
        const represented = Date.UTC(
            get("year"),
            get("month") - 1,
            get("day"),
            get("hour"),
            get("minute"),
            get("second"),
        );
        return new Date(local.getTime() - (represented - local.getTime())).toISOString();
    };
    // The API has no all-day flag, so whole local days are shown as "All day": 00:00–23:59 for
    // one-day events, or midnight to midnight (exclusive end) for absences spanning days.
    const isAllDay = (event) => {
        const zone = event.timeZone || timeZone;
        const [startDate, startTime] = localInput(event.startsAt, zone).split("T");
        const [endDate, endTime] = localInput(event.endsAt, zone).split("T");
        if (startTime !== ALL_DAY_START) return false;
        if (startDate === endDate) return endTime >= ALL_DAY_END;
        return endTime === ALL_DAY_START;
    };
    const addDays = (isoDate, days) => {
        const [year, month, day] = isoDate.split("-").map(Number);
        return cellKey(new Date(year, month - 1, day + days, 12));
    };
    // New events cannot start before today (the server enforces the same rule).
    const isPastKey = (key) => key < root.dataset.today;
    // Start of the event being edited: an ongoing event keeps its past start unless it is moved.
    let initialStart = null;
    const startKey = () => `${form.elements.date.value}T${form.elements.startTime.value}`;
    // Last local day an event occupies; an exclusive midnight end belongs to the previous day.
    const lastDayKey = (event) => dateKey(new Date(new Date(event.endsAt).getTime() - 1));

    function add(parent, tag, className, text) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text) element.textContent = text;
        parent.append(element);
        return element;
    }
    async function request(url, options = {}) {
        const response = await fetch(url, {
            credentials: "same-origin",
            headers: {
                Accept: "application/json",
                ...(options.body ? { "Content-Type": "application/json" } : {}),
            },
            ...options,
        });
        const result = await response.json().catch(() => ({}));
        // The session ended while the page was open: sign in again and come back here.
        if (response.status === 401) {
            const params = new URLSearchParams({
                next: `${window.location.pathname}${window.location.search}`,
                reason: "expired",
            });
            window.location.assign(`/login?${params}`);
            return new Promise(() => {});
        }
        if (!response.ok) {
            const error = new Error(result.message || "Could not complete the request.");
            error.status = response.status;
            error.details = result.details || [];
            throw error;
        }
        return result;
    }

    function showToast(kind, heading, text) {
        const container = document.querySelector("#calendar-toasts");
        const toast = add(container, "div", `cal-toast${kind === "error" ? " is-error" : ""}`);
        toast.setAttribute("role", kind === "error" ? "alert" : "status");
        const copy = add(toast, "div");
        add(copy, "strong", "", heading);
        add(copy, "span", "", text);
        const close = add(toast, "button", "cal-close");
        close.type = "button";
        close.setAttribute("aria-label", "Dismiss notification");
        const remove = () => toast.remove();
        close.addEventListener("click", remove);
        window.setTimeout(remove, 6000);
    }

    // Six rows fit every month, so the grid height never changes between months.
    const GRID_DAYS = 42;
    function visibleDates() {
        const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1, 12);
        const start = dayAt(first, -mondayOffset(first));
        return Array.from({ length: GRID_DAYS }, (_, index) => dayAt(start, index));
    }
    function eventLabel(event) {
        const roomSuffix = event.room?.name ? ` · ${event.room.name}` : "";
        if (isAllDay(event)) return `All day ${event.title}${roomSuffix}`;
        const start = formatTime(new Date(event.startsAt));
        const end = formatTime(new Date(event.endsAt));
        return `${start}-${end} ${event.title}${roomSuffix}`;
    }
    function addEventChip(parent, event) {
        const item = add(parent, "button", `calendar-event event-${event.type.toLowerCase()}`);
        item.type = "button";
        add(item, "span", "", eventLabel(event));
        const roomPart = event.room?.name ? ` [Room: ${event.room.name}]` : "";
        item.title = `${event.title}${roomPart}${event.description ? ` — ${event.description}` : ""}`;
        item.addEventListener("click", () => {
            closeDayPopover();
            showDetails(event);
        });
    }

    /* "N more" opens all events of the day above the grid, so rows never change height. */
    let openPopover = null;
    function closeDayPopover() {
        if (!openPopover) return;
        openPopover.cell.classList.remove("has-popover");
        openPopover.element.remove();
        openPopover.trigger.setAttribute("aria-expanded", "false");
        openPopover = null;
    }
    function openDayPopover(cell, trigger, date, dayEvents, alignBottom) {
        closeDayPopover();
        const popover = add(cell, "div", `calendar-day-popover${alignBottom ? " is-bottom" : ""}`);
        popover.setAttribute("role", "dialog");
        popover.setAttribute("aria-label", formatDate(date, { dateStyle: "full" }));
        const head = add(popover, "div", "calendar-day-popover-head");
        add(
            head,
            "span",
            "",
            formatDate(date, { weekday: "short", day: "numeric", month: "short" }),
        );
        const close = add(head, "button", "cal-close");
        close.type = "button";
        close.setAttribute("aria-label", "Close");
        close.addEventListener("click", () => {
            closeDayPopover();
            trigger.focus();
        });
        for (const event of dayEvents) addEventChip(popover, event);
        cell.classList.add("has-popover");
        trigger.setAttribute("aria-expanded", "true");
        openPopover = { cell, element: popover, trigger };
        close.focus();
    }
    document.addEventListener("click", (event) => {
        if (
            openPopover &&
            !openPopover.element.contains(event.target) &&
            event.target !== openPopover.trigger
        )
            closeDayPopover();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !openPopover) return;
        const { trigger } = openPopover;
        closeDayPopover();
        trigger.focus();
    });

    function paint({ loading = false, reveal = false } = {}) {
        closeDayPopover();
        const days = visibleDates();
        const rows = days.length / 7;
        title.textContent = formatDate(cursor, { month: "long", year: "numeric" });
        paintMini();
        grid.replaceChildren();
        grid.classList.toggle("is-loading", loading);
        grid.classList.toggle("is-revealing", reveal);
        grid.classList.remove("is-fading");
        grid.setAttribute("aria-busy", String(loading));
        for (const weekday of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"])
            add(grid, "div", "calendar-weekday", weekday);
        const visibleEvents = loading ? [] : [...events.values()];
        for (const [index, date] of days.entries()) {
            const key = cellKey(date);
            const outside = date.getMonth() !== cursor.getMonth();
            const classes = ["calendar-day"];
            if (key === root.dataset.today) classes.push("is-today");
            if (outside) classes.push("is-outside");
            if (date.getDay() === 0 || date.getDay() === 6) classes.push("is-weekend");
            const cell = add(grid, "section", classes.join(" "));
            // Clicking empty space in a cell (or its day number) creates an event on that date;
            // past days cannot get new events, so they are not clickable.
            const past = isPastKey(key);
            if (past) cell.classList.add("is-past");
            const dayNumber = add(cell, "button", "calendar-day-number", String(date.getDate()));
            dayNumber.type = "button";
            dayNumber.disabled = past;
            dayNumber.setAttribute(
                "aria-label",
                past
                    ? formatDate(date, { dateStyle: "full" })
                    : `Create event on ${formatDate(date, { dateStyle: "full" })}`,
            );
            cell.addEventListener("click", (event) => {
                if (past) return;
                if (event.target.closest(".calendar-event, .calendar-more, .calendar-day-popover"))
                    return;
                openCreate(date);
            });
            if (loading) {
                // Neighbouring months' days also show events, so they get a placeholder too.
                add(cell, "span", "calendar-skeleton");
                add(cell, "span", "calendar-skeleton short");
                continue;
            }
            const dayEvents = visibleEvents
                .filter((event) => {
                    const startKey = dateKey(new Date(event.startsAt));
                    return startKey <= key && lastDayKey(event) >= key;
                })
                .sort((first, second) => first.startsAt.localeCompare(second.startsAt));
            // The events sit in their own box so they centre between the day number and "N more".
            const eventsBox = add(cell, "div", "calendar-day-events");
            for (const event of dayEvents.slice(0, 2)) addEventChip(eventsBox, event);
            if (dayEvents.length > 2) {
                const more = add(cell, "button", "calendar-more", `${dayEvents.length - 2} more`);
                more.type = "button";
                more.setAttribute("aria-haspopup", "dialog");
                more.setAttribute("aria-expanded", "false");
                const isLastRow = Math.floor(index / 7) === rows - 1;
                more.addEventListener("click", () => {
                    if (openPopover?.trigger === more) closeDayPopover();
                    else openDayPopover(cell, more, date, dayEvents, isLastRow && rows > 1);
                });
            }
        }
        if (loading) {
            state.hidden = true;
            return;
        }
        state.hidden = visibleEvents.length > 0;
        if (!state.hidden) paintEmptyState();
    }
    function paintEmptyState() {
        state.replaceChildren();
        const card = add(state, "div", "calendar-empty");
        const icon = add(card, "span", "calendar-empty-icon");
        const image = add(icon, "img");
        image.src = "/icons/calendar/empty-calendar.svg";
        image.width = 28;
        image.height = 28;
        image.alt = "";
        const copy = add(card, "div", "calendar-empty-copy");
        add(copy, "strong", "", "No events for this month");
        add(copy, "span", "", 'Click "Create event" to add a new event');
    }
    function paintMini() {
        const miniTitle = document.querySelector("#mini-title");
        const dates = document.querySelector("#mini-dates");
        miniTitle.textContent = formatDate(miniCursor, { month: "long", year: "numeric" });
        dates.replaceChildren();
        for (let blank = 0; blank < mondayOffset(miniCursor); blank += 1) add(dates, "span");
        const daysInMonth = new Date(
            miniCursor.getFullYear(),
            miniCursor.getMonth() + 1,
            0,
        ).getDate();
        for (let day = 1; day <= daysInMonth; day += 1) {
            const date = new Date(miniCursor.getFullYear(), miniCursor.getMonth(), day, 12);
            const cellWrap = add(dates, "span");
            const button = add(cellWrap, "button", "", String(day));
            button.type = "button";
            button.setAttribute("aria-label", formatDate(date, { dateStyle: "full" }));
            if (cellKey(date) === cellKey(cursor)) {
                button.classList.add("is-selected");
                button.setAttribute("aria-current", "date");
            }
            if (cellKey(date) === root.dataset.today) button.classList.add("is-today");
            button.addEventListener("click", () => {
                cursor = new Date(date);
                load();
            });
        }
    }
    // The skeleton stays visible for a short minimum time so fast responses do not flicker,
    // then fades out (keep in sync with the .is-fading transition in calendar.css).
    const MIN_LOADING_MS = 300;
    const SKELETON_FADE_MS = 200;
    const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
    async function fadeOutSkeleton(token) {
        grid.classList.add("is-fading");
        await wait(SKELETON_FADE_MS);
        return token === loadToken;
    }
    let loadToken = 0;
    async function load() {
        const token = ++loadToken;
        miniCursor = new Date(cursor.getFullYear(), cursor.getMonth(), 1, 12);
        paint({ loading: true });
        try {
            const days = visibleDates();
            const from = inputToIso(`${cellKey(days[0])}T00:00`, timeZone);
            const to = inputToIso(`${cellKey(dayAt(days[days.length - 1], 1))}T00:00`, timeZone);
            // The calendar is personal: only events the viewer authored or takes part in.
            const query = new URLSearchParams({ from, to, timeZone, scope: "mine" });
            const [result] = await Promise.all([
                request(`/api/events?${query}`),
                wait(MIN_LOADING_MS),
            ]);
            // A newer navigation already started its own request; drop this stale result.
            if (token !== loadToken || !(await fadeOutSkeleton(token))) return;
            events.clear();
            for (const event of result.events || []) events.set(event.id, event);
            paint({ reveal: true });
        } catch {
            if (token !== loadToken || !(await fadeOutSkeleton(token))) return;
            events.clear();
            paint({ reveal: true });
            state.hidden = true;
            showToast("error", "Failed to load events", "Something went wrong. Please try again.");
        }
    }

    /* Event type: chosen in the type dialog before the form opens, then fixed for the form. */
    // Absences belong to one person, so the author is the only participant and members are hidden.
    const ABSENCE_TYPES = new Set(["LEAVE", "SICK_LEAVE", "VACATION", "TIME_OFF"]);
    const isAbsence = (type) => ABSENCE_TYPES.has(type);
    function setType(type) {
        form.elements.type.value = type;
        document.querySelector("#event-type-label").textContent = TYPE_LABELS[type] || type;
        document.querySelector("#event-type-badge .type-dot").className =
            `type-dot type-${type.toLowerCase()}`;
        membersField.hidden = isAbsence(type);
        // Only absences may span several days, so only they get an end date.
        endDateField.hidden = !isAbsence(type);
        if (roomField) {
            roomField.hidden = type !== "ROOM_BOOKING";
            if (type === "ROOM_BOOKING") {
                renderRoomSummary();
                syncRoomCapacityWarning();
            } else if (roomCapacityWarning) {
                roomCapacityWarning.hidden = true;
            }
        }
    }

    function syncRoomCapacityWarning() {
        if (!roomCapacityWarning) return;
        if (form.elements.type.value !== "ROOM_BOOKING" || !selectedRoomId) {
            roomCapacityWarning.hidden = true;
            return;
        }
        const room = rooms.find((item) => item.id === selectedRoomId);
        if (room && selectedMembers.size > room.capacity) {
            roomCapacityWarning.textContent = `Warning: Room "${room.name}" has capacity for ${room.capacity}, but ${selectedMembers.size} participant(s) are selected.`;
            roomCapacityWarning.hidden = false;
        } else {
            roomCapacityWarning.hidden = true;
        }
    }

    const seatsLabel = (capacity) => `${capacity} ${capacity === 1 ? "seat" : "seats"}`;

    function appendRoomTags(parent, room) {
        if (!room.tags || room.tags.length === 0) return;
        const tagsRow = add(parent, "div", "room-option-tags");
        for (const tag of room.tags) add(tagsRow, "span", "room-option-tag", tag);
    }

    // The form shows only the chosen room (or a button to choose one); filtering lives in the dialog.
    function renderRoomSummary() {
        if (!roomSummary) return;
        roomSummary.replaceChildren();
        const room = rooms.find((item) => item.id === selectedRoomId);
        if (!room) {
            const choose = add(
                roomSummary,
                "button",
                "member-chip member-chip-add",
                "+ Choose room",
            );
            choose.type = "button";
            choose.id = "open-rooms";
            choose.addEventListener("click", openRooms);
            return;
        }
        const card = add(roomSummary, "div", "room-summary-card");
        const info = add(card, "div", "room-summary-info");
        const top = add(info, "div", "room-option-top");
        add(top, "strong", "", room.name);
        add(top, "span", "room-option-cap", seatsLabel(room.capacity));
        appendRoomTags(info, room);
        const change = add(card, "button", "room-summary-change", "Change");
        change.type = "button";
        change.id = "open-rooms";
        change.addEventListener("click", openRooms);
    }

    function openRooms() {
        pendingRoomId = selectedRoomId;
        if (roomSearch) roomSearch.value = "";
        if (roomFilterCapacity) roomFilterCapacity.value = "";
        selectedRoomFilterTags.clear();
        renderRoomFilters();
        renderRoomList();
        roomsDialog.showModal();
    }

    function applyRoom() {
        if (!pendingRoomId) return;
        selectedRoomId = pendingRoomId;
        setFieldError("room", "");
        renderRoomSummary();
        syncRoomCapacityWarning();
        roomsDialog.close();
        document.querySelector("#open-rooms")?.focus();
    }

    function renderRoomFilters() {
        if (!roomFilterTags) return;
        roomFilterTags.replaceChildren();
        const allTags = [...new Set([...roomTags, ...rooms.flatMap((room) => room.tags || [])])];
        roomFilterTags.closest(".room-filter-group").hidden = allTags.length === 0;
        for (const tag of allTags) {
            const btn = document.createElement("button");
            btn.type = "button";
            const active = selectedRoomFilterTags.has(tag);
            btn.className = `room-filter-chip${active ? " is-active" : ""}`;
            btn.textContent = tag;
            btn.setAttribute("aria-pressed", String(active));
            btn.addEventListener("click", () => {
                if (selectedRoomFilterTags.has(tag)) selectedRoomFilterTags.delete(tag);
                else selectedRoomFilterTags.add(tag);
                renderRoomFilters();
                renderRoomList();
            });
            roomFilterTags.append(btn);
        }
    }

    function renderRoomList() {
        if (!roomSelectorList) return;
        roomSelectorList.replaceChildren();
        const minCap = Number(roomFilterCapacity?.value || 0);
        const query = roomSearch?.value.trim().toLocaleLowerCase() || "";
        const requiredTags = [...selectedRoomFilterTags];
        if (roomFilterReset) {
            roomFilterReset.hidden = !query && minCap <= 0 && requiredTags.length === 0;
        }
        if (applyRoomButton) applyRoomButton.disabled = !pendingRoomId;
        const matching = rooms.filter((room) => {
            if (minCap > 0 && room.capacity < minCap) return false;
            if (query && !room.name.toLocaleLowerCase().includes(query)) return false;
            if (requiredTags.length > 0) {
                const roomTagSet = new Set((room.tags || []).map((t) => t.toLowerCase()));
                for (const req of requiredTags) {
                    if (!roomTagSet.has(req.toLowerCase())) return false;
                }
            }
            return true;
        });
        if (roomCount) {
            roomCount.textContent =
                rooms.length === 0 ? "" : `${matching.length} of ${rooms.length} rooms`;
        }

        if (matching.length === 0) {
            const empty = add(
                roomSelectorList,
                "p",
                "room-selector-empty",
                rooms.length === 0
                    ? "No rooms available. Ask an Owner or Manager to add rooms."
                    : "No rooms match your capacity or tag filters.",
            );
            empty.setAttribute("role", "status");
            return;
        }

        for (const room of matching) {
            const option = document.createElement("button");
            option.type = "button";
            const isSelected = pendingRoomId === room.id;
            option.className = `room-option-card${isSelected ? " is-selected" : ""}`;
            option.setAttribute("role", "radio");
            option.setAttribute("aria-checked", String(isSelected));

            const top = add(option, "div", "room-option-top");
            add(top, "strong", "", room.name);
            add(top, "span", "room-option-cap", seatsLabel(room.capacity));
            appendRoomTags(option, room);

            option.addEventListener("click", () => {
                pendingRoomId = room.id;
                renderRoomList();
                roomSelectorList.querySelector(".is-selected")?.focus();
            });
            option.addEventListener("dblclick", () => {
                pendingRoomId = room.id;
                applyRoom();
            });
            roomSelectorList.append(option);
        }
    }

    roomFilterCapacity?.addEventListener("input", renderRoomList);
    roomSearch?.addEventListener("input", renderRoomList);
    roomFilterReset?.addEventListener("click", () => {
        if (roomSearch) roomSearch.value = "";
        if (roomFilterCapacity) roomFilterCapacity.value = "";
        selectedRoomFilterTags.clear();
        renderRoomFilters();
        renderRoomList();
    });
    applyRoomButton?.addEventListener("click", applyRoom);
    document
        .querySelectorAll("[data-close-rooms]")
        .forEach((button) => button.addEventListener("click", () => roomsDialog.close()));
    let pendingDate = null;
    function openCreate(date = cursor) {
        // "Create event" while browsing a past month starts from today instead.
        pendingDate = isPastKey(cellKey(date))
            ? new Date(`${root.dataset.today}T12:00:00`)
            : new Date(date);
        typeDialog.showModal();
    }
    typeDialog.addEventListener("click", (event) => {
        const option = event.target.closest("[data-type]");
        if (option) {
            typeDialog.close();
            openEvent(null, pendingDate || cursor, option.dataset.type);
        } else if (event.target === typeDialog) typeDialog.close();
    });
    document
        .querySelectorAll("[data-close-type]")
        .forEach((button) => button.addEventListener("click", () => typeDialog.close()));
    document.querySelector("#create-event").addEventListener("click", () => openCreate(cursor));

    /* Time zone labels follow the "(UTC+02:00) Kyiv" format from the design. */
    function zoneLabel(zone) {
        const offset =
            new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
                .formatToParts(new Date())
                .find((part) => part.type === "timeZoneName")
                ?.value.replace("GMT", "") || "";
        const city = zone.split("/").pop().replaceAll("_", " ");
        return `(UTC${offset || "+00:00"}) ${city}`;
    }
    function labelZones() {
        for (const option of form.elements.timeZone.options) {
            try {
                option.textContent = zoneLabel(option.value);
            } catch {
                option.textContent = option.value;
            }
        }
    }

    /* Members */
    function memberName(id) {
        return (
            memberCheckboxes().find((box) => box.value === id)?.dataset.name ||
            selectedMembers.get(id) ||
            "Unnamed employee"
        );
    }
    function renderChips() {
        memberChips.querySelectorAll(".member-chip:not(.member-chip-add)").forEach((chip) => {
            chip.remove();
        });
        const addButton = document.querySelector("#open-members");
        for (const id of selectedMembers.keys()) {
            const chip = document.createElement("span");
            chip.className = "member-chip";
            chip.dataset.memberId = id;
            const name = document.createElement("span");
            name.textContent = memberName(id);
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "member-chip-remove";
            remove.setAttribute("aria-label", `Remove ${memberName(id)}`);
            remove.textContent = "×";
            remove.addEventListener("click", () => removeMember(id, chip));
            chip.append(name, remove);
            memberChips.insertBefore(chip, addButton);
        }
        syncAddYourself();
    }
    // Removal is final: the chip flashes red and fades out, then the member leaves the list.
    const CHIP_REMOVE_MS = 260;
    function removeMember(id, chip) {
        if (chip.classList.contains("is-removing")) return;
        chip.classList.add("is-removing");
        window.setTimeout(() => {
            selectedMembers.delete(id);
            renderChips();
        }, CHIP_REMOVE_MS);
    }
    // "Add yourself" is offered only while the author is not a member yet.
    function syncAddYourself() {
        const show = Boolean(ownEmployeeId) && !selectedMembers.has(ownEmployeeId);
        addYourselfButton.classList.remove("is-leaving");
        addYourselfButton.hidden = !show;
    }
    addYourselfButton.addEventListener("click", () => {
        if (!ownEmployeeId) return;
        selectedMembers.set(ownEmployeeId, memberName(ownEmployeeId));
        setFieldError("members", "");
        renderChips();
        const addedChip = [...memberChips.querySelectorAll("[data-member-id]")].find(
            (chip) => chip.dataset.memberId === ownEmployeeId,
        );
        addedChip?.classList.add("member-chip-new");
        addYourselfButton.classList.add("is-leaving");
        syncRoomCapacityWarning();
        addYourselfButton.addEventListener(
            "transitionend",
            () => {
                if (addYourselfButton.classList.contains("is-leaving")) syncAddYourself();
            },
            { once: true },
        );
        document.querySelector("#open-members").focus();
    });
    function memberCheckboxes() {
        return [...memberOptions.querySelectorAll(".member-option input[type=checkbox]")];
    }
    function syncMemberControls() {
        const boxes = memberCheckboxes();
        const visible = boxes.filter((box) => !box.closest(".member-option").hidden);
        const checked = boxes.filter((box) => box.checked).length;
        const visibleChecked = visible.filter((box) => box.checked).length;
        const selectAll = document.querySelector("#member-select-all");
        selectAll.checked = visible.length > 0 && visibleChecked === visible.length;
        selectAll.indeterminate = visibleChecked > 0 && visibleChecked < visible.length;
        const groupToggle = document.querySelector("#member-group-toggle");
        groupToggle.checked = boxes.length > 0 && checked === boxes.length;
        groupToggle.indeterminate = checked > 0 && checked < boxes.length;
        document.querySelector("#member-count").textContent = `${checked} selected`;
        document.querySelector("#member-empty").hidden = visible.length > 0;
    }
    function openMembers() {
        for (const box of memberCheckboxes()) box.checked = selectedMembers.has(box.value);
        document.querySelector("#member-search").value = "";
        memberOptions.querySelectorAll(".member-option").forEach((option) => {
            option.hidden = false;
        });
        syncMemberControls();
        membersDialog.showModal();
    }
    document.querySelector("#open-members").addEventListener("click", openMembers);
    document.querySelector("#member-search").addEventListener("input", (event) => {
        const query = event.target.value.trim().toLocaleLowerCase();
        memberOptions.querySelectorAll(".member-option").forEach((option) => {
            option.hidden = !option.dataset.memberName.includes(query);
        });
        syncMemberControls();
    });
    memberOptions.addEventListener("change", (event) => {
        if (event.target.id === "member-select-all") {
            for (const box of memberCheckboxes())
                if (!box.closest(".member-option").hidden) box.checked = event.target.checked;
        }
        syncMemberControls();
    });
    document.querySelector("#member-group-toggle").addEventListener("change", (event) => {
        for (const box of memberCheckboxes()) box.checked = event.target.checked;
        syncMemberControls();
    });
    document.querySelector("#member-group-collapse").addEventListener("click", (event) => {
        const expanded = event.currentTarget.getAttribute("aria-expanded") === "true";
        event.currentTarget.setAttribute("aria-expanded", String(!expanded));
        event.currentTarget.setAttribute("aria-label", expanded ? "Expand list" : "Collapse list");
        memberOptions.hidden = expanded;
    });
    document.querySelector("#apply-members").addEventListener("click", () => {
        selectedMembers.clear();
        for (const box of memberCheckboxes())
            if (box.checked) selectedMembers.set(box.value, box.dataset.name);
        renderChips();
        syncRoomCapacityWarning();
        setFieldError("members", "");
        membersDialog.close();
    });
    document
        .querySelectorAll("[data-close-members]")
        .forEach((button) => button.addEventListener("click", () => membersDialog.close()));

    /* Event form */
    function setFieldError(name, message) {
        const field = form.querySelector(`[data-field="${name}"]`);
        field?.classList.toggle("is-invalid", Boolean(message));
        const target = form.querySelector(`[data-error-for="${name}"]`);
        if (target) target.textContent = message;
    }
    function showFormAlert(heading, text) {
        formMessage.replaceChildren();
        const copy = add(formMessage, "div");
        add(copy, "strong", "", heading);
        add(copy, "span", "", text);
        formMessage.hidden = false;
    }
    function setAllDay(allDay) {
        form.elements.allDay.checked = allDay;
        form.elements.startTime.disabled = allDay;
        form.elements.endTime.disabled = allDay;
        // An all-day absence is a range of whole days, so its time pickers are hidden entirely.
        whenRow.classList.toggle("is-whole-days", allDay && isAbsence(form.elements.type.value));
        if (allDay) {
            form.elements.startTime.value = ALL_DAY_START;
            form.elements.endTime.value = ALL_DAY_END;
        }
    }
    /* Custom dropdowns for the dialog selects. The native <select> stays hidden as the form's
       value and the source of "change"; the button and listbox mirror it, so code that sets
       .value or resets the form calls sync(). Options may carry data-badge and data-hint. */
    const dropdowns = [];
    function customSelect(select) {
        const wrap = select.closest(".cal-select-wrap");
        const listId = `${select.name}-listbox`;
        select.classList.add("cal-select-native");
        select.tabIndex = -1;
        select.setAttribute("aria-hidden", "true");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "cal-input cal-dropdown-button";
        button.setAttribute("aria-haspopup", "listbox");
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-controls", listId);
        const labelId = select.closest(".cal-field")?.querySelector(".cal-label")?.id;
        if (labelId) button.setAttribute("aria-labelledby", `${labelId} ${listId}-value`);
        const value = document.createElement("span");
        value.className = "cal-dropdown-value";
        value.id = `${listId}-value`;
        button.append(value);
        const list = document.createElement("ul");
        list.className = "cal-dropdown-list";
        list.id = listId;
        list.tabIndex = -1;
        list.hidden = true;
        list.setAttribute("role", "listbox");
        if (labelId) list.setAttribute("aria-labelledby", labelId);
        wrap.classList.add("is-custom");
        wrap.append(button, list);
        let active = -1;

        const content = (option, withHint) => {
            const parts = [];
            const name = document.createElement("span");
            name.className = "cal-dropdown-name";
            name.textContent = option.textContent;
            parts.push(name);
            if (option.dataset.badge) {
                const badge = document.createElement("span");
                badge.className = `cal-dropdown-badge${option.dataset.badgeTone ? ` is-${option.dataset.badgeTone}` : ""}`;
                badge.textContent = option.dataset.badge;
                parts.push(badge);
            }
            if (withHint && option.dataset.hint) {
                const hint = document.createElement("small");
                hint.className = "cal-dropdown-hint";
                hint.textContent = option.dataset.hint;
                parts.push(hint);
            }
            return parts;
        };
        function sync() {
            const options = [...select.options];
            list.replaceChildren(
                ...options.map((option, index) => {
                    const item = document.createElement("li");
                    item.id = `${listId}-${index}`;
                    item.className = "cal-dropdown-option";
                    item.dataset.index = String(index);
                    item.setAttribute("role", "option");
                    item.setAttribute("aria-selected", String(option.selected));
                    item.style.setProperty("--i", String(index));
                    const check = document.createElement("span");
                    check.className = "cal-dropdown-check";
                    check.setAttribute("aria-hidden", "true");
                    item.append(...content(option, true), check);
                    return item;
                }),
            );
            const current = select.selectedOptions[0];
            if (current) value.replaceChildren(...content(current, false));
            else value.textContent = "Choose…";
            value.classList.toggle("is-placeholder", !current);
            button.disabled = options.length === 0;
            if (!list.hidden) setActive(Math.max(select.selectedIndex, 0));
        }
        function setActive(index) {
            active = index;
            list.querySelectorAll(".cal-dropdown-option").forEach((item, itemIndex) =>
                item.classList.toggle("is-active", itemIndex === index),
            );
            const item = list.children[index];
            if (item) {
                list.setAttribute("aria-activedescendant", item.id);
                item.scrollIntoView({ block: "nearest" });
            }
        }
        function open() {
            if (button.disabled || !list.hidden) return;
            dropdowns.forEach((dropdown) => dropdown.close(false));
            list.hidden = false;
            button.setAttribute("aria-expanded", "true");
            wrap.classList.add("is-open");
            // Open upwards when the dialog has no room below the button.
            const box = select.closest("dialog")?.getBoundingClientRect();
            const rect = button.getBoundingClientRect();
            const height = list.offsetHeight + 8;
            const bottom = box ? box.bottom : window.innerHeight;
            const top = box ? box.top : 0;
            wrap.classList.toggle(
                "opens-up",
                rect.bottom + height > bottom && rect.top - height > top,
            );
            setActive(Math.max(select.selectedIndex, 0));
            list.focus();
        }
        function close(focusButton = true) {
            if (list.hidden) return;
            list.hidden = true;
            list.removeAttribute("aria-activedescendant");
            button.setAttribute("aria-expanded", "false");
            wrap.classList.remove("is-open");
            if (focusButton) button.focus();
        }
        function choose(index) {
            if (index < 0 || index >= select.options.length) return;
            const changed = select.selectedIndex !== index;
            select.selectedIndex = index;
            sync();
            close();
            if (changed) select.dispatchEvent(new window.Event("change", { bubbles: true }));
        }

        button.addEventListener("click", () => (list.hidden ? open() : close()));
        button.addEventListener("keydown", (event) => {
            if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
                event.preventDefault();
                open();
            }
        });
        list.addEventListener("keydown", (event) => {
            const last = select.options.length - 1;
            const moves = {
                ArrowDown: Math.min(active + 1, last),
                ArrowUp: Math.max(active - 1, 0),
                Home: 0,
                End: last,
            };
            if (event.key in moves) {
                event.preventDefault();
                setActive(moves[event.key]);
            } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                choose(active);
            } else if (event.key === "Escape") {
                // Only the list closes; the dialog stays open.
                event.preventDefault();
                event.stopPropagation();
                close();
            } else if (event.key === "Tab") close(false);
        });
        list.addEventListener("pointermove", (event) => {
            const item = event.target.closest(".cal-dropdown-option");
            if (item && Number(item.dataset.index) !== active)
                setActive(Number(item.dataset.index));
        });
        list.addEventListener("click", (event) => {
            const item = event.target.closest(".cal-dropdown-option");
            if (item) choose(Number(item.dataset.index));
        });
        document.addEventListener("pointerdown", (event) => {
            if (!wrap.contains(event.target)) close(false);
        });
        select.addEventListener("change", sync);
        new window.MutationObserver(sync).observe(select, {
            childList: true,
            subtree: true,
            characterData: true,
        });
        sync();
        const dropdown = { sync, close, button };
        dropdowns.push(dropdown);
        return dropdown;
    }
    const leaveTypeDropdown = customSelect(form.elements.timeTypeId);
    const zoneDropdown = customSelect(form.elements.timeZone);

    /* Absences are leave requests: the form sends one for approval instead of creating an
       event, and the absence appears in the calendar once the request is approved. */
    let leaveMode = false;
    let leaveTypes = null;
    const leaveTypeField = document.querySelector("#leave-type-field");
    const leaveSummaryEl = document.querySelector("#leave-summary");
    // Per type: a balance (available days), a yearly limit (days left) or only days used.
    const leaveSummary = (() => {
        try {
            return JSON.parse(
                document.querySelector("#calendar-leave-bootstrap")?.textContent || "null",
            );
        } catch {
            return null;
        }
    })();
    const formatDays = (value) => String(Number(Number(value).toFixed(2)));
    const daysLabel = (value) => `${formatDays(value)} ${Number(value) === 1 ? "day" : "days"}`;
    // Mon–Fri days of [from, to], optionally only those of one year: the unit leave counts in.
    function leaveWeekdays(from, to, year) {
        let count = 0;
        const day = new Date(`${from}T00:00:00Z`);
        const end = new Date(`${to}T00:00:00Z`);
        while (day <= end) {
            const weekday = day.getUTCDay();
            if (weekday !== 0 && weekday !== 6 && (!year || day.getUTCFullYear() === year))
                count += 1;
            day.setUTCDate(day.getUTCDate() + 1);
        }
        return count;
    }
    function requestedLeave() {
        const from = form.elements.date.value;
        const to = form.elements.endDate.value || from;
        const year = leaveSummary?.year;
        if (!from || to < from) return { days: 0, inYear: 0 };
        return { days: leaveWeekdays(from, to), inYear: leaveWeekdays(from, to, year) };
    }
    // Why the request may not be sent: more than the balance of a type that may not go
    // negative, or past a yearly limit. The server refuses it too (409); this saves the trip.
    let leaveBlock = "";
    function blockLeave(message) {
        leaveBlock = message;
        document.querySelector("#save-event").disabled = Boolean(message);
        if (!message && form.querySelector('[data-field="time"].is-invalid'))
            setFieldError("time", "");
    }
    function renderLeaveSummary() {
        if (!leaveSummaryEl) return;
        const info = leaveSummary?.types?.[form.elements.timeTypeId.value];
        leaveSummaryEl.hidden = !leaveMode || !info;
        if (leaveSummaryEl.hidden) {
            blockLeave("");
            return;
        }
        const year = leaveSummary.year;
        const requested = requestedLeave();
        const stats = [];
        let note = "";
        let warning = false;
        if (info.kind === "balance") {
            stats.push(
                ["Available", daysLabel(info.available)],
                ["Pending", daysLabel(info.pending)],
            );
            warning = !info.allowNegative && requested.days > info.available;
            note = warning
                ? `You can't request more than your available ${daysLabel(info.available)}.`
                : info.allowNegative
                  ? "This leave can be taken in advance."
                  : "";
        } else if (info.kind === "limit") {
            stats.push(
                [`Left in ${year}`, `${formatDays(info.left)} of ${formatDays(info.limit)}`],
                ["Pending", daysLabel(info.pending)],
            );
            warning = requested.inYear > info.left;
            note = warning
                ? `You can't go over the ${year} limit: only ${daysLabel(info.left)} left.`
                : `Yearly limit of ${daysLabel(info.limit)}, pending requests included.`;
        } else {
            stats.push([`Used in ${year}`, daysLabel(info.taken)], ["Limit", "None"]);
        }
        stats.push(["This request", daysLabel(requested.days)]);
        const nodes = stats.map(([label, value], index) => {
            const item = document.createElement("div");
            item.className = `leave-form-stat${index === stats.length - 1 ? " is-request" : ""}`;
            const caption = document.createElement("span");
            caption.textContent = label;
            const strong = document.createElement("strong");
            strong.textContent = value;
            item.append(caption, strong);
            return item;
        });
        if (note) {
            const text = document.createElement("p");
            text.className = "leave-form-note";
            text.textContent = `${note} Weekdays only.`;
            nodes.push(text);
        }
        leaveSummaryEl.replaceChildren(...nodes);
        leaveSummaryEl.classList.toggle("is-warning", warning);
        blockLeave(warning ? note : "");
    }
    // One line per type in the dropdown: what is free before choosing it.
    function leaveHint(timeTypeId) {
        const info = leaveSummary?.types?.[timeTypeId];
        if (!info) return "";
        if (info.kind === "balance") return `${daysLabel(info.available)} available`;
        if (info.kind === "limit")
            return `${formatDays(info.left)} of ${daysLabel(info.limit)} left in ${leaveSummary.year}`;
        return `No limit · ${daysLabel(info.taken)} used in ${leaveSummary.year}`;
    }
    // A sent request holds its days as pending until it is reviewed.
    function holdLeave(timeTypeId, requested) {
        const info = leaveSummary?.types?.[timeTypeId];
        if (!info) return;
        if (info.kind === "balance") info.pending += requested.days;
        else info.pending += requested.inYear;
        if (info.kind === "limit") info.left = Math.max(info.left - requested.inYear, 0);
    }
    form.elements.timeTypeId.addEventListener("change", renderLeaveSummary);
    ["date", "endDate"].forEach((name) => {
        form.elements[name].addEventListener("change", renderLeaveSummary);
        form.elements[name].addEventListener("input", renderLeaveSummary);
    });
    async function loadLeaveTypes() {
        if (!leaveTypes) {
            const result = await request("/api/time-types");
            leaveTypes = (result.timeTypes || []).filter(
                (type) => type.type === "LEAVE" && type.isActive,
            );
        }
        return leaveTypes;
    }
    async function fillLeaveTypes(eventType) {
        const select = form.elements.timeTypeId;
        select.replaceChildren();
        try {
            const types = (await loadLeaveTypes()).filter((type) => type.eventType === eventType);
            for (const type of types) {
                const option = document.createElement("option");
                option.value = type.id;
                option.textContent = type.name;
                const isPaid = Boolean(type.leavePolicy?.isPaid);
                option.dataset.badge = isPaid ? "Paid" : "Unpaid";
                option.dataset.badgeTone = isPaid ? "paid" : "unpaid";
                const hint = leaveHint(type.id);
                if (hint) option.dataset.hint = hint;
                select.append(option);
            }
            if (types.length === 0)
                showFormAlert("No leave types", "This kind of absence is not available.");
            renderLeaveSummary();
        } catch {
            showFormAlert("Failed to load leave types", "Something went wrong. Please try again.");
        }
    }
    function setLeaveMode(enabled, eventType) {
        leaveMode = enabled;
        leaveTypeField.hidden = !enabled;
        document.querySelector("#title-field").hidden = enabled;
        document.querySelector(".event-zone-field").hidden = enabled;
        // A request is always whole days in the company's zone.
        form.elements.allDay.closest(".cal-check").hidden = enabled;
        if (enabled) {
            form.elements.timeZone.value = timeZone;
            zoneDropdown.sync();
            fillLeaveTypes(eventType);
        } else {
            if (leaveSummaryEl) leaveSummaryEl.hidden = true;
            blockLeave("");
        }
    }

    function openEvent(event = null, date = cursor, type = "MEETING") {
        editing = event;
        form.reset();
        formMessage.hidden = true;
        ["title", "time", "members", "room", "leaveType"].forEach((name) =>
            setFieldError(name, ""),
        );
        selectedRoomId = event?.roomId || event?.room?.id || null;
        form.elements.title.value = event?.title || "";
        const eventType = event?.type || type;
        setType(eventType);
        form.elements.description.value = event?.description || "";
        const eventZone = event?.timeZone || timeZone;
        if (![...form.elements.timeZone.options].some((option) => option.value === eventZone)) {
            const zoneOption = document.createElement("option");
            zoneOption.value = eventZone;
            form.elements.timeZone.append(zoneOption);
            labelZones();
        }
        form.elements.timeZone.value = eventZone;
        zoneDropdown.sync();
        leaveTypeDropdown.sync();
        const allDay = event ? isAllDay(event) : isAbsence(eventType);
        if (event) {
            const [startDate, startTime] = localInput(event.startsAt, eventZone).split("T");
            const [endDate, endTime] = localInput(event.endsAt, eventZone).split("T");
            form.elements.date.value = startDate;
            form.elements.startTime.value = startTime;
            form.elements.endTime.value = endTime;
            // A whole-day range ends at the next midnight, which the form shows as its last day.
            form.elements.endDate.value =
                allDay && endDate !== startDate ? addDays(endDate, -1) : endDate;
        } else {
            form.elements.date.value = cellKey(date);
            form.elements.endDate.value = cellKey(date);
            form.elements.startTime.value = "09:00";
            form.elements.endTime.value = "10:00";
        }
        setLeaveMode(!event && isAbsence(eventType), eventType);
        setAllDay(allDay);
        // A past event can still be renamed, so its own dates are not limited by "min"; leave
        // (e.g. sick days) may also be requested for past days.
        form.elements.date.min =
            leaveMode || isPastKey(form.elements.date.value) ? "" : root.dataset.today;
        form.elements.endDate.min = form.elements.date.value;
        initialStart = event ? startKey() : null;
        selectedMembers.clear();
        for (const participant of event?.participants || [])
            if (participant.employee?.id)
                selectedMembers.set(participant.employee.id, participant.employee.fullName);
        if (!event && isAbsence(eventType) && ownEmployeeId)
            selectedMembers.set(ownEmployeeId, memberName(ownEmployeeId));
        renderChips();
        document.querySelector("#description-count").textContent = String(
            form.elements.description.value.length,
        );
        document.querySelector("#event-dialog-title").textContent = event
            ? "Edit event"
            : leaveMode
              ? "Request leave"
              : "Create event";
        document.querySelector("#save-event").textContent = leaveMode ? "Send request" : "Save";
        dialog.showModal();
    }
    function validateLeave(values) {
        let valid = true;
        if (!values.timeTypeId) {
            setFieldError("leaveType", "Choose a leave type");
            valid = false;
        } else setFieldError("leaveType", "");
        if (!values.date || !values.endDate) {
            setFieldError("time", "Dates are required");
            valid = false;
        } else if (values.endDate < values.date) {
            setFieldError("time", "End date must be on or after the start date");
            valid = false;
        } else if (leaveBlock) {
            setFieldError("time", leaveBlock);
            valid = false;
        } else setFieldError("time", "");
        return valid;
    }
    async function submitLeave(values) {
        if (!validateLeave(values)) {
            form.querySelector(".is-invalid .cal-dropdown-button, .is-invalid input")?.focus();
            return;
        }
        const button = document.querySelector("#save-event");
        button.disabled = true;
        button.setAttribute("aria-busy", "true");
        try {
            const comment = values.description.trim();
            const requested = requestedLeave();
            await request("/api/leave-requests", {
                method: "POST",
                body: JSON.stringify({
                    timeTypeId: values.timeTypeId,
                    startDate: values.date,
                    endDate: values.endDate,
                    ...(comment ? { comment } : {}),
                }),
            });
            holdLeave(values.timeTypeId, requested);
            dialog.close();
            showToast(
                "success",
                "Leave request sent",
                "It will appear in the calendar once it is approved",
            );
        } catch (error) {
            showFormAlert(
                "Failed to send the request",
                error.message || "Something went wrong. Please try again.",
            );
        } finally {
            button.disabled = Boolean(leaveBlock);
            button.removeAttribute("aria-busy");
        }
    }
    function validate(values) {
        let valid = true;
        if (!values.title.trim()) {
            setFieldError("title", "Title is required");
            valid = false;
        } else setFieldError("title", "");
        const multiDay = isAbsence(values.type);
        const startMoved = initialStart === null || startKey() !== initialStart;
        if (!values.date || !values.startTime || !values.endTime || !values.endDate) {
            setFieldError("time", "Date and time are required");
            valid = false;
        } else if (startMoved && isPastKey(values.date)) {
            setFieldError("time", "Events can't be scheduled in the past");
            valid = false;
        } else if (isPastKey(values.endDate)) {
            setFieldError("time", "Events can't end in the past");
            valid = false;
        } else if (multiDay && values.endDate < values.date) {
            setFieldError("time", "End date must be on or after the start date");
            valid = false;
        } else if (
            (multiDay && !values.allDay ? `${values.endDate}T${values.endTime}` : values.endTime) <=
            (multiDay && !values.allDay ? `${values.date}T${values.startTime}` : values.startTime)
        ) {
            setFieldError("time", "End time must be after start time");
            valid = false;
        } else setFieldError("time", "");
        if (selectedMembers.size > 0) setFieldError("members", "");
        else if (isAbsence(values.type)) {
            showFormAlert("Failed to create event", "Your account is not linked to an employee.");
            valid = false;
        } else {
            setFieldError("members", "Add at least one member");
            valid = false;
        }
        if (values.type === "ROOM_BOOKING" && !selectedRoomId) {
            setFieldError("room", "Select a room");
            valid = false;
        } else {
            setFieldError("room", "");
        }
        return valid;
    }
    form.elements.title.addEventListener("input", () => setFieldError("title", ""));
    form.elements.date.addEventListener("change", () => {
        form.elements.endDate.min = form.elements.date.value;
        if (form.elements.endDate.value < form.elements.date.value)
            form.elements.endDate.value = form.elements.date.value;
    });
    form.elements.allDay.addEventListener("change", (event) => {
        const allDay = event.target.checked;
        setAllDay(allDay);
        // Leaving all-day mode should not keep the 00:00–23:59 placeholders.
        if (!allDay && form.elements.startTime.value === ALL_DAY_START) {
            form.elements.startTime.value = "09:00";
            form.elements.endTime.value = isAbsence(form.elements.type.value) ? "18:00" : "10:00";
        }
    });
    form.elements.description.addEventListener("input", (event) => {
        document.querySelector("#description-count").textContent = String(
            event.target.value.length,
        );
    });
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        formMessage.hidden = true;
        const values = {
            title: form.elements.title.value,
            type: form.elements.type.value,
            description: form.elements.description.value,
            date: form.elements.date.value,
            endDate: isAbsence(form.elements.type.value)
                ? form.elements.endDate.value
                : form.elements.date.value,
            startTime: form.elements.startTime.value,
            endTime: form.elements.endTime.value,
            allDay: form.elements.allDay.checked,
            timeZone: form.elements.timeZone.value,
        };
        if (leaveMode) {
            await submitLeave({ ...values, timeTypeId: form.elements.timeTypeId.value });
            return;
        }
        if (!validate(values)) {
            form.querySelector(".is-invalid input, .is-invalid button")?.focus();
            return;
        }
        // All-day absences cover whole days: from the first midnight to the one after the last day.
        const wholeDays = values.allDay && isAbsence(values.type);
        const endsAt = wholeDays
            ? `${addDays(values.endDate, 1)}T${ALL_DAY_START}`
            : `${values.endDate}T${values.endTime}`;
        const body = {
            title: values.title,
            type: values.type,
            description: values.description,
            startsAt: inputToIso(`${values.date}T${values.startTime}`, values.timeZone),
            endsAt: inputToIso(endsAt, values.timeZone),
            timeZone: values.timeZone,
            participantIds: [...selectedMembers.keys()],
            ...(values.type === "ROOM_BOOKING"
                ? { roomId: selectedRoomId }
                : editing?.roomId
                  ? { roomId: null }
                  : {}),
        };
        const button = document.querySelector("#save-event");
        const wasEditing = Boolean(editing);
        button.disabled = true;
        button.setAttribute("aria-busy", "true");
        try {
            const result = await request(editing ? `/api/events/${editing.id}` : "/api/events", {
                method: editing ? "PATCH" : "POST",
                body: JSON.stringify(body),
            });
            if (result.event) events.set(result.event.id, result.event);
            dialog.close();
            showToast(
                "success",
                wasEditing ? "Event updated successfully" : "Event created successfully",
                wasEditing
                    ? "Your changes have been saved"
                    : "The event has been added to the calendar",
            );
            await load();
        } catch (error) {
            if (error.status === 409) {
                const isRoomConflict = error.details?.some((d) => d.field === "roomId");
                if (isRoomConflict) {
                    setFieldError("room", error.message);
                    showFormAlert("Room conflict", error.message);
                } else {
                    showFormAlert("Participant conflict", error.message);
                }
            } else
                showFormAlert(
                    wasEditing ? "Failed to save event" : "Failed to create event",
                    error.message || "Something went wrong. Please try again.",
                );
        } finally {
            button.disabled = false;
            button.removeAttribute("aria-busy");
        }
    });
    dialog.addEventListener("click", (event) => {
        if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
        dropdowns.forEach((dropdown) => dropdown.close(false));
        editing = null;
    });
    document
        .querySelectorAll("[data-close-event]")
        .forEach((button) => button.addEventListener("click", () => dialog.close()));

    /* Event details */
    function showDetails(event) {
        const content = document.querySelector("#event-detail-content");
        content.replaceChildren();
        const heading = add(content, "div", "cal-dialog-head");
        const copy = add(heading, "div");
        add(copy, "h2", "", event.title);
        const meta = add(copy, "p");
        add(
            meta,
            "span",
            `event-detail-type event-${event.type.toLowerCase()}`,
            TYPE_LABELS[event.type] || event.type,
        );
        const close = add(heading, "button", "cal-close");
        close.type = "button";
        close.setAttribute("aria-label", "Close");
        close.addEventListener("click", () => detailDialog.close());
        const eventZone = event.timeZone || timeZone;
        const time = add(content, "p", "event-detail-time");
        const startsAt = new Date(event.startsAt);
        const endsAt = new Date(event.endsAt);
        const day = (date) =>
            new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeZone: eventZone }).format(
                date,
            );
        const allDay = isAllDay(event);
        // For whole days the exclusive midnight end is shown as the last day of the range.
        const lastDay = allDay ? new Date(endsAt.getTime() - 1) : endsAt;
        const sameDay = day(startsAt) === day(lastDay);
        let when;
        if (allDay)
            when = sameDay
                ? `${day(startsAt)} · All day`
                : `${day(startsAt)} – ${day(lastDay)} · All day`;
        else if (sameDay)
            when = `${day(startsAt)} · ${formatTime(startsAt, eventZone)} – ${formatTime(endsAt, eventZone)}`;
        else
            when = `${day(startsAt)} ${formatTime(startsAt, eventZone)} – ${day(endsAt)} ${formatTime(endsAt, eventZone)}`;
        add(time, "span", "", when);
        add(time, "small", "", zoneLabel(eventZone));
        add(
            content,
            "p",
            "event-detail-description",
            event.description || "No description provided.",
        );
        if (event.room) {
            const roomBox = add(content, "div", "event-detail-room");
            add(
                roomBox,
                "p",
                "event-detail-room-title",
                `Room: ${event.room.name} (${event.room.capacity} ${event.room.capacity === 1 ? "seat" : "seats"})`,
            );
            if (event.room.tags && event.room.tags.length > 0) {
                const tagsRow = add(roomBox, "div", "event-detail-room-tags");
                for (const tag of event.room.tags) add(tagsRow, "span", "room-option-tag", tag);
            }
        }
        add(content, "h3", "", `Members (${event.participants?.length || 0})`);
        const people = add(content, "ul", "event-participant-list");
        for (const participant of event.participants || [])
            add(people, "li", "", participant.employee?.fullName || "Unnamed employee");
        // Finished events are read-only for everyone (the server rejects changes to them too).
        const ended = isPastKey(lastDayKey(event));
        const owns = event.ownerAccountId === root.dataset.accountId;
        if (event.leaveRequestId) {
            add(
                content,
                "p",
                "event-detail-locked",
                "Approved leave request. It can only be cancelled before it starts.",
            );
            const started = dateKey(new Date(event.startsAt)) <= root.dataset.today;
            if (owns && !started) {
                const actions = add(content, "div", "cal-dialog-actions");
                const cancel = add(
                    actions,
                    "button",
                    "cal-button cal-button-danger",
                    "Cancel leave",
                );
                cancel.type = "button";
                cancel.addEventListener("click", async () => {
                    cancel.disabled = true;
                    try {
                        await request(`/api/leave-requests/${event.leaveRequestId}/cancel`, {
                            method: "PATCH",
                        });
                        detailDialog.close();
                        showToast("success", "Leave cancelled", "The absence has been removed");
                        await load();
                    } catch (error) {
                        cancel.disabled = false;
                        showToast(
                            "error",
                            "Failed to cancel leave",
                            error.message || "Something went wrong. Please try again.",
                        );
                    }
                });
            }
            detailDialog.showModal();
            return;
        }
        if (owns && ended)
            add(content, "p", "event-detail-locked", "Past events can't be edited or deleted.");
        if (owns && !ended) {
            const actions = add(content, "div", "cal-dialog-actions");
            const remove = add(actions, "button", "cal-button cal-button-danger", "Delete");
            remove.type = "button";
            remove.addEventListener("click", () => {
                detailDialog.close();
                openDelete(event);
            });
            const edit = add(actions, "button", "cal-button cal-button-primary", "Edit");
            edit.type = "button";
            edit.addEventListener("click", () => {
                detailDialog.close();
                openEvent(event);
            });
        }
        detailDialog.showModal();
    }
    detailDialog.addEventListener("click", (event) => {
        if (event.target === detailDialog) detailDialog.close();
    });

    /* Delete confirmation */
    function syncDeleteState() {
        const value = deleteInput.value;
        const matches = Boolean(deleting) && value === deleting.title;
        const mismatch = value.length > 0 && !matches;
        deleteButton.disabled = !matches;
        deleteInput.closest(".cal-field").classList.toggle("is-invalid", mismatch);
        document.querySelector("#delete-hint").textContent = mismatch
            ? `Event name must match “${deleting.title}”`
            : "";
    }
    function openDelete(event) {
        deleting = event;
        deleteInput.value = "";
        document.querySelector("#delete-message").textContent = "";
        syncDeleteState();
        deleteDialog.showModal();
    }
    deleteInput.addEventListener("input", syncDeleteState);
    document
        .querySelectorAll("[data-close-delete]")
        .forEach((button) => button.addEventListener("click", () => deleteDialog.close()));
    document.querySelector("#delete-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!deleting || deleteButton.disabled) return;
        const deleteMessage = document.querySelector("#delete-message");
        deleteButton.disabled = true;
        deleteButton.setAttribute("aria-busy", "true");
        try {
            await request(`/api/events/${deleting.id}`, {
                method: "DELETE",
                body: JSON.stringify({ confirmationTitle: deleteInput.value }),
            });
            events.delete(deleting.id);
            deleting = null;
            deleteDialog.close();
            showToast(
                "success",
                "Event deleted successfully",
                "The event has been removed from the calendar",
            );
            await load();
        } catch (error) {
            deleteMessage.textContent = error.message || "Could not delete event.";
            deleteButton.disabled = false;
        } finally {
            deleteButton.removeAttribute("aria-busy");
        }
    });

    /* Toolbar and filters */
    document.querySelector("#previous-period").addEventListener("click", () => {
        cursor.setDate(1);
        cursor.setMonth(cursor.getMonth() - 1);
        load();
    });
    document.querySelector("#next-period").addEventListener("click", () => {
        cursor.setDate(1);
        cursor.setMonth(cursor.getMonth() + 1);
        load();
    });
    document.querySelector("#today-button").addEventListener("click", () => {
        cursor = new Date(`${root.dataset.today}T12:00:00`);
        load();
    });
    document.querySelector("#mini-previous").addEventListener("click", () => {
        miniCursor = new Date(miniCursor.getFullYear(), miniCursor.getMonth() - 1, 1, 12);
        paintMini();
    });
    document.querySelector("#mini-next").addEventListener("click", () => {
        miniCursor = new Date(miniCursor.getFullYear(), miniCursor.getMonth() + 1, 1, 12);
        paintMini();
    });

    labelZones();
    load();
    if (window.location.hash === "#request-vacation") {
        openEvent(null, new Date(`${root.dataset.today}T12:00:00`), "VACATION");
    }
    if (window.location.hash === "#create-event") openCreate(cursor);
}
