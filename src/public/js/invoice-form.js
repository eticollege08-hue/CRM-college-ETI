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
        if (response.status === 409) {
            throw new Error("This invoice number is already in use. Choose another number.");
        }
        if (!response.ok)
            throw new Error(
                [
                    result.message,
                    ...(result.details || []).map((d) => d.field + " — " + d.message),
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
            for (const name of [
                "issueDate",
                "dueDate",
                "currency",
                "status",
                "paymentTerms",
                "notes",
            ])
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
