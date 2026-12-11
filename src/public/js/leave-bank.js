// Leave bank on the profile page: accordions, animated numbers, cancelling own requests and
// loading older balance history. Every change goes through the leave API; the page only mirrors it.
(() => {
    const root = document.querySelector("#leave-bank");
    if (!root) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const toast = document.querySelector("#leave-bank-toast");
    const dateFormat = new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "Europe/Kyiv",
    });
    const formatDays = (value) => String(Number(value.toFixed(2)));
    let toastTimer;

    const showToast = (text, kind = "success") => {
        if (!toast) return;
        toast.textContent = text;
        toast.dataset.kind = kind;
        toast.hidden = false;
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => {
            toast.hidden = true;
        }, 3200);
    };

    const readError = async (response) => {
        try {
            const body = await response.json();
            if (typeof body.message === "string") return body.message;
        } catch {
            // A non-JSON error falls back to the generic text below.
        }
        return "Something went wrong. Please try again.";
    };

    // Numbers count from their previous value (0 on load) to the new one.
    const animateNumber = (element, to) => {
        const from = Number(element.dataset.current ?? 0);
        element.dataset.current = String(to);
        if (reducedMotion || from === to) {
            element.textContent = formatDays(to);
            return;
        }
        const started = window.performance.now();
        const duration = 700;
        const step = (now) => {
            const progress = Math.min((now - started) / duration, 1);
            const eased = 1 - (1 - progress) ** 3;
            element.textContent = formatDays(from + (to - from) * eased);
            if (progress < 1) window.requestAnimationFrame(step);
        };
        window.requestAnimationFrame(step);
    };

    // Beside a two-column form the tab spans the left column and sits in the space under the
    // profile information card: the card grows only to the right column's height minus the
    // tab, so the tab ends level with the right column and the cards start right below.
    const tab = root.querySelector(".leave-bank-tab");
    const formGrid = document.querySelector(".profile-page-grid");
    const infoCard = document.querySelector(".profile-information-card");
    const sideColumn = document.querySelector(".profile-side-column");
    const placeTab = () => {
        root.style.removeProperty("--tab-lift");
        root.style.removeProperty("--tab-max");
        root.classList.remove("is-lifted");
        if (!tab || !formGrid || !infoCard || !sideColumn) return;
        const grid = formGrid.getBoundingClientRect();
        const card = infoCard.getBoundingClientRect();
        // One column (narrow screens): nothing is free beside the card.
        if (card.width > grid.width * 0.75) {
            infoCard.style.removeProperty("min-height");
            return;
        }
        root.style.setProperty("--tab-max", `${card.width}px`);
        root.classList.add("is-lifted");
        const tabHeight = tab.offsetHeight;
        const target = Math.round(sideColumn.getBoundingClientRect().height - tabHeight);
        if (infoCard.style.minHeight !== `${target}px`) infoCard.style.minHeight = `${target}px`;
        const room =
            formGrid.getBoundingClientRect().bottom - infoCard.getBoundingClientRect().bottom;
        const lift = Math.min(tabHeight, Math.max(room, 0));
        if (lift > 0) root.style.setProperty("--tab-lift", `${lift}px`);
    };
    placeTab();
    // The tab's title scrolls the page to the leave bank and keeps the link shareable.
    root.querySelector("[data-leave-anchor]")?.addEventListener("click", (event) => {
        event.preventDefault();
        root.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
        window.history.replaceState(null, "", "#leave-bank");
    });
    if (formGrid && sideColumn && "ResizeObserver" in window) {
        const observer = new window.ResizeObserver(() => placeTab());
        observer.observe(formGrid);
        observer.observe(sideColumn);
    }

    root.querySelectorAll("[data-count-to]").forEach((element) => {
        animateNumber(element, Number(element.dataset.countTo));
    });

    // Balance cards: past three the row scrolls; arrows and edge fades show only where cards hide.
    const carousel = root.querySelector(".leave-balance-carousel");
    const track = carousel?.querySelector(".leave-balance-grid");
    if (carousel && track) {
        const updateEdges = () => {
            const max = track.scrollWidth - track.clientWidth;
            carousel.dataset.scrollStart = String(track.scrollLeft <= 1);
            carousel.dataset.scrollEnd = String(track.scrollLeft >= max - 1);
        };
        const scrollByCard = (direction) => {
            const card = track.querySelector(".leave-balance-card");
            const gap = parseFloat(window.getComputedStyle(track).columnGap) || 0;
            const step = card ? card.getBoundingClientRect().width + gap : track.clientWidth;
            track.scrollBy({ left: direction * step, behavior: reducedMotion ? "auto" : "smooth" });
        };
        carousel.querySelector(".is-prev")?.addEventListener("click", () => scrollByCard(-1));
        carousel.querySelector(".is-next")?.addEventListener("click", () => scrollByCard(1));
        // The keyboard scrolls the focused row by whole cards too.
        track.addEventListener("keydown", (event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            scrollByCard(event.key === "ArrowRight" ? 1 : -1);
        });
        track.addEventListener("scroll", updateEdges, { passive: true });
        window.addEventListener("resize", updateEdges);
        updateEdges();
    }

    const staggerRows = (list) => {
        [...list.children].forEach((row, index) => row.style.setProperty("--row", String(index)));
    };

    // Accordions
    root.querySelectorAll(".leave-accordion-item").forEach((item) => {
        const trigger = item.querySelector(".leave-accordion-trigger");
        const panel = item.querySelector(".leave-accordion-panel");
        trigger?.addEventListener("click", () => {
            const open = item.dataset.open !== "true";
            item.dataset.open = String(open);
            trigger.setAttribute("aria-expanded", String(open));
            panel.inert = !open;
            if (open) panel.querySelectorAll("ul").forEach(staggerRows);
        });
    });
    root.querySelectorAll(".leave-accordion-panel ul").forEach(staggerRows);

    const flash = (element) => {
        element?.classList.add("is-changed");
        window.setTimeout(() => element?.classList.remove("is-changed"), 1200);
    };

    // Redraws a card of a type without a balance: days left of its limit, or days used.
    const renderCounted = (card) => {
        const taken = Number(card.dataset.taken);
        const pending = Number(card.dataset.pending);
        ["taken", "pending"].forEach((key) => {
            const stat = card.querySelector(`[data-stat="${key}"]`);
            if (!stat || stat.textContent === formatDays(Number(card.dataset[key]))) return;
            stat.textContent = formatDays(Number(card.dataset[key]));
            flash(stat);
        });
        const value = card.querySelector("[data-count-to]");
        if (!card.dataset.limit) {
            if (value) animateNumber(value, taken);
            return;
        }
        const limit = Number(card.dataset.limit);
        const left = Math.max(limit - taken - pending, 0);
        const share = Math.round((left / limit) * 100);
        if (value) animateNumber(value, left);
        card.classList.toggle("is-exhausted", left === 0);
        card.querySelector(".leave-meter")?.setAttribute("aria-valuenow", String(share));
        card.querySelector(".leave-meter span")?.style.setProperty("--fill", `${share}%`);
    };

    // Cancelling a request frees its booked or pending days on the matching card.
    const releaseDays = (row) => {
        // Types without a balance count this year's days: taken (approved) and pending.
        const counted = root.querySelector(
            `.leave-balance-card.is-counted[data-time-type-id="${row.dataset.timeTypeId}"]`,
        );
        if (counted) {
            const key = row.dataset.status === "APPROVED" ? "taken" : "pending";
            counted.dataset[key] = String(
                Math.max(Number(counted.dataset[key]) - Number(row.dataset.daysThisYear), 0),
            );
            renderCounted(counted);
            return;
        }

        const card = root.querySelector(
            `.leave-balance-card[data-time-type-id="${row.dataset.timeTypeId}"]`,
        );
        if (!card) return;
        const status = row.dataset.status;
        const days = Number(row.dataset.days) - Number(row.dataset.usedDays);
        const key = status === "APPROVED" ? "reserved" : "pending";
        const next = Math.max(Number(card.dataset[key]) - days, 0);
        card.dataset[key] = String(next);

        const stat = card.querySelector(`[data-stat="${key}"]`);
        if (stat) {
            stat.textContent = formatDays(next);
            stat.classList.add("is-changed");
            window.setTimeout(() => stat.classList.remove("is-changed"), 1200);
        }
        if (status !== "APPROVED") return;

        const balance = Number(card.dataset.balance);
        const available = balance - next;
        const value = card.querySelector("[data-count-to]");
        if (value) animateNumber(value, available);
        card.classList.toggle("is-negative", available < 0);
        const share = balance > 0 ? Math.round((Math.max(available, 0) / balance) * 100) : 0;
        card.querySelector(".leave-meter")?.setAttribute("aria-valuenow", String(share));
        card.querySelector(".leave-meter span")?.style.setProperty("--fill", `${share}%`);
    };

    const updateActiveCount = () => {
        const count = root.querySelectorAll(
            '.leave-request[data-status="PENDING"], .leave-request[data-status="APPROVED"]',
        ).length;
        const badge = root.querySelector("[data-active-count]");
        if (badge) badge.textContent = `${count} active`;
    };

    const dialog = document.querySelector("#leave-cancel-dialog");
    const dialogText = document.querySelector("#leave-cancel-text");
    let pendingRow = null;

    root.querySelector(".leave-request-list")?.addEventListener("click", (event) => {
        const button = event.target.closest("[data-cancel]");
        if (!button || !dialog) return;
        pendingRow = button.closest(".leave-request");
        const name = pendingRow.querySelector("strong")?.textContent ?? "leave";
        const period = pendingRow.querySelector(".leave-request-main span")?.textContent ?? "";
        dialogText.textContent = `${name}, ${period}. Its days will be free to book again.`;
        dialog.returnValue = "";
        dialog.showModal();
    });

    dialog?.addEventListener("close", async () => {
        const row = pendingRow;
        pendingRow = null;
        if (dialog.returnValue !== "confirm" || !row) return;

        const button = row.querySelector("[data-cancel]");
        button.disabled = true;
        try {
            const response = await fetch(`/api/leave-requests/${row.dataset.id}/cancel`, {
                method: "PATCH",
                headers: { Accept: "application/json" },
            });
            if (!response.ok) {
                button.disabled = false;
                showToast(await readError(response), "error");
                return;
            }
            releaseDays(row);
            row.dataset.status = "CANCELLED";
            const status = row.querySelector(".leave-status");
            status.className = "leave-status leave-status-cancelled";
            status.textContent = "Cancelled";
            button.remove();
            updateActiveCount();
            showToast("Leave request cancelled.");
        } catch {
            button.disabled = false;
            showToast("Network error. Please try again.", "error");
        }
    });

    // Balance history
    const historyList = document.querySelector("#leave-history-list");
    const moreButton = document.querySelector("#leave-history-more");
    const typeSelect = document.querySelector("#leave-history-type");
    const limit = Number(historyList?.dataset.limit) || 10;
    let page = 1;

    const historyRow = (item, index) => {
        const row = document.createElement("li");
        row.className = `leave-history-row is-${item.amount >= 0 ? "accrual" : "usage"}`;
        row.style.setProperty("--row", String(index));
        const amount = document.createElement("span");
        amount.className = "leave-history-amount";
        amount.textContent = `${item.amount >= 0 ? "+" : "−"}${formatDays(Math.abs(item.amount))}`;
        const text = document.createElement("div");
        const description = document.createElement("strong");
        description.textContent = item.description;
        const name = document.createElement("small");
        name.textContent = item.name;
        text.append(description, name);
        const time = document.createElement("time");
        time.dateTime = item.createdAt;
        time.textContent = dateFormat.format(new Date(item.createdAt));
        row.append(amount, text, time);
        return row;
    };

    const loadHistory = async (nextPage, replace) => {
        if (!historyList) return;
        const query = new URLSearchParams({ page: String(nextPage), limit: String(limit) });
        if (typeSelect?.value) query.set("timeTypeId", typeSelect.value);
        historyList.setAttribute("aria-busy", "true");
        if (moreButton) moreButton.disabled = true;
        try {
            const response = await fetch(`/api/leave-balances/transactions?${query}`, {
                headers: { Accept: "application/json" },
            });
            if (!response.ok) {
                showToast(await readError(response), "error");
                return;
            }
            const result = await response.json();
            if (replace) historyList.replaceChildren();
            const rows = result.transactions.map(historyRow);
            if (replace && rows.length === 0) {
                const empty = document.createElement("li");
                empty.className = "leave-empty";
                empty.textContent = "No balance changes yet.";
                rows.push(empty);
            }
            historyList.append(...rows);
            page = nextPage;
            if (moreButton) moreButton.hidden = !result.hasNext;
        } catch {
            showToast("Network error. Please try again.", "error");
        } finally {
            historyList.removeAttribute("aria-busy");
            if (moreButton) moreButton.disabled = false;
        }
    };

    moreButton?.addEventListener("click", () => loadHistory(page + 1, false));
    typeSelect?.addEventListener("change", () => loadHistory(1, true));
})();
