(() => {
    const form = document.querySelector("#invoice");
    const message = document.querySelector("#invoice-message");
    const value = (name) => form.elements.namedItem(name).value;
    const fields = (element) =>
        Object.fromEntries(
            Array.from(element.querySelectorAll("input"), (input) => [input.name, input.value]),
        );
    const party = (name) => fields(form.querySelector('[data-party="' + name + '"]'));
    const rows = (selector) => Array.from(form.querySelectorAll(selector), fields);
    const pricing = () => ({
        items: rows("[data-item]"),
        discountPercent: value("discountPercent"),
    });
    async function send(path, method, body) {
        const response = await fetch("/api/invoices" + path, {
            method,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });
        const result = await response.json();
        // A conflict without details is the unique invoice number.
        if (response.status === 409 && !result.details?.length) {
            throw new Error("This invoice number is already in use. Choose another number.");
        }
        if (!response.ok)
            throw new Error(
                [
                    result.message,
                    ...(response.status === 409 ? [] : result.details || []).map(
                        (d) => d.field + " — " + d.message,
                    ),
                ].join(" "),
            );
        return result;
    }
    let revision = 0;
    let timer;
    function refresh() {
        const version = ++revision;
        window.clearTimeout(timer);
        const totals = document.querySelector("#totals");
        totals.textContent = "";
        form.querySelectorAll("[data-line]").forEach((cell) => (cell.textContent = ""));
        timer = window.setTimeout(async () => {
            const input = pricing();
            if (
                !input.items.length ||
                input.items.some((item) => Object.values(item).some((v) => !v))
            )
                return;
            try {
                const quote = await send("/quote", "POST", input);
                if (version !== revision) return;
                form.querySelectorAll("[data-line]").forEach(
                    (cell, i) => (cell.textContent = quote.items[i].lineTotal),
                );
                totals.textContent =
                    Object.entries(quote.totals)
                        .map(([k, v]) => k[0].toUpperCase() + k.slice(1) + " " + v)
                        .join(" · ") +
                    " " +
                    value("currency");
            } catch (error) {
                if (version === revision) totals.textContent = error.message;
            }
        }, 250);
    }
    // On a new invoice the due date follows the issue date until it is edited by hand.
    if (form.dataset.dueDays !== undefined) {
        const issue = form.elements.namedItem("issueDate");
        const due = form.elements.namedItem("dueDate");
        let edited = false;
        due.addEventListener("input", () => (edited = true));
        issue.addEventListener("input", () => {
            if (edited || !issue.value) return;
            const date = new Date(issue.value + "T00:00:00Z");
            date.setUTCDate(date.getUTCDate() + Number(form.dataset.dueDays));
            due.value = date.toISOString().slice(0, 10);
        });
    }
    form.addEventListener("input", refresh);
    form.addEventListener("click", (event) => {
        if (event.target.matches("[data-remove]"))
            event.target.closest("[data-item], [data-custom]").remove();
        else if (event.target.id === "add-item" || event.target.id === "add-custom") {
            const item = event.target.id === "add-item";
            document
                .querySelector(item ? "#items" : "#custom")
                .append(
                    document
                        .querySelector(item ? "#new-item" : "#new-custom")
                        .content.cloneNode(true),
                );
        } else return;
        refresh();
    });
    document.querySelector("#save-seller")?.addEventListener("click", async () => {
        try {
            message.textContent = (await send("/seller", "PUT", party("seller"))).message;
        } catch (error) {
            message.textContent = error.message;
        }
    });
    let unsaved = false;
    form.addEventListener("input", () => (unsaved = true));
    form.addEventListener("click", (event) => {
        if (event.target.matches("[data-remove], #add-item, #add-custom")) unsaved = true;
    });
    const dialog = document.querySelector("#action-dialog");
    if (dialog) {
        const title = dialog.querySelector("#action-title");
        const text = dialog.querySelector("#action-text");
        const error = dialog.querySelector("#action-error");
        const back = dialog.querySelector("#action-back");
        const confirm = dialog.querySelector("#action-confirm");
        let action;
        let busy = false;

        document.querySelectorAll("[data-action]").forEach((button) =>
            button.addEventListener("click", () => {
                action = button.dataset.action;
                title.textContent = button.textContent + "?";
                // A status change freezes the saved data, so edits must be saved first.
                text.textContent = unsaved
                    ? "Save your changes before changing the status."
                    : button.dataset.confirm;
                error.textContent = "";
                confirm.textContent = button.textContent;
                confirm.hidden = unsaved;
                confirm.classList.toggle("btn-destructive", action === "cancel");
                dialog.showModal();
                back.focus();
            }),
        );
        back.addEventListener("click", () => dialog.close());
        // A click outside the content lands on the dialog element itself.
        dialog.addEventListener("click", (event) => {
            if (event.target === dialog && !busy) dialog.close();
        });
        dialog.addEventListener("cancel", (event) => {
            if (busy) event.preventDefault();
        });
        confirm.addEventListener("click", async () => {
            busy = confirm.disabled = back.disabled = true;
            try {
                await send("/" + form.dataset.id + "/" + action, "PATCH");
                window.location.reload();
            } catch (failure) {
                error.textContent = failure.message;
                busy = confirm.disabled = back.disabled = false;
            }
        });
    }
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = form.querySelector("[type=submit]");
        if (button.disabled) return;
        button.disabled = true;
        try {
            const client = party("client");
            if (!client.taxId) delete client.taxId;
            const body = {
                ...pricing(),
                seller: party("seller"),
                client,
                customFields: rows("[data-custom]"),
                projectId: value("projectId") || null,
            };
            for (const name of ["issueDate", "dueDate", "currency", "paymentTerms", "notes"])
                body[name] = value(name);
            if (value("number").trim()) body.number = value("number");
            const id = form.dataset.id;
            const { invoice } = await send(id ? "/" + id : "", id ? "PUT" : "POST", body);
            window.location.assign("/invoices/" + invoice.id);
        } catch (error) {
            message.textContent = error.message;
            button.disabled = false;
        }
    });
    refresh();
})();
