const root = document.querySelector("[data-settings]");
if (root) {
    const bootstrapEl = document.querySelector("#settings-bootstrap");
    const initial = bootstrapEl ? JSON.parse(bootstrapEl.textContent || "{}") : {};
    const types = new Map();
    for (const type of [...(initial.workTypes || []), ...(initial.leaveTypes || [])]) {
        types.set(type.id, type);
    }

    const UNIT_LABELS = { DAY: "day", WEEK: "week", MONTH: "month", YEAR: "year" };
    const EVENT_LABELS = {
        VACATION: "Vacation",
        SICK_LEAVE: "Sick leave",
        TIME_OFF: "Time off",
        LEAVE: "Leave",
    };

    const toastsEl = document.querySelector("#settings-toasts");
    const tablist = root.querySelector("[role='tablist']");
    const tabs = [...root.querySelectorAll("[role='tab']")];
    const indicator = root.querySelector(".settings-tab-indicator");

    /* ---------- helpers ---------- */

    function showToast(message, isError = false) {
        const toast = document.createElement("div");
        toast.className = `settings-toast${isError ? " is-error" : ""}`;
        toast.textContent = message;
        toastsEl.append(toast);
        window.setTimeout(() => {
            toast.classList.add("is-leaving");
            window.setTimeout(() => toast.remove(), 260);
        }, 4000);
    }

    async function request(url, body, method = "PATCH") {
        const response = await fetch(url, {
            method,
            credentials: "same-origin",
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify(body),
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
            const error = new Error(data.message || "Request failed.");
            error.details = Array.isArray(data.details) ? data.details : [];
            throw error;
        }
        return data;
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    const plural = (count, word) => `${count} ${word}${Number(count) === 1 ? "" : "s"}`;

    function flash(node) {
        node.classList.remove("is-flash");
        // Restart the animation when the same card is saved twice in a row.
        void node.offsetWidth;
        node.classList.add("is-flash");
        node.addEventListener("animationend", () => node.classList.remove("is-flash"), {
            once: true,
        });
    }

    /* ---------- tabs ---------- */

    function moveIndicator(tab) {
        if (!indicator || !tab) return;
        indicator.style.setProperty("--tab-left", `${tab.offsetLeft}px`);
        indicator.style.setProperty("--tab-width", `${tab.offsetWidth}px`);
    }

    function selectTab(tab, focus = false) {
        for (const item of tabs) {
            const selected = item === tab;
            item.setAttribute("aria-selected", String(selected));
            item.tabIndex = selected ? 0 : -1;
            const panel = document.getElementById(item.getAttribute("aria-controls"));
            if (panel) panel.hidden = !selected;
        }
        moveIndicator(tab);
        if (focus) tab.focus();
        const url = new URL(window.location.href);
        url.searchParams.set("tab", tab.dataset.tab);
        window.history.replaceState(null, "", url);
    }

    if (tablist && tabs.length) {
        const current = tabs.find((tab) => tab.getAttribute("aria-selected") === "true") || tabs[0];
        moveIndicator(current);
        // Enable the indicator's transition only after its first placement.
        window.requestAnimationFrame(() => tablist.classList.add("is-ready"));
        window.addEventListener("resize", () =>
            moveIndicator(tabs.find((tab) => tab.getAttribute("aria-selected") === "true")),
        );

        tablist.addEventListener("click", (event) => {
            const tab = event.target.closest("[role='tab']");
            if (tab && tab.getAttribute("aria-selected") !== "true") selectTab(tab);
        });
        tablist.addEventListener("keydown", (event) => {
            const index = tabs.indexOf(document.activeElement);
            if (index < 0) return;
            const moves = { ArrowRight: 1, ArrowLeft: -1 };
            let next = null;
            if (event.key in moves)
                next = tabs[(index + moves[event.key] + tabs.length) % tabs.length];
            if (event.key === "Home") next = tabs[0];
            if (event.key === "End") next = tabs[tabs.length - 1];
            if (!next) return;
            event.preventDefault();
            selectTab(next, true);
        });
    }

    /* ---------- rendering ---------- */

    function buildSwitch(type) {
        const button = el("button", "settings-switch");
        button.type = "button";
        button.setAttribute("role", "switch");
        button.setAttribute("aria-checked", String(type.isActive));
        button.setAttribute("aria-label", `${type.isActive ? "Disable" : "Enable"} ${type.name}`);
        button.dataset.toggleType = type.id;
        const thumb = el("span", "settings-switch-thumb");
        thumb.setAttribute("aria-hidden", "true");
        button.append(thumb);
        return button;
    }

    function buildWorkRow(type) {
        const row = el("div", `settings-row settings-item${type.isActive ? "" : " is-inactive"}`);
        row.setAttribute("role", "row");
        row.dataset.typeId = type.id;

        const name = el("span", "settings-type-name");
        name.append(el("strong", "", type.name), el("code", "", type.codeName));
        const multiplier = el("span");
        multiplier.append(el("span", "settings-multiplier", `×${type.defaultMultiplier}`));
        const status = el("span");
        status.append(buildSwitch(type));
        const actions = el("span", "settings-row-actions");
        const edit = el("button", "settings-ghost-btn", "Edit");
        edit.type = "button";
        edit.dataset.editWork = type.id;
        actions.append(edit);

        for (const cell of [name, multiplier, status, actions]) cell.setAttribute("role", "cell");
        row.append(name, multiplier, status, actions);
        return row;
    }

    function policyItems(policy) {
        const items = [
            ["Balance", policy.hasBalance ? "Tracked" : "Not tracked", policy.hasBalance],
        ];
        if (policy.hasBalance) {
            const unit = UNIT_LABELS[policy.accrualUnit];
            const every =
                policy.accrualInterval === 1 ? unit : plural(policy.accrualInterval, unit);
            const accrual =
                policy.accrualAmount > 0
                    ? `+${plural(policy.accrualAmount, "day")} every ${every}`
                    : "None";
            items.push(
                ["Initial grant", plural(policy.initialGrant, "day")],
                ["Accrual", accrual],
                ["Negative balance", policy.allowNegativeBalance ? "Allowed" : "Not allowed"],
            );
        }
        items.push([
            "Pay",
            policy.isPaid ? `Paid ×${policy.payMultiplier}` : "Unpaid",
            policy.isPaid,
        ]);
        return items;
    }

    function buildLeaveCard(type) {
        const card = el(
            "article",
            `settings-leave-card settings-item${type.isActive ? "" : " is-inactive"}`,
        );
        card.dataset.typeId = type.id;

        const head = el("div", "settings-leave-head");
        const title = el("div");
        const badge = el(
            "span",
            `settings-event-badge is-${String(type.eventType).toLowerCase()}`,
            EVENT_LABELS[type.eventType] || type.eventType,
        );
        title.append(el("h3", "", type.name), badge);
        head.append(title, buildSwitch(type));
        card.append(head);

        if (type.leavePolicy) {
            const list = el("ul", "settings-policy");
            for (const [label, value, state] of policyItems(type.leavePolicy)) {
                const item = el("li");
                if (state !== undefined) item.className = state ? "is-on" : "is-off";
                item.append(el("span", "", label), el("b", "", value));
                list.append(item);
            }
            card.append(list);
        }

        const foot = el("div", "settings-leave-foot");
        const edit = el("button", "settings-ghost-btn", "Edit policy");
        edit.type = "button";
        edit.dataset.editLeave = type.id;
        foot.append(el("code", "", type.codeName), edit);
        card.append(foot);
        return card;
    }

    // Replaces the rendered row or card in place and keeps its stagger index.
    function replaceType(type) {
        types.set(type.id, type);
        const current = root.querySelector(`.settings-item[data-type-id="${type.id}"]`);
        if (!current) return;
        const next = type.type === "WORK" ? buildWorkRow(type) : buildLeaveCard(type);
        next.style.setProperty("--i", current.style.getPropertyValue("--i") || "0");
        // Skip the entrance animation; the flash shows what changed instead.
        next.style.animation = "none";
        current.replaceWith(next);
        window.requestAnimationFrame(() => {
            next.style.animation = "";
            flash(next);
        });
    }

    /* ---------- invoices ---------- */

    const defaultsForm = document.querySelector("#invoice-defaults-form");
    const sellerForm = document.querySelector("#invoice-seller-form");

    // Native constraints mark the fields; the server still validates the whole body.
    function checkFields(form) {
        const invalid = [...form.querySelectorAll("input, textarea")].filter((field) => {
            const valid = field.checkValidity();
            field.classList.toggle("is-invalid", !valid);
            return !valid;
        });
        if (!invalid.length) return true;
        showFormError(form, new Error("Check the highlighted fields."));
        invalid[0].focus();
        return false;
    }

    const formValues = (form) =>
        Object.fromEntries(
            [...form.querySelectorAll("input, textarea")].map((field) => [
                field.name,
                field.value.trim(),
            ]),
        );

    if (defaultsForm) {
        const fields = defaultsForm.elements;
        const preview = defaultsForm.querySelector("[data-number-preview]");
        let savedNumber = fields.nextNumber.value;
        const syncPreview = () => {
            preview.textContent =
                fields.numberPrefix.value.trim() + fields.nextNumber.value.padStart(4, "0");
        };
        defaultsForm.addEventListener("input", syncPreview);
        syncPreview();

        defaultsForm.addEventListener("submit", (event) => {
            event.preventDefault();
            resetForm(defaultsForm);
            if (!checkFields(defaultsForm)) return;
            const { nextNumber, ...body } = formValues(defaultsForm);
            body.currency = body.currency.toUpperCase();
            body.dueDays = Number(body.dueDays);
            // An untouched number is not sent: invoices created meanwhile keep the sequence.
            if (nextNumber !== savedNumber) body.nextNumber = Number(nextNumber);
            submitWith(defaultsForm, async () => {
                const data = await request("/api/invoices/defaults", body, "PUT");
                savedNumber = nextNumber;
                fields.currency.value = body.currency;
                flash(defaultsForm);
                showToast(data.message);
            });
        });
    }

    sellerForm?.addEventListener("submit", (event) => {
        event.preventDefault();
        resetForm(sellerForm);
        if (!checkFields(sellerForm)) return;
        submitWith(sellerForm, async () => {
            const data = await request("/api/invoices/seller", formValues(sellerForm), "PUT");
            flash(sellerForm);
            showToast(data.message);
        });
    });

    /* ---------- active toggle ---------- */

    root.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-toggle-type]");
        if (!button || button.classList.contains("is-busy")) return;
        const type = types.get(button.dataset.toggleType);
        if (!type) return;

        const isActive = !type.isActive;
        // Optimistic: the switch slides right away and rolls back on failure.
        button.setAttribute("aria-checked", String(isActive));
        button.classList.add("is-busy");
        button.closest(".settings-item")?.classList.toggle("is-inactive", !isActive);
        try {
            const data = await request(`/api/time-types/${type.id}`, { isActive });
            replaceType(data.timeType);
            showToast(`${data.timeType.name} ${isActive ? "enabled" : "disabled"}`);
        } catch (error) {
            button.setAttribute("aria-checked", String(type.isActive));
            button.closest(".settings-item")?.classList.toggle("is-inactive", !type.isActive);
            showToast(error.message, true);
        } finally {
            button.classList.remove("is-busy");
        }
    });

    /* ---------- dialogs ---------- */

    function showFormError(form, error) {
        const alert = form.querySelector(".settings-alert");
        alert.replaceChildren(document.createTextNode(error.message));
        if (error.details?.length) {
            const list = el("ul");
            for (const detail of error.details) {
                list.append(
                    el(
                        "li",
                        "",
                        detail.field ? `${detail.field}: ${detail.message}` : detail.message,
                    ),
                );
            }
            alert.append(list);
        }
        alert.hidden = false;
    }

    function resetForm(form) {
        const alert = form.querySelector(".settings-alert");
        alert.hidden = true;
        alert.replaceChildren();
        for (const input of form.querySelectorAll(".is-invalid"))
            input.classList.remove("is-invalid");
    }

    for (const dialog of document.querySelectorAll(".settings-dialog")) {
        dialog.addEventListener("click", (event) => {
            if (event.target.closest("[data-close-dialog]")) return dialog.close();
            if (event.target !== dialog) return;
            // The dialog's own padding is also the event target; only the backdrop closes it.
            const rect = dialog.getBoundingClientRect();
            const outside =
                event.clientX < rect.left ||
                event.clientX > rect.right ||
                event.clientY < rect.top ||
                event.clientY > rect.bottom;
            if (outside) dialog.close();
        });
        dialog.addEventListener("close", () => closeSelect());
    }

    /* ---------- custom select ---------- */

    // The native select stays the form value; the button and list only mirror it. The list is
    // fixed-positioned because collapsible blocks clip overflow.
    let openSelect = null;

    function closeSelect({ focusTrigger = false } = {}) {
        if (!openSelect) return;
        const { trigger, menu } = openSelect;
        menu.classList.remove("is-open");
        menu.hidden = true;
        trigger.setAttribute("aria-expanded", "false");
        if (focusTrigger) trigger.focus();
        openSelect = null;
    }

    function placeMenu(trigger, menu) {
        // A transformed ancestor (the dialog while it animates in) moves the origin of
        // position: fixed, so measure where (0, 0) actually lands and offset from there.
        menu.style.left = "0px";
        menu.style.top = "0px";
        // The closed state is translated and scaled; measure without it.
        menu.style.transition = "none";
        menu.style.transform = "none";
        const origin = menu.getBoundingClientRect();
        menu.style.transform = "";
        void menu.offsetWidth;
        menu.style.transition = "";
        const rect = trigger.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        const above = spaceBelow < menu.offsetHeight + 12 && rect.top > spaceBelow;
        menu.classList.toggle("is-above", above);
        menu.style.width = `${rect.width}px`;
        menu.style.left = `${rect.left - origin.left}px`;
        const top = above ? rect.top - menu.offsetHeight - 4 : rect.bottom + 4;
        menu.style.top = `${top - origin.top}px`;
    }

    const selectSyncs = [];

    function enhanceSelect(select) {
        const wrapper = el("div", "settings-select");
        const trigger = el("button", "settings-input settings-select-trigger");
        trigger.type = "button";
        trigger.setAttribute("aria-haspopup", "listbox");
        trigger.setAttribute("aria-expanded", "false");
        const label = el("span", "settings-select-label");
        const chevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        chevron.setAttribute("viewBox", "0 0 24 24");
        chevron.setAttribute("aria-hidden", "true");
        chevron.classList.add("settings-select-chevron");
        chevron.innerHTML = '<path d="m7 10 5 5 5-5"/>';
        trigger.append(label, chevron);

        const menu = el("ul", "settings-select-menu");
        menu.setAttribute("role", "listbox");
        menu.hidden = true;

        // Keeps the visible label tied to the field label for screen readers.
        const fieldLabel = select.closest("label")?.querySelector("span");
        if (fieldLabel) {
            fieldLabel.id ||= `${select.name}-label`;
            label.id = `${select.name}-value`;
            trigger.setAttribute("aria-labelledby", `${fieldLabel.id} ${label.id}`);
            menu.setAttribute("aria-labelledby", fieldLabel.id);
        }

        select.hidden = true;
        select.tabIndex = -1;
        wrapper.append(trigger, menu);
        select.after(wrapper);

        const sync = () => {
            label.textContent = select.options[select.selectedIndex]?.textContent || "";
            menu.replaceChildren(
                ...[...select.options].map((option) => {
                    const item = el("li", "", option.textContent);
                    item.setAttribute("role", "option");
                    item.tabIndex = -1;
                    item.dataset.value = option.value;
                    item.setAttribute("aria-selected", String(option.value === select.value));
                    return item;
                }),
            );
        };

        const choose = (value) => {
            closeSelect({ focusTrigger: true });
            if (select.value === value) return;
            select.value = value;
            sync();
            select.dispatchEvent(new window.Event("input", { bubbles: true }));
            select.dispatchEvent(new window.Event("change", { bubbles: true }));
        };

        const open = () => {
            closeSelect();
            sync();
            menu.hidden = false;
            placeMenu(trigger, menu);
            trigger.setAttribute("aria-expanded", "true");
            openSelect = { trigger, menu, wrapper };
            // Commit the closed state first so the opening transition runs.
            void menu.offsetWidth;
            menu.classList.add("is-open");
            (menu.querySelector("[aria-selected=true]") || menu.firstElementChild)?.focus();
        };

        trigger.addEventListener("click", () => (menu.hidden ? open() : closeSelect()));
        trigger.addEventListener("keydown", (event) => {
            if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
                event.preventDefault();
                open();
            }
        });
        menu.addEventListener("click", (event) => {
            const item = event.target.closest("[role=option]");
            if (item) choose(item.dataset.value);
        });
        menu.addEventListener("keydown", (event) => {
            const items = [...menu.querySelectorAll("[role=option]")];
            const index = items.indexOf(document.activeElement);
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                items[(index + step + items.length) % items.length]?.focus();
            } else if (event.key === "Home" || event.key === "End") {
                event.preventDefault();
                items[event.key === "Home" ? 0 : items.length - 1]?.focus();
            } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (index >= 0) choose(items[index].dataset.value);
            } else if (event.key === "Escape") {
                // Close only the list, not the dialog around it.
                event.preventDefault();
                event.stopPropagation();
                closeSelect({ focusTrigger: true });
            } else if (event.key === "Tab") {
                closeSelect();
            }
        });

        sync();
        selectSyncs.push(sync);
    }

    for (const select of document.querySelectorAll(".settings-dialog select.settings-input")) {
        enhanceSelect(select);
    }

    document.addEventListener("click", (event) => {
        if (openSelect && !openSelect.wrapper.contains(event.target)) closeSelect();
    });
    // A fixed list would drift away from its field, so it closes instead of following.
    window.addEventListener("resize", () => closeSelect());
    document.addEventListener(
        "scroll",
        (event) => {
            if (openSelect && !openSelect.menu.contains(event.target)) closeSelect();
        },
        true,
    );

    const numberValue = (input) => (input.value.trim() === "" ? NaN : Number(input.value));

    function requireNumber(input, { min = 0, integer = false } = {}) {
        const value = numberValue(input);
        const valid =
            Number.isFinite(value) &&
            value >= min &&
            value <= Number(input.max) &&
            // Same two-decimal tolerance as the API, so 1.15 is not rejected for float noise.
            (integer
                ? Number.isInteger(value)
                : Math.abs(value * 100 - Math.round(value * 100)) < 1e-6);
        input.classList.toggle("is-invalid", !valid);
        return valid ? value : null;
    }

    async function submitWith(form, task) {
        const submit = form.querySelector("[type='submit']");
        submit.disabled = true;
        try {
            await task();
        } catch (error) {
            showFormError(form, error);
        } finally {
            submit.disabled = false;
        }
    }

    /* Work type */

    const workDialog = document.querySelector("#work-dialog");
    const workForm = document.querySelector("#work-form");
    let editingWork = null;

    root.addEventListener("click", (event) => {
        const button = event.target.closest("[data-edit-work]");
        if (!button) return;
        editingWork = types.get(button.dataset.editWork);
        if (!editingWork) return;
        resetForm(workForm);
        workForm.elements.name.value = editingWork.name;
        workForm.elements.defaultMultiplier.value = editingWork.defaultMultiplier;
        workDialog.showModal();
    });

    workForm?.addEventListener("submit", (event) => {
        event.preventDefault();
        if (!editingWork) return;
        resetForm(workForm);
        const nameInput = workForm.elements.name;
        const name = nameInput.value.trim();
        nameInput.classList.toggle("is-invalid", !name);
        const multiplier = requireNumber(workForm.elements.defaultMultiplier);
        if (!name || multiplier === null) {
            showFormError(workForm, new Error("Check the highlighted fields."));
            return;
        }

        const body = {};
        if (name !== editingWork.name) body.name = name;
        if (multiplier !== editingWork.defaultMultiplier) body.defaultMultiplier = multiplier;
        if (!Object.keys(body).length) {
            workDialog.close();
            return;
        }

        submitWith(workForm, async () => {
            const data = await request(`/api/time-types/${editingWork.id}`, body);
            workDialog.close();
            replaceType(data.timeType);
            showToast(`${data.timeType.name} saved`);
        });
    });

    /* Leave type */

    const leaveDialog = document.querySelector("#leave-dialog");
    const leaveForm = document.querySelector("#leave-form");
    let editingLeave = null;

    function syncLeaveForm() {
        const fields = leaveForm.elements;
        const hasBalance = fields.hasBalance.checked;
        const accrues = hasBalance && numberValue(fields.accrualAmount) > 0;
        const isPaid = fields.isPaid.checked;
        const states = { hasBalance, accrual: accrues, isPaid };
        for (const block of leaveForm.querySelectorAll("[data-depends]")) {
            const open = Boolean(states[block.dataset.depends]);
            block.classList.toggle("is-open", open);
            // Collapsed fields stay out of the tab order and the payload.
            block.inert = !open;
        }
    }

    root.addEventListener("click", (event) => {
        const button = event.target.closest("[data-edit-leave]");
        if (!button) return;
        editingLeave = types.get(button.dataset.editLeave);
        const policy = editingLeave?.leavePolicy;
        if (!policy) return;
        resetForm(leaveForm);
        const fields = leaveForm.elements;
        fields.name.value = editingLeave.name;
        fields.hasBalance.checked = policy.hasBalance;
        fields.initialGrant.value = policy.initialGrant;
        fields.accrualAmount.value = policy.accrualAmount;
        fields.accrualInterval.value = policy.accrualInterval ?? 1;
        fields.accrualUnit.value = policy.accrualUnit ?? "MONTH";
        fields.allowNegativeBalance.checked = policy.allowNegativeBalance;
        fields.isPaid.checked = policy.isPaid;
        fields.payMultiplier.value = policy.isPaid ? policy.payMultiplier : 1;
        for (const sync of selectSyncs) sync();
        syncLeaveForm();
        leaveDialog.showModal();
    });

    leaveForm?.addEventListener("input", syncLeaveForm);

    // Sends a complete, consistent policy: the server merges and checks the result as a whole.
    function readLeavePolicy() {
        const fields = leaveForm.elements;
        const policy = { hasBalance: fields.hasBalance.checked, isPaid: fields.isPaid.checked };
        let valid = true;
        const take = (input, options) => {
            const value = requireNumber(input, options);
            if (value === null) valid = false;
            return value;
        };

        if (policy.hasBalance) {
            policy.initialGrant = take(fields.initialGrant);
            policy.accrualAmount = take(fields.accrualAmount);
            policy.allowNegativeBalance = fields.allowNegativeBalance.checked;
            if (policy.accrualAmount > 0) {
                policy.accrualInterval = take(fields.accrualInterval, { min: 1, integer: true });
                policy.accrualUnit = fields.accrualUnit.value;
            } else {
                policy.accrualInterval = null;
                policy.accrualUnit = null;
            }
        }
        if (policy.isPaid) policy.payMultiplier = take(fields.payMultiplier, { min: 0.01 });

        return valid ? policy : null;
    }

    function changedPolicyFields(current, next) {
        const changes = {};
        for (const [key, value] of Object.entries(next)) {
            if (current[key] !== value) changes[key] = value;
        }
        return changes;
    }

    leaveForm?.addEventListener("submit", (event) => {
        event.preventDefault();
        if (!editingLeave) return;
        resetForm(leaveForm);
        const nameInput = leaveForm.elements.name;
        const name = nameInput.value.trim();
        nameInput.classList.toggle("is-invalid", !name);
        const policy = readLeavePolicy();
        if (!name || !policy) {
            showFormError(leaveForm, new Error("Check the highlighted fields."));
            return;
        }

        const type = editingLeave;
        const policyChanges = changedPolicyFields(type.leavePolicy, policy);
        const renamed = name !== type.name;
        if (!renamed && !Object.keys(policyChanges).length) {
            leaveDialog.close();
            return;
        }

        submitWith(leaveForm, async () => {
            let latest = type;
            if (renamed) {
                latest = (await request(`/api/time-types/${type.id}`, { name })).timeType;
                // Keep the rename even if the policy step below fails.
                replaceType(latest);
                editingLeave = latest;
            }
            if (Object.keys(policyChanges).length) {
                // hasBalance and isPaid go along so the server resets the dependent fields.
                const body = {
                    ...policyChanges,
                    hasBalance: policy.hasBalance,
                    isPaid: policy.isPaid,
                };
                latest = (await request(`/api/time-types/${type.id}/leave-policy`, body)).timeType;
                replaceType(latest);
            }
            leaveDialog.close();
            showToast(`${latest.name} saved`);
        });
    });
}
