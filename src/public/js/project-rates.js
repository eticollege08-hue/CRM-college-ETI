// Hour rates of one project: its own copies of the company work types.
document.addEventListener("DOMContentLoaded", () => {
    const section = document.querySelector("[data-project-rates]");
    const page = document.querySelector("[data-project-id]");
    const bootstrapEl = document.querySelector("#project-rates-bootstrap");
    if (!section || !page || !bootstrapEl) return;

    const projectId = page.dataset.projectId;
    const canManage = section.dataset.canManage === "true";
    const initial = JSON.parse(bootstrapEl.textContent || "{}");
    let rates = Array.isArray(initial.rates) ? initial.rates : [];
    const companyTypes = Array.isArray(initial.companyWorkTypes) ? initial.companyWorkTypes : [];

    const list = section.querySelector("[data-rates-list]");
    const addForm = section.querySelector("[data-rate-add-form]");
    const addType = section.querySelector("[data-rate-add-type]");
    const addMultiplier = section.querySelector("[data-rate-add-multiplier]");
    const notifications = document.querySelector("[data-notifications]");
    const baseUrl = `/api/projects/${encodeURIComponent(projectId)}/time-types`;

    let editingId = null;
    let confirmingId = null;

    /* ---------- helpers ---------- */

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function button(text, className, data) {
        const node = el("button", className, text);
        node.type = "button";
        Object.assign(node.dataset, data);
        return node;
    }

    // Same look as the page's own notifications.
    function notify(kind, title, message) {
        if (!notifications) return;
        const item = el("div", "project-notification");
        item.dataset.kind = kind;
        item.append(el("span", "project-notification-icon", kind === "success" ? "✓" : "!"));
        const copy = el("span", "project-notification-copy");
        copy.append(el("strong", "", title), el("span", "", message));
        item.append(copy);
        notifications.hidden = false;
        notifications.append(item);
        window.setTimeout(() => {
            item.remove();
            // The panel keeps its heading, so count notifications, not children.
            if (!notifications.querySelector(".project-notification")) notifications.hidden = true;
        }, 5000);
    }

    async function request(url, method, body) {
        const response = await fetch(url, {
            method,
            credentials: "same-origin",
            headers: {
                Accept: "application/json",
                ...(body ? { "Content-Type": "application/json" } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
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
        if (!response.ok) throw new Error(data.message || "Request failed.");
        return data;
    }

    // Two decimals, the same tolerance as the API.
    function parseMultiplier(value) {
        if (String(value).trim() === "") return null;
        const number = Number(value);
        const valid =
            Number.isFinite(number) &&
            number >= 0 &&
            number <= 999.99 &&
            Math.abs(number * 100 - Math.round(number * 100)) < 1e-6;
        return valid ? number : null;
    }

    const companyType = (timeTypeId) => companyTypes.find((type) => type.id === timeTypeId);

    function flash(node) {
        node.classList.remove("is-flash");
        void node.offsetWidth;
        node.classList.add("is-flash");
        node.addEventListener("animationend", () => node.classList.remove("is-flash"), {
            once: true,
        });
    }

    /* ---------- rendering ---------- */

    function buildRow(rate, index) {
        const company = companyType(rate.timeTypeId);
        const row = el("div", "project-rate-row");
        row.dataset.rateId = rate.id;
        row.style.setProperty("--i", String(index));
        if (!rate.timeTypeIsActive) row.classList.add("is-disabled");

        const name = el("span", "project-rate-name");
        name.append(el("strong", "", rate.name), el("code", "", rate.codeName));
        const badges = el("span", "project-rate-badges");
        if (company && company.defaultMultiplier !== rate.multiplier) {
            badges.append(el("span", "project-rate-badge is-custom", "Custom"));
        }
        if (!rate.timeTypeIsActive) {
            badges.append(el("span", "project-rate-badge is-off", "Disabled in company"));
        }
        name.append(badges);
        row.append(name);

        if (editingId === rate.id) {
            const form = el("form", "project-rate-edit");
            form.dataset.rateEditForm = rate.id;
            const input = el("input", "project-rate-input");
            input.type = "number";
            input.min = "0";
            input.max = "999.99";
            input.step = "0.01";
            input.value = String(rate.multiplier);
            input.setAttribute("aria-label", `Multiplier for ${rate.name}`);
            const save = el("button", "project-rate-primary project-rate-small", "Save");
            save.type = "submit";
            form.append(
                input,
                save,
                button("Cancel", "project-rate-secondary project-rate-small", { rateCancel: "" }),
                el(
                    "span",
                    "project-rate-default",
                    company ? `Company ×${company.defaultMultiplier}` : "",
                ),
            );
            row.append(form);
            window.setTimeout(() => input.select(), 0);
        } else {
            row.append(
                el("span", "project-rate-value", `×${rate.multiplier}`),
                el(
                    "span",
                    "project-rate-default",
                    company ? `Company ×${company.defaultMultiplier}` : "",
                ),
            );
        }

        if (canManage && editingId !== rate.id) {
            const actions = el("span", "project-rate-actions");
            if (confirmingId === rate.id) {
                actions.classList.add("is-confirm");
                actions.append(
                    el("span", "project-rate-confirm-text", "Remove from project?"),
                    button("Remove", "project-rate-link is-danger", { rateRemoveConfirm: rate.id }),
                    button("Keep", "project-rate-link", { rateRemoveCancel: "" }),
                );
            } else {
                actions.append(button("Edit", "project-rate-link", { rateEdit: rate.id }));
                if (company && company.defaultMultiplier !== rate.multiplier) {
                    actions.append(
                        Object.assign(
                            button("Reset", "project-rate-link", { rateReset: rate.id }),
                            {
                                title: `Use the company rate ×${company.defaultMultiplier}`,
                            },
                        ),
                    );
                }
                actions.append(
                    button("Remove", "project-rate-link is-danger", { rateRemove: rate.id }),
                );
            }
            row.append(actions);
        }
        return row;
    }

    function missingTypes() {
        const present = new Set(rates.map((rate) => rate.timeTypeId));
        return companyTypes.filter((type) => type.isActive && !present.has(type.id));
    }

    function renderAddForm() {
        if (!addForm || !addType || !addMultiplier) return;
        const missing = missingTypes();
        addForm.hidden = missing.length === 0;
        const previous = addType.value;
        addType.replaceChildren(
            ...missing.map((type) => {
                const option = el("option", "", type.name);
                option.value = type.id;
                return option;
            }),
        );
        if (missing.some((type) => type.id === previous)) addType.value = previous;
        syncAddMultiplier();
    }

    // The company default is only a starting value; it can be changed before adding.
    function syncAddMultiplier() {
        const type = companyType(addType?.value);
        if (type && addMultiplier) addMultiplier.value = String(type.defaultMultiplier);
    }

    function render({ animate = false, flashId = null } = {}) {
        list.replaceChildren();
        list.classList.toggle("is-static", !animate);
        if (!rates.length) {
            list.append(el("p", "project-panel-empty", "No hour types in this project yet."));
        }
        rates.forEach((rate, index) => list.append(buildRow(rate, index)));
        if (flashId) {
            const row = list.querySelector(`[data-rate-id="${flashId}"]`);
            if (row) flash(row);
        }
        renderAddForm();
    }

    function upsert(previousId, rate) {
        const index = rates.findIndex((item) => item.id === previousId);
        if (index >= 0) rates[index] = rate;
        else rates.push(rate);
        rates.sort((a, b) => a.name.localeCompare(b.name));
    }

    /* ---------- actions ---------- */

    async function saveMultiplier(rate, multiplier, successText) {
        try {
            // The API keeps the old row for logged hours and returns a new one with a new id.
            const data = await request(`${baseUrl}/${rate.id}/multiplier`, "PATCH", {
                multiplier,
            });
            editingId = null;
            upsert(rate.id, data.timeType);
            render({ flashId: data.timeType.id });
            notify("success", "Rate updated", successText(data.timeType));
        } catch (error) {
            notify("error", "Could not update rate", error.message);
        }
    }

    section.addEventListener("click", async (event) => {
        const target = event.target.closest("button");
        if (!target || !canManage) return;
        const { dataset } = target;

        if (dataset.rateEdit) {
            editingId = dataset.rateEdit;
            confirmingId = null;
            render();
        } else if (dataset.rateCancel !== undefined) {
            editingId = null;
            render();
        } else if (dataset.rateReset) {
            const rate = rates.find((item) => item.id === dataset.rateReset);
            const company = rate && companyType(rate.timeTypeId);
            if (!rate || !company) return;
            target.disabled = true;
            await saveMultiplier(
                rate,
                company.defaultMultiplier,
                (saved) => `${saved.name} uses the company rate ×${saved.multiplier} again.`,
            );
        } else if (dataset.rateRemove) {
            confirmingId = dataset.rateRemove;
            editingId = null;
            render();
        } else if (dataset.rateRemoveCancel !== undefined) {
            confirmingId = null;
            render();
        } else if (dataset.rateRemoveConfirm) {
            const rate = rates.find((item) => item.id === dataset.rateRemoveConfirm);
            if (!rate) return;
            target.disabled = true;
            try {
                await request(`${baseUrl}/${rate.id}`, "DELETE");
                confirmingId = null;
                const row = list.querySelector(`[data-rate-id="${rate.id}"]`);
                const finish = () => {
                    rates = rates.filter((item) => item.id !== rate.id);
                    render();
                };
                if (row) {
                    row.classList.add("is-leaving");
                    row.addEventListener("animationend", finish, { once: true });
                    // Fallback when animations are off.
                    window.setTimeout(
                        () => rates.some((item) => item.id === rate.id) && finish(),
                        400,
                    );
                } else finish();
                notify(
                    "success",
                    "Type removed",
                    `${rate.name} can no longer be logged on this project.`,
                );
            } catch (error) {
                target.disabled = false;
                notify("error", "Could not remove type", error.message);
            }
        }
    });

    section.addEventListener("submit", async (event) => {
        const form = event.target;
        if (form.matches("[data-rate-edit-form]")) {
            event.preventDefault();
            const rate = rates.find((item) => item.id === form.dataset.rateEditForm);
            const input = form.querySelector("input");
            const multiplier = parseMultiplier(input.value);
            if (!rate) return;
            if (multiplier === null) {
                input.classList.add("is-invalid");
                input.focus();
                return;
            }
            if (multiplier === rate.multiplier) {
                editingId = null;
                render();
                return;
            }
            form.querySelector("[type='submit']").disabled = true;
            await saveMultiplier(
                rate,
                multiplier,
                (saved) => `${saved.name} is now ×${saved.multiplier} in this project.`,
            );
            return;
        }

        if (form === addForm) {
            event.preventDefault();
            const multiplier = parseMultiplier(addMultiplier.value);
            if (!addType.value) return;
            if (multiplier === null) {
                addMultiplier.classList.add("is-invalid");
                addMultiplier.focus();
                return;
            }
            const submit = addForm.querySelector("[type='submit']");
            submit.disabled = true;
            try {
                const data = await request(baseUrl, "POST", {
                    timeTypeId: addType.value,
                    multiplier,
                });
                upsert(null, data.timeType);
                render({ flashId: data.timeType.id });
                notify("success", "Type added", `${data.timeType.name} ×${multiplier} added.`);
            } catch (error) {
                notify("error", "Could not add type", error.message);
            } finally {
                submit.disabled = false;
            }
        }
    });

    section.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && editingId) {
            editingId = null;
            render();
        }
    });
    section.addEventListener("input", (event) => {
        event.target.classList?.remove("is-invalid");
    });
    addType?.addEventListener("change", syncAddMultiplier);

    render({ animate: true });
});
