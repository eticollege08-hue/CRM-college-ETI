// Payroll months, one month's entries and the payments queue. Every action goes through the
// existing /api routes; the page reloads afterwards so all totals come from the server again.
const page = document.querySelector("[data-payroll-page]");
if (page) {
    const TOAST_KEY = "payroll-toast";
    const toastsEl = document.querySelector("[data-toasts]");
    const ACTION_LABELS = {
        submit: "submitted",
        approve: "approved",
        pay: "marked as paid",
    };

    /* ---------- helpers ---------- */

    function showToast(message, isError = false) {
        if (!toastsEl) return;
        const toast = document.createElement("div");
        toast.className = `payroll-toast${isError ? " is-error" : ""}`;
        toast.textContent = message;
        toastsEl.append(toast);
        window.setTimeout(() => {
            toast.classList.add("is-leaving");
            window.setTimeout(() => toast.remove(), 260);
        }, 4500);
    }

    // The message survives the reload that refreshes the totals.
    function reloadWith(message, isError = false) {
        window.sessionStorage.setItem(TOAST_KEY, JSON.stringify({ message, isError }));
        window.location.reload();
    }

    const pending = window.sessionStorage.getItem(TOAST_KEY);
    if (pending) {
        window.sessionStorage.removeItem(TOAST_KEY);
        try {
            const { message, isError } = JSON.parse(pending);
            showToast(message, isError);
        } catch {
            // A broken value is simply dropped.
        }
    }

    async function request(url, method = "GET", body) {
        const response = await fetch(url, {
            method,
            credentials: "same-origin",
            headers: {
                Accept: "application/json",
                ...(body === undefined ? {} : { "Content-Type": "application/json" }),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const data = await response.json().catch(() => ({}));
        if (response.status === 401) {
            const params = new URLSearchParams({
                next: window.location.pathname,
                reason: "expired",
            });
            window.location.assign(`/login?${params}`);
            return new Promise(() => {});
        }
        if (!response.ok) {
            const details = Array.isArray(data.details) ? data.details : [];
            const detail = details.map((item) => item.message).filter(Boolean)[0];
            throw new Error(detail || data.message || "Request failed.");
        }
        return data;
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function money(amount, currency) {
        const value = Number(amount).toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        });
        return `${currency} ${value}`;
    }

    // Two decimals at most, positive; mirrors the API validation so errors show on the field.
    function parseAmount(input) {
        const value = Number(String(input.value).replace(",", "."));
        if (!Number.isFinite(value) || value <= 0) return null;
        if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) return null;
        return value;
    }

    /* ---------- dialogs ---------- */

    function dialog(name) {
        return document.querySelector(`[data-dialog="${name}"]`);
    }

    function setFieldError(form, message) {
        const error = form.querySelector("[data-field-error]");
        if (error) error.textContent = message || "";
        const field = form.querySelector("input, textarea");
        if (field) field.toggleAttribute("aria-invalid", Boolean(message));
    }

    document.addEventListener("click", (event) => {
        const close = event.target.closest("[data-close-dialog]");
        if (close) close.closest("dialog")?.close();
    });

    // Resolves with the submitted form, or null when the dialog is dismissed.
    function openForm(name, validate) {
        const node = dialog(name);
        const form = node.querySelector("form");
        setFieldError(form, "");
        return new Promise((resolve) => {
            const onSubmit = (event) => {
                event.preventDefault();
                const error = validate ? validate(form) : "";
                if (error) {
                    setFieldError(form, error);
                    return;
                }
                cleanup();
                node.close();
                resolve(form);
            };
            const onClose = () => {
                cleanup();
                resolve(null);
            };
            const cleanup = () => {
                form.removeEventListener("submit", onSubmit);
                node.removeEventListener("close", onClose);
            };
            form.addEventListener("submit", onSubmit);
            node.addEventListener("close", onClose);
            node.showModal();
            form.querySelector("input:not([type=hidden]), textarea, [type=submit]")?.focus();
        });
    }

    async function confirmAction({ title, text, submit, danger = false }) {
        const node = dialog("confirm");
        node.querySelector("[data-confirm-title]").textContent = title;
        node.querySelector("[data-confirm-text]").textContent = text;
        const button = node.querySelector("[data-confirm-submit]");
        button.textContent = submit;
        button.classList.toggle("payroll-btn-danger", danger);
        return Boolean(await openForm("confirm"));
    }

    async function askReason({ title, text, submit }) {
        const node = dialog("reason");
        node.querySelector("[data-reason-title]").textContent = title;
        node.querySelector("[data-reason-text]").textContent = text;
        node.querySelector("[data-reason-submit]").textContent = submit;
        const textarea = node.querySelector("textarea");
        textarea.value = "";
        const form = await openForm("reason", (current) =>
            current.elements.reason.value.trim() ? "" : "Enter a reason.",
        );
        return form ? form.elements.reason.value.trim() : null;
    }

    async function askAmount(name, { text, currency, amount, max }) {
        const node = dialog(name);
        node.querySelector(`[data-${name}-text]`).textContent = text;
        node.querySelector(`[data-${name}-currency]`).textContent = currency;
        const input = node.querySelector("input[name=amount]");
        input.value = amount;
        if (max !== undefined) input.max = String(max);
        else input.removeAttribute("max");
        const form = await openForm(name, () => {
            const value = parseAmount(input);
            if (value === null) return "Enter a positive amount with at most 2 decimals.";
            if (max !== undefined && value > max) {
                return `The amount cannot exceed ${money(max, currency)}.`;
            }
            return "";
        });
        return form ? parseAmount(input) : null;
    }

    // Runs one request per id, one after another, and reports how many worked.
    async function runBulk(ids, run, doneLabel) {
        let done = 0;
        const errors = [];
        for (const id of ids) {
            try {
                await run(id);
                done += 1;
            } catch (error) {
                errors.push(error.message);
            }
        }
        const summary = `${done} of ${ids.length} ${doneLabel}.`;
        if (!errors.length) return reloadWith(summary);
        reloadWith(`${summary} First error: ${errors[0]}`, true);
    }

    function lockWhile(button, promise) {
        if (button) button.disabled = true;
        return promise.finally(() => {
            if (button) button.disabled = false;
        });
    }

    /* ---------- payroll months: close and reopen ---------- */

    document.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-payroll-action]");
        if (!button) return;
        const { payrollAction: action, id, label } = button.dataset;
        const isClose = action === "close";
        const confirmed = await confirmAction(
            isClose
                ? {
                      title: `Close ${label}?`,
                      text: "Amounts are frozen and payments can be created. Draft work days of the month are deleted; the month cannot close while work days or paid leave wait for review.",
                      submit: "Close month",
                  }
                : {
                      title: `Reopen ${label}?`,
                      text: "Hours, leave and bonuses of the month can change again. A month with payments in progress cannot be reopened.",
                      submit: "Reopen",
                  },
        );
        if (!confirmed) return;
        try {
            const data = await lockWhile(button, request(`/api/payrolls/${id}/${action}`, "PATCH"));
            const deleted = data.payroll?.deletedDraftDays;
            reloadWith(deleted ? `${data.message}. Deleted draft days: ${deleted}.` : data.message);
        } catch (error) {
            showToast(error.message, true);
        }
    });

    /* ---------- selection and bulk toolbars ---------- */

    const toolbar = page.querySelector("[data-bulk-toolbar]");
    const selectAll = page.querySelector("[data-select-all]");
    const boxes = () => [...page.querySelectorAll("[data-select-entry], [data-select-payment]")];
    const selected = () => boxes().filter((box) => box.checked);

    function refreshToolbar() {
        if (!toolbar) return;
        const count = selected().length;
        toolbar.hidden = count === 0;
        toolbar.querySelector("[data-bulk-count]").textContent = `${count} selected`;
        if (selectAll) {
            const all = boxes();
            selectAll.checked = all.length > 0 && count === all.length;
            selectAll.indeterminate = count > 0 && count < all.length;
        }
    }

    if (selectAll && !boxes().length) selectAll.disabled = true;
    selectAll?.addEventListener("change", () => {
        for (const box of boxes()) box.checked = selectAll.checked;
        refreshToolbar();
    });
    page.addEventListener("change", (event) => {
        if (event.target.matches("[data-select-entry], [data-select-payment]")) refreshToolbar();
    });

    /* ---------- one payroll month ---------- */

    const createPayment = (payrollEntryId, amount) =>
        request("/api/payments", "POST", { payrollEntryId, amount });

    page.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-create-payment]");
        if (!button) return;
        const remaining = Number(button.dataset.remaining);
        const { currency, name } = button.dataset;
        const amount = await askAmount("create", {
            text: `Left to pay ${name}: ${money(remaining, currency)}. Pay all of it or a part, e.g. an advance.`,
            currency,
            amount: remaining,
            max: remaining,
        });
        if (amount === null) return;
        try {
            await lockWhile(button, createPayment(button.dataset.createPayment, amount));
            reloadWith(`Draft payment of ${money(amount, currency)} created for ${name}.`);
        } catch (error) {
            showToast(error.message, true);
        }
    });

    // event.currentTarget is null after an await, so handlers keep the button themselves.
    page.querySelector("[data-bulk-drafts]")?.addEventListener("click", async (event) => {
        const button = event.currentTarget;
        const entries = selected().map((box) => ({
            id: box.value,
            amount: Number(box.dataset.remaining),
        }));
        const confirmed = await confirmAction({
            title: `Create ${entries.length} draft payments?`,
            text: "Each selected employee gets a draft for everything that is left to pay this month.",
            submit: "Create drafts",
        });
        if (!confirmed) return;
        button.disabled = true;
        const amounts = new Map(entries.map(({ id, amount }) => [id, amount]));
        await runBulk(
            entries.map(({ id }) => id),
            (id) => createPayment(id, amounts.get(id)),
            "drafts created",
        );
    });

    /* ---------- entry drawer ---------- */

    const drawer = document.querySelector("[data-entry-drawer]");

    function section(title, rows, emptyText) {
        const wrap = el("section", "payroll-drawer-section");
        wrap.append(el("h3", "", title));
        if (!rows.length) {
            wrap.append(el("p", "payroll-muted", emptyText));
            return wrap;
        }
        const list = el("dl", "payroll-drawer-list");
        for (const [label, value, className] of rows) {
            const row = el("div", className || "");
            row.append(el("dt", "", label), el("dd", "", value));
            list.append(row);
        }
        wrap.append(list);
        return wrap;
    }

    async function openEntry(id, name) {
        if (!drawer) return;
        drawer.querySelector("[data-drawer-title]").textContent = name;
        const body = drawer.querySelector("[data-drawer-body]");
        body.replaceChildren(el("p", "payroll-muted", "Loading…"));
        drawer.hidden = false;
        drawer.querySelector("[data-close-drawer]").focus();
        try {
            const [{ payrollEntry: entry }, { payments }] = await Promise.all([
                request(`/api/payroll-entries/${id}`),
                request(`/api/payments?payrollEntryId=${id}&limit=100`),
            ]);
            const { currency } = entry;
            const hours = entry.lines.map((line) => [
                `${line.typeName} · ${line.hours} h × ${line.multiplier}`,
                money(line.amount, currency),
            ]);
            const leave = entry.leaveLines.map((line) => [
                `${line.typeName} · ${line.days} d × ${line.payMultiplier}`,
                money(line.amount, currency),
            ]);
            const adjustments = entry.adjustments.map((item) => [
                `${item.type === "BONUS" ? "Bonus" : "Deduction"}${item.reason ? ` · ${item.reason}` : ""}`,
                `${item.type === "BONUS" ? "+" : "−"}${money(item.amount, currency)}`,
                item.type === "BONUS" ? "is-positive" : "is-negative",
            ]);
            const paymentRows = payments.map((payment) => [
                `${payment.status.charAt(0)}${payment.status.slice(1).toLowerCase()}${
                    payment.paidAt
                        ? ` · ${new Date(payment.paidAt).toLocaleDateString("en-CA")}`
                        : ""
                }${payment.rejectReason ? ` · ${payment.rejectReason}` : ""}${
                    payment.cancelReason ? ` · ${payment.cancelReason}` : ""
                }`,
                money(payment.amount, currency),
                ["REJECTED", "CANCELLED"].includes(payment.status) ? "is-muted" : "",
            ]);
            const total = el("p", "payroll-drawer-total");
            total.append(
                el("span", "", "Accrued"),
                el("strong", "", money(entry.totalAmount, currency)),
            );
            body.replaceChildren(
                total,
                section("Hours", hours, "No approved hours."),
                section("Paid leave", leave, "No paid leave."),
                section("Bonuses and deductions", adjustments, "None."),
                section("Payments", paymentRows, "No payments yet."),
            );
        } catch (error) {
            body.replaceChildren(el("p", "payroll-field-error", error.message));
        }
    }

    page.addEventListener("click", (event) => {
        const button = event.target.closest("[data-open-entry]");
        if (button) openEntry(button.dataset.openEntry, button.textContent.trim());
    });
    drawer?.querySelector("[data-close-drawer]").addEventListener("click", () => {
        drawer.hidden = true;
    });
    document.addEventListener("keydown", (event) => {
        if (
            event.key === "Escape" &&
            drawer &&
            !drawer.hidden &&
            !document.querySelector("dialog[open]")
        ) {
            drawer.hidden = true;
        }
    });

    /* ---------- payments queue ---------- */

    for (const select of page.querySelectorAll("[data-auto-submit]")) {
        select.addEventListener("change", () => select.form.submit());
    }

    const picker = page.querySelector("[data-person-picker]");
    if (picker) setUpPersonPicker(picker);

    const transition = (id, action, body) =>
        request(`/api/payments/${id}/${action}`, "PATCH", body);

    page.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-payment-action]");
        if (!button) return;
        const { paymentAction: action, id, summary } = button.dataset;
        try {
            if (action === "submit" || action === "approve") {
                const data = await lockWhile(button, transition(id, action));
                return reloadWith(data.message);
            }
            if (action === "pay") {
                const confirmed = await confirmAction({
                    title: "Mark as paid?",
                    text: `Confirm that ${summary} has been transferred. The employee will be notified.`,
                    submit: "Mark as paid",
                });
                if (!confirmed) return;
                const data = await lockWhile(button, transition(id, "pay"));
                return reloadWith(data.message);
            }
            if (action === "reject" || action === "cancel") {
                const isReject = action === "reject";
                const reason = await askReason({
                    title: isReject ? "Reject payment" : "Cancel payment",
                    text: isReject
                        ? `${summary} will not be paid. Other reviewers will see the reason; create a new draft if needed.`
                        : `${summary} will not be paid out; its amount becomes free for a new payment.`,
                    submit: isReject ? "Reject" : "Cancel payment",
                });
                if (reason === null) return;
                const data = await lockWhile(
                    button,
                    transition(
                        id,
                        action,
                        isReject ? { rejectReason: reason } : { cancelReason: reason },
                    ),
                );
                return reloadWith(data.message);
            }
            if (action === "delete") {
                const confirmed = await confirmAction({
                    title: "Delete draft?",
                    text: `The draft of ${summary} will be deleted.`,
                    submit: "Delete",
                    danger: true,
                });
                if (!confirmed) return;
                const data = await lockWhile(button, request(`/api/payments/${id}`, "DELETE"));
                return reloadWith(data.message);
            }
            if (action === "edit") {
                const { currency, name } = button.dataset;
                const amount = await askAmount("edit", {
                    text: `Draft payment to ${name}.`,
                    currency,
                    amount: button.dataset.amount,
                });
                if (amount === null) return;
                const data = await lockWhile(
                    button,
                    request(`/api/payments/${id}`, "PATCH", { amount }),
                );
                return reloadWith(data.message);
            }
        } catch (error) {
            showToast(error.message, true);
        }
    });

    page.querySelector("[data-bulk-action]")?.addEventListener("click", async (event) => {
        const button = event.currentTarget;
        const action = button.dataset.bulkAction;
        const ids = selected().map((box) => box.value);
        if (action === "pay") {
            const confirmed = await confirmAction({
                title: `Mark ${ids.length} payments as paid?`,
                text: "Confirm that every selected payment has been transferred. Employees will be notified.",
                submit: "Mark as paid",
            });
            if (!confirmed) return;
        }
        button.disabled = true;
        await runBulk(ids, (id) => transition(id, action), ACTION_LABELS[action]);
    });
}

// Employee filter of the payments queue: search by name or position, pick with mouse or keys.
function setUpPersonPicker(picker) {
    const trigger = picker.querySelector("[data-person-trigger]");
    const panel = picker.querySelector(".person-picker");
    const search = picker.querySelector("[data-person-search]");
    const input = picker.querySelector('input[name="employeeId"]');
    const empty = picker.querySelector(".person-empty");
    const options = [...picker.querySelectorAll(".person-option")];
    let active = null;

    const visible = () => options.filter((option) => !option.hidden);

    const setActive = (option) => {
        active?.classList.remove("is-active");
        active = option ?? null;
        if (!active) {
            search.removeAttribute("aria-activedescendant");
            return;
        }
        active.classList.add("is-active");
        search.setAttribute("aria-activedescendant", active.id);
        active.scrollIntoView({ block: "nearest" });
    };

    const filter = () => {
        const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        for (const option of options) {
            option.hidden = !words.every((word) => option.dataset.search.includes(word));
        }
        const shown = visible();
        empty.hidden = shown.length > 0;
        setActive(shown[0]);
    };

    const open = () => {
        panel.hidden = false;
        trigger.setAttribute("aria-expanded", "true");
        search.value = "";
        filter();
        setActive(options.find((option) => option.getAttribute("aria-selected") === "true"));
        search.focus();
    };

    const close = (restoreFocus) => {
        panel.hidden = true;
        trigger.setAttribute("aria-expanded", "false");
        if (restoreFocus) trigger.focus();
    };

    const choose = (option) => {
        close(true);
        if (option.dataset.value === input.value) return;
        input.value = option.dataset.value;
        // A new filter starts from the first page.
        input.form.submit();
    };

    trigger.addEventListener("click", () => (panel.hidden ? open() : close(true)));
    search.addEventListener("input", filter);
    search.addEventListener("keydown", (event) => {
        const shown = visible();
        const index = shown.indexOf(active);
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!shown.length) return;
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive(shown[(index + step + shown.length) % shown.length]);
        } else if (event.key === "Enter") {
            event.preventDefault();
            if (active) choose(active);
        } else if (event.key === "Escape") {
            event.preventDefault();
            close(true);
        }
    });
    for (const option of options) {
        option.addEventListener("mousemove", () => active !== option && setActive(option));
        option.addEventListener("click", () => choose(option));
    }
    document.addEventListener("pointerdown", (event) => {
        if (!panel.hidden && !picker.contains(event.target)) close(false);
    });
    picker.addEventListener("focusout", (event) => {
        if (!panel.hidden && event.relatedTarget && !picker.contains(event.relatedTarget)) {
            close(false);
        }
    });
}
