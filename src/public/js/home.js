{
    const dashboard = document.querySelector(".dashboard");
    const rows = [...dashboard.querySelectorAll("[data-priority]")];
    const filters = dashboard.querySelectorAll("[data-filter]");
    const expand = dashboard.querySelector("[data-expand]");
    let selected = "All";
    let expanded = false;

    function renderDeadlines() {
        let count = 0;
        for (const row of rows) {
            const matches = selected === "All" || row.dataset.priority === selected;
            if (matches) count++;
            row.hidden = !matches || (!expanded && count > 4);
        }
        for (const filter of filters) {
            filter.setAttribute("aria-pressed", String(filter.dataset.filter === selected));
        }
        dashboard.querySelector("[data-empty]").hidden = count > 0;
        dashboard.querySelector("[data-total]").textContent =
            `Showing ${expanded ? count : Math.min(4, count)} of ${count} items`;
        expand.hidden = count <= 4;
        expand.textContent = expanded ? "Show less ↑" : "View all tasks →";
    }

    for (const filter of filters) {
        filter.addEventListener("click", () => {
            selected = filter.dataset.filter;
            expanded = false;
            renderDeadlines();
        });
    }
    expand?.addEventListener("click", () => {
        expanded = !expanded;
        renderDeadlines();
    });
    for (const button of dashboard.querySelectorAll("[data-inbox]")) {
        button.addEventListener("click", (event) => {
            event.stopPropagation();
            const inbox = document.querySelector("[data-notification-inbox]");
            inbox.open = true;
            inbox.querySelector("summary").focus();
        });
    }
    const dialog = dashboard.querySelector(".home-dialog");
    const details = dialog.querySelector("[data-details]");
    function showDetails(title, text) {
        dialog.querySelector("h2").textContent = title;
        details.textContent = text;
        dialog.showModal();
    }

    dashboard.querySelector("[data-hr-add]")?.addEventListener("click", () => {
        showDetails("Add employee", "Only owners and recruiters can create employee accounts.");
    });
    dashboard.querySelector("[data-log-hours]")?.addEventListener("click", () => {
        showDetails("Log hours", "Timesheet entry is not available yet.");
    });
    dashboard.querySelector("[data-candidate]")?.addEventListener("click", () => {
        showDetails("Add candidate", "Candidate registration is not available yet.");
    });
    dashboard.querySelector("[data-opening]")?.addEventListener("click", () => {
        showDetails("Create job opening", "Job posting is not available yet.");
    });
    dashboard.querySelector("[data-create-task]")?.addEventListener("click", () => {
        showDetails("Create task", "Task creation is not available yet.");
    });
    dashboard.querySelector("[data-document]")?.addEventListener("click", () => {
        showDetails("Add document", "Document uploads are not available yet.");
    });
    dashboard.querySelector("[data-print]")?.addEventListener("click", () => window.print());
    if (expand) renderDeadlines();

    // The leave card shows one type at a time; the choice is remembered in this browser.
    const leave = dashboard.querySelector("[data-leave-metric]");
    if (leave) {
        const select = leave.querySelector("select");
        const key = leave.dataset.storageKey;
        const show = () => {
            const { value, unit } = select.selectedOptions[0].dataset;
            leave.querySelector("[data-leave-value]").textContent = value;
            leave.querySelector("[data-leave-unit]").textContent = unit;
        };
        const saved = [...select.options].find(
            (option) => option.value === window.localStorage.getItem(key),
        );
        if (saved) {
            select.value = saved.value;
            show();
        }
        select.addEventListener("change", () => {
            window.localStorage.setItem(key, select.value);
            show();
        });
    }
}
