const inbox = document.querySelector("[data-notification-inbox]");

if (inbox) {
    const summary = inbox.querySelector("summary");
    const badge = inbox.querySelector("[data-count]");
    const list = inbox.querySelector("[data-list]");
    const status = inbox.querySelector("[data-status]");
    const readAll = inbox.querySelector("[data-read-all]");
    const api = "/api/notifications";
    const pageSize = 20;
    const shownIds = new Set();
    let page = 0;
    let hasNext = false;
    let loading = false;
    let version = 0;
    let unread = 0;

    async function request(path, method = "GET") {
        // keepalive lets "mark as read" finish when the click also navigates away.
        const response = await fetch(api + path, { method, cache: "no-store", keepalive: true });
        if (!response.ok) throw new Error("Notification request failed");
        return response.json();
    }

    function setUnread(count) {
        unread = Math.max(0, count);
        badge.textContent = unread > 99 ? "99+" : String(unread);
        badge.hidden = unread === 0;
        summary.setAttribute(
            "aria-label",
            unread ? "Notifications, " + unread + " unread" : "Notifications",
        );
        readAll.hidden = unread === 0;
    }

    function showStatus(text) {
        status.textContent = text;
        status.hidden = !text;
    }

    function showAsRead(row) {
        row.dataset.unread = "false";
        row.querySelector(".inbox-sr")?.remove();
    }

    async function markRead(item, row) {
        if (row.dataset.unread !== "true") return;
        showAsRead(row);
        setUnread(unread - 1);
        try {
            await request("/" + encodeURIComponent(item.id) + "/read", "PATCH");
        } catch {
            row.dataset.unread = "true";
            setUnread(unread + 1);
        }
    }

    function renderRow(item) {
        const row = document.createElement("li");
        row.dataset.unread = String(!item.readAt);

        const target = document.createElement(item.targetPath ? "a" : "button");
        target.className = "inbox-item";
        if (item.targetPath) target.href = item.targetPath;
        else target.type = "button";

        const dot = document.createElement("span");
        dot.className = "inbox-dot";
        dot.setAttribute("aria-hidden", "true");

        const copy = document.createElement("span");
        copy.className = "inbox-copy";
        const title = document.createElement("strong");
        title.className = "inbox-title";
        title.textContent = item.title;
        const body = document.createElement("span");
        body.className = "inbox-body";
        body.textContent = item.body;
        if (!item.readAt) {
            const hint = document.createElement("span");
            hint.className = "inbox-sr";
            hint.textContent = "Unread: ";
            copy.append(hint);
        }
        copy.append(title, body);

        target.append(dot, copy);
        target.addEventListener("click", () => markRead(item, row));
        row.append(target);
        return row;
    }

    async function load(reset) {
        if (loading && !reset) return;
        const ticket = reset ? ++version : version;
        const nextPage = reset ? 1 : page + 1;
        loading = true;
        try {
            const [count, data] = await Promise.all([
                reset ? request("/unread-count") : null,
                request("?page=" + nextPage + "&limit=" + pageSize),
            ]);
            if (ticket !== version) return;
            if (reset) {
                shownIds.clear();
                list.replaceChildren();
                list.scrollTop = 0;
            }
            if (count) setUnread(count.unreadCount);
            page = nextPage;
            hasNext = data.hasNext;
            // Offsets shift when new notifications arrive; skip rows already on screen.
            const fresh = data.notifications.filter((item) => !shownIds.has(item.id));
            fresh.forEach((item) => shownIds.add(item.id));
            list.append(...fresh.map(renderRow));
            showStatus(list.childElementCount ? "" : "No notifications yet");
        } catch {
            if (ticket === version) {
                hasNext = false;
                showStatus("Could not load notifications");
            }
        } finally {
            if (ticket === version) loading = false;
        }
    }

    list.addEventListener("scroll", () => {
        const nearEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 48;
        if (nearEnd && hasNext && !loading) load(false);
    });

    readAll.addEventListener("click", async () => {
        readAll.disabled = true;
        try {
            await request("/read-all", "PATCH");
            list.querySelectorAll("[data-unread='true']").forEach(showAsRead);
            setUnread(0);
        } catch {
            showStatus("Could not mark notifications as read");
        } finally {
            readAll.disabled = false;
        }
    });

    // <details> hides its content instantly, so play the closing animation before closing it.
    const panel = inbox.querySelector(".inbox-panel");
    function closeInbox() {
        if (!inbox.open || inbox.classList.contains("is-closing")) return;
        inbox.classList.add("is-closing");
        const closing = panel
            .getAnimations()
            .filter((animation) => animation.animationName === "inbox-close")
            .map((animation) => animation.finished);
        Promise.all(closing)
            .catch(() => {})
            .finally(() => {
                inbox.classList.remove("is-closing");
                inbox.open = false;
            });
    }

    // A keyboard-triggered click has detail 0; remember how the inbox was opened for Escape.
    let openedWithPointer = false;
    summary.addEventListener("click", (event) => {
        if (!inbox.open) {
            openedWithPointer = event.detail > 0;
            return;
        }
        event.preventDefault();
        closeInbox();
    });

    document.addEventListener("click", (event) => {
        if (inbox.open && !inbox.contains(event.target)) closeInbox();
    });

    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !inbox.open) return;
        // Keyboard users stay on the bell; for mouse users Chrome would draw a focus ring after Escape.
        if (inbox.contains(document.activeElement)) {
            if (openedWithPointer) document.activeElement.blur();
            else summary.focus();
        }
        closeInbox();
    });

    inbox.addEventListener("toggle", () => {
        if (inbox.open) load(true);
    });

    request("/unread-count")
        .then((count) => setUnread(count.unreadCount))
        .catch(() => {});
}
