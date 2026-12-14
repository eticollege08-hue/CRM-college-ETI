// Applies the status filter as soon as it changes, replacing only the list.
(() => {
    const form = document.querySelector(".invoice-filters");
    let request;
    form.addEventListener("change", async () => {
        request?.abort();
        request = new window.AbortController();
        const { signal } = request;
        const status = form.elements.namedItem("status").value;
        const url = "/invoices" + (status ? "?status=" + encodeURIComponent(status) : "");
        const results = document.querySelector("#invoice-results");
        results.setAttribute("aria-busy", "true");
        try {
            const response = await fetch(url, { signal });
            const page = new window.DOMParser().parseFromString(await response.text(), "text/html");
            const next = page.querySelector("#invoice-results");
            if (!response.ok || !next) throw new Error("Invoice list is unavailable.");
            results.replaceWith(next);
            document.querySelector("#invoice-count").textContent =
                page.querySelector("#invoice-count").textContent;
            window.history.replaceState(null, "", url);
        } catch {
            // A full navigation shows the error page or the sign-in form.
            if (!signal.aborted) window.location.assign(url);
        }
    });
})();
