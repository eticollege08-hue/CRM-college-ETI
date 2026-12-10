(() => {
    const list = document.querySelector("[data-estimate-list]");
    const dialog = document.querySelector("[data-dialog]");
    const form = document.querySelector("[data-form]");
    const toasts = document.querySelector("[data-toasts]");
    const totalTime = document.querySelector("[data-total-time]");
    const totalPayment = document.querySelector("[data-total-payment]");
    const emptyState = document.querySelector("[data-empty-state]");
    const tableWrap = document.querySelector("[data-table-wrap]");
    if (
        !(list instanceof HTMLElement) ||
        !(dialog instanceof HTMLDialogElement) ||
        !(form instanceof HTMLFormElement)
    )
        return;
    const projectId = document.querySelector("[data-project-id]")?.getAttribute("data-project-id");
    if (!projectId) return;
    // Status and creation are per project; name, hours, cost and deletion are shared.
    const projectEstimatesUrl = "/api/projects/" + encodeURIComponent(projectId) + "/estimates";
    let editingId = "";
    const field = (name) => form.elements.namedItem(name);
    // Total time a toast stays on screen, including its exit animation.
    const TOAST_LIFETIME_MS = 4850;
    // Must match the exit animation duration in estimate-forms.css.
    const TOAST_LEAVE_MS = 220;
    const dismissToast = (item) => {
        if (!(toasts instanceof HTMLElement) || item.classList.contains("is-leaving")) return;
        const remaining = toasts.querySelectorAll(".estimate-toast:not(.is-leaving)").length;
        item.classList.add("is-leaving");
        if (remaining <= 1) toasts.classList.add("is-closing");
        window.setTimeout(() => {
            item.remove();
            if (!toasts.querySelector(".estimate-toast")) toasts.classList.remove("is-closing");
        }, TOAST_LEAVE_MS);
    };
    const toast = (message, kind = "success") => {
        if (!(toasts instanceof HTMLElement)) return;
        toasts.classList.remove("is-closing");
        const item = document.createElement("div");
        item.className = "estimate-toast";
        item.dataset.kind = kind;
        const label = document.createElement("span");
        label.textContent = (kind === "success" ? "✓ " : "! ") + message;
        const close = document.createElement("button");
        close.type = "button";
        close.setAttribute("aria-label", "Dismiss notification");
        close.textContent = "×";
        close.onclick = () => dismissToast(item);
        item.append(label, close);
        toasts.append(item);
        window.setTimeout(() => dismissToast(item), TOAST_LIFETIME_MS - TOAST_LEAVE_MS);
    };
    const updateTotals = () => {
        const allRows = [...list.querySelectorAll("[data-estimate-row]")];
        const rows = allRows.filter((row) => row.dataset.active !== "false");
        const timeMin = rows.reduce((sum, row) => sum + Number(row.dataset.timeMin || 0), 0);
        const timeMax = rows.reduce(
            (sum, row) => sum + Number(row.dataset.timeMax || row.dataset.timeMin || 0),
            0,
        );
        const totalsByCurrency = rows.reduce((totals, row) => {
            const currency = row.dataset.currency || "USD";
            const bucket = totals[currency] || { min: 0, max: 0 };
            bucket.min += Number(row.dataset.paymentMin || 0);
            bucket.max += Number(row.dataset.paymentMax || row.dataset.paymentMin || 0);
            totals[currency] = bucket;
            return totals;
        }, {});
        if (totalTime) totalTime.textContent = timeMin + "–" + timeMax + "h";
        if (totalPayment) {
            const currencies = Object.entries(totalsByCurrency).map(
                ([currency, amount]) =>
                    currency +
                    " " +
                    amount.min.toLocaleString() +
                    "–" +
                    amount.max.toLocaleString(),
            );
            totalPayment.textContent = currencies.join(" · ") || "USD 0";
        }
        if (emptyState instanceof HTMLElement) emptyState.hidden = allRows.length > 0;
        if (tableWrap instanceof HTMLElement) tableWrap.hidden = allRows.length === 0;
    };
    const callApi = async (url, options = {}) => {
        const response = await fetch(url, {
            ...options,
            credentials: "include",
            cache: "no-store",
            headers: {
                Accept: "application/json",
                ...(options.body ? { "Content-Type": "application/json" } : {}),
            },
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.message || "Unable to save feature.");
        return payload;
    };
    const clearErrors = () => {
        form.querySelectorAll("[data-error]").forEach((item) => {
            item.textContent = "";
        });
        form.querySelectorAll("[aria-invalid=true]").forEach((item) =>
            item.removeAttribute("aria-invalid"),
        );
    };
    const setValue = (name, value) => {
        const control = field(name);
        if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement)
            control.value = value;
    };
    const openCreate = () => {
        editingId = "";
        form.reset();
        clearErrors();
        dialog.querySelector("[data-dialog-title]").textContent = "Create feature";
        form.querySelector("[data-submit]").textContent = "Create feature";
        dialog.showModal();
    };
    document
        .querySelectorAll("[data-add-feature]")
        .forEach((button) => button.addEventListener("click", openCreate));
    document
        .querySelectorAll("[data-close]")
        .forEach((button) => button.addEventListener("click", () => dialog.close()));
    list.addEventListener("click", async (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const button = target.closest("button");
        const row = button && button.closest("[data-estimate-row]");
        if (!button || !row) return;
        if (button.hasAttribute("data-status-toggle")) {
            const nextActive = row.dataset.active !== "true";
            button.disabled = true;
            try {
                await callApi(projectEstimatesUrl + "/" + encodeURIComponent(row.dataset.id), {
                    method: "PATCH",
                    body: JSON.stringify({ isActive: nextActive }),
                });
                row.dataset.active = String(nextActive);
                button.setAttribute("aria-checked", String(nextActive));
                button.setAttribute(
                    "aria-label",
                    "Feature status: " + (nextActive ? "active" : "inactive"),
                );
                updateTotals();
                toast("Feature " + (nextActive ? "activated." : "deactivated."));
            } catch (error) {
                toast(
                    error instanceof Error ? error.message : "Unable to update feature status.",
                    "error",
                );
            } finally {
                button.disabled = false;
            }
            return;
        }
        if (button.hasAttribute("data-edit")) {
            editingId = row.dataset.id || "";
            setValue("name", row.querySelector("td strong").textContent || "");
            setValue("timeMin", row.dataset.timeMin || "");
            setValue("timeMax", row.dataset.timeMax || row.dataset.timeMin || "");
            setValue("paymentMin", row.dataset.paymentMin || "");
            setValue("paymentMax", row.dataset.paymentMax || row.dataset.paymentMin || "");
            setValue("currency", row.dataset.currency || "USD");
            clearErrors();
            dialog.querySelector("[data-dialog-title]").textContent = "Edit feature";
            form.querySelector("[data-submit]").textContent = "Save changes";
            dialog.showModal();
            return;
        }
        if (
            !button.hasAttribute("data-delete") ||
            !window.confirm("Delete this feature? It will be removed from all projects.")
        )
            return;
        try {
            await callApi("/api/estimates/" + encodeURIComponent(row.dataset.id), {
                method: "DELETE",
            });
            row.remove();
            updateTotals();
            toast("Feature deleted successfully.");
        } catch (error) {
            toast(error instanceof Error ? error.message : "Failed to delete feature.", "error");
        }
    });
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        clearErrors();
        const name = field("name");
        const tMin = field("timeMin");
        const tMax = field("timeMax");
        const pMin = field("paymentMin");
        const pMax = field("paymentMax");
        const currency = field("currency");
        if (
            !(name instanceof HTMLInputElement) ||
            !(tMin instanceof HTMLInputElement) ||
            !(tMax instanceof HTMLInputElement) ||
            !(pMin instanceof HTMLInputElement) ||
            !(pMax instanceof HTMLInputElement) ||
            !(currency instanceof HTMLSelectElement)
        )
            return;
        let valid = true;
        const error = (key, message, controls) => {
            const node = form.querySelector("[data-error=" + key + "]");
            if (node) node.textContent = message;
            controls.forEach((control) => control.setAttribute("aria-invalid", "true"));
            valid = false;
        };
        if (!name.value.trim()) error("name", "This field is required.", [name]);
        if (
            !tMin.value ||
            !tMax.value ||
            Number(tMin.value) <= 0 ||
            Number(tMax.value) < Number(tMin.value)
        )
            error("time", "Enter a valid hour range.", [tMin, tMax]);
        if (
            !pMin.value ||
            !pMax.value ||
            Number(pMin.value) <= 0 ||
            Number(pMax.value) < Number(pMin.value)
        )
            error("payment", "Enter a valid cost range.", [pMin, pMax]);
        if (!valid) return;
        const submit = form.querySelector("[data-submit]");
        if (submit instanceof HTMLButtonElement) {
            submit.disabled = true;
            submit.textContent = "Saving…";
        }
        try {
            const lowTime = Number(tMin.value);
            const highTime = Number(tMax.value);
            const lowCost = Number(pMin.value);
            const highCost = Number(pMax.value);
            const data = {
                name: name.value.trim(),
                description: name.value.trim(),
                timeMin: lowTime,
                timeMax: highTime,
                paymentMin: lowCost,
                paymentMax: highCost,
                time: (lowTime + highTime) / 2,
                payment: (lowCost + highCost) / 2,
                currency: currency.value,
            };
            const result = editingId
                ? await callApi("/api/estimates/" + encodeURIComponent(editingId), {
                      method: "PATCH",
                      body: JSON.stringify(data),
                  })
                : await callApi(projectEstimatesUrl, {
                      method: "POST",
                      body: JSON.stringify(data),
                  });
            const saved = result.estimate;
            let row = editingId
                ? list.querySelector("[data-id=" + CSS.escape(editingId) + "]")
                : null;
            if (!row) {
                row = document.createElement("tr");
                row.dataset.estimateRow = "";
                row.innerHTML =
                    '<td><strong></strong><small></small></td><td></td><td></td><td><button type="button" class="estimate-status-toggle" data-status-toggle role="switch" aria-checked="true" aria-label="Feature status: active"></button></td><td class="estimate-row-actions"><button type="button" data-edit>✎</button><button type="button" data-delete>♧</button></td>';
                list.prepend(row);
            }
            if (emptyState instanceof HTMLElement) emptyState.hidden = true;
            if (tableWrap instanceof HTMLElement) tableWrap.hidden = false;
            row.dataset.id = saved.id;
            // An edit answers with the shared estimate, whose isActive is not this project's status.
            if (!editingId) {
                const active = String(saved.isActive !== false);
                row.dataset.active = active;
                const toggle = row.querySelector("[data-status-toggle]");
                toggle?.setAttribute("aria-checked", active);
                toggle?.setAttribute(
                    "aria-label",
                    "Feature status: " + (active === "true" ? "active" : "inactive"),
                );
            }
            row.dataset.timeMin = String(saved.timeMin ?? lowTime);
            row.dataset.timeMax = String(saved.timeMax ?? highTime);
            row.dataset.paymentMin = String(saved.paymentMin ?? lowCost);
            row.dataset.paymentMax = String(saved.paymentMax ?? highCost);
            row.dataset.currency = saved.currency || currency.value;
            row.querySelector("strong").textContent = saved.name;
            row.querySelector("small").textContent = saved.description || saved.name;
            row.querySelectorAll("td")[1].textContent =
                row.dataset.timeMin + "–" + row.dataset.timeMax + "h";
            row.querySelectorAll("td")[2].textContent =
                row.dataset.currency + " " + row.dataset.paymentMin + "–" + row.dataset.paymentMax;
            row.querySelector("[data-edit]").setAttribute("aria-label", "Edit " + saved.name);
            row.querySelector("[data-delete]").setAttribute("aria-label", "Delete " + saved.name);
            dialog.close();
            updateTotals();
            toast(editingId ? "Feature updated successfully." : "Feature created successfully.");
            editingId = "";
        } catch (error) {
            toast(
                error instanceof Error
                    ? error.message
                    : "Failed to save feature. Please try again.",
                "error",
            );
        } finally {
            if (submit instanceof HTMLButtonElement) {
                submit.disabled = false;
                submit.textContent = editingId ? "Save changes" : "Create feature";
            }
        }
    });
    document
        .querySelector("[data-save-estimate]")
        ?.addEventListener("click", () =>
            toast("Features are saved automatically as you add them."),
        );
    updateTotals();
})();
