const inbox = document.querySelector("[data-notification-inbox]");
if (inbox) {
    const badge = inbox.querySelector("[data-count]");
    const list = inbox.querySelector("ul");
    const status = inbox.querySelector("[role=status]");
    const prev = inbox.querySelector("[data-prev]");
    const next = inbox.querySelector("[data-next]");
    const all = inbox.querySelector("[data-read-all]");
    const api = "/api/notifications";
    let page = 1;
    let version = 0;
    let saving = false;
    async function request(path, method = "GET") {
        const response = await fetch(api + path, { method, cache: "no-store" });
        if (!response.ok) throw new Error("Notification request failed");
        return response.json();
    }
    function renderRow(item) {
        const row = document.createElement("li");
        const heading = document.createElement("strong");
        heading.textContent = item.title;
        const body = document.createElement("p");
        body.textContent = item.body;
        const state = document.createElement("small");
        state.textContent = item.readAt ? "Read" : "Unread";
        row.dataset.unread = String(!item.readAt);
        row.append(state, heading, body);
        if (item.targetPath) {
            const link = document.createElement("a");
            link.href = item.targetPath;
            link.textContent = "Open";
            row.append(link);
        }
        if (!item.readAt) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = "Mark as read";
            button.addEventListener("click", () =>
                mark("/" + encodeURIComponent(item.id) + "/read"),
            );
            row.append(button);
        }
        return row;
    }
    async function refresh() {
        const ticket = ++version;
        try {
            const [count, data] = await Promise.all([
                request("/unread-count"),
                inbox.open ? request("?page=" + page + "&limit=25") : null,
            ]);
            if (ticket !== version) return;
            badge.textContent = String(count.unreadCount);
            badge.hidden = count.unreadCount === 0;
            inbox
                .querySelector("summary")
                .setAttribute("aria-label", "Notifications, " + count.unreadCount + " unread");
            all.disabled = count.unreadCount === 0;
            if (data) {
                list.replaceChildren(...data.notifications.map(renderRow));
                prev.disabled = page === 1;
                next.disabled = !data.hasNext;
                inbox.querySelector("[data-page]").textContent = "Page " + page;
                status.textContent = data.notifications.length ? "" : "No notifications.";
            }
        } catch {
            if (ticket === version) {
                status.textContent = "Could not load notifications. Reopen to retry.";
                prev.disabled = true;
                next.disabled = true;
            }
        }
    }
    async function mark(path) {
        if (saving) return;
        saving = true;
        try {
            await request(path, "PATCH");
            await refresh();
        } catch {
            status.textContent = "Could not mark notifications as read. Try again.";
        } finally {
            saving = false;
        }
    }
    all.addEventListener("click", () => mark("/read-all"));
    prev.addEventListener("click", () => {
        if (page > 1) {
            page--;
            refresh();
        }
    });
    next.addEventListener("click", () => {
        next.disabled = true;
        page++;
        refresh();
    });
    inbox.addEventListener("toggle", () => {
        if (inbox.open) {
            page = 1;
            refresh();
        }
    });
    refresh();
}
