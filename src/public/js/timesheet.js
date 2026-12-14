const root = document.querySelector("[data-timesheet]");
if (root) {
    const LOCALE = "en-GB";
    const MAX_MINUTES = 24 * 60;
    const DEFAULT_GROUPING = ["Employee", "Project"];
    const CATEGORIES = ["Employee", "Client", "Project", "Ticket"];

    const table = document.querySelector("#timesheet-table");
    const bootstrap = JSON.parse(document.querySelector("#timesheet-bootstrap").textContent);
    const periodInput = document.querySelector("#period-input");
    const filtersDialog = document.querySelector("#filters-dialog");
    const hoursDialog = document.querySelector("#hours-dialog");
    const logDialog = document.querySelector("#log-dialog");
    const logForm = document.querySelector("#log-form");
    const logMessage = document.querySelector("#log-form-message");
    const logDateText = document.querySelector("#log-date-text");
    const chainList = document.querySelector("#filters-chain");
    const optionsList = document.querySelector("#filters-options");

    const pad = (value) => String(value).padStart(2, "0");
    const fromKey = (key) => new Date(`${key}T12:00:00`);
    const formatDate = (date) =>
        new Intl.DateTimeFormat(LOCALE, { day: "2-digit", month: "short", year: "numeric" }).format(
            date,
        );
    const add = (parent, tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        parent.append(node);
        return node;
    };
    const closeOnBackdrop = (dialog) =>
        dialog.addEventListener("click", (event) => {
            if (event.target === dialog) dialog.close();
        });
    const openPicker = (input) => {
        // showPicker is missing in older browsers; focusing still lets the user type a value.
        if (typeof input.showPicker === "function") {
            try {
                input.showPicker();
                return;
            } catch {
                /* Falls back to focus below. */
            }
        }
        input.focus();
    };

    const { month, defaultDate } = root.dataset;

    const selectDay = (key) => {
        table
            .querySelectorAll("[data-select-day]")
            .forEach((button) =>
                button.setAttribute("aria-pressed", String(button.dataset.selectDay === key)),
            );
    };

    // The server renders the grid, so a new period or filter is a new page.
    const reload = (changes) => {
        const params = new URLSearchParams(window.location.search);
        Object.entries({ month, ...changes }).forEach(([name, value]) =>
            value ? params.set(name, value) : params.delete(name),
        );
        window.location.assign(`/timesheet?${params}`);
    };

    periodInput.addEventListener("click", (event) => event.stopPropagation());
    periodInput.parentElement.addEventListener("click", (event) => {
        event.preventDefault();
        openPicker(periodInput);
    });
    periodInput.addEventListener("change", () => {
        if (periodInput.value) reload({ month: periodInput.value });
    });

    // Status chips: a switched off status is left out of the grid and its totals.
    const statusChips = [...root.querySelectorAll(".ts-status-chip")];
    statusChips.forEach((chip) =>
        chip.addEventListener("click", () => {
            chip.setAttribute("aria-pressed", String(chip.getAttribute("aria-pressed") !== "true"));
            const hide = statusChips
                .filter((item) => item.getAttribute("aria-pressed") !== "true")
                .map((item) => item.dataset.status);
            reload({ hide: hide.join(",") });
        }),
    );

    // Filters dialog: the right pane builds the grouping chain (Employee → Project → …).
    let appliedGrouping = [...DEFAULT_GROUPING];
    let draftGrouping = [...appliedGrouping];

    const renderFilters = () => {
        chainList.replaceChildren();
        chainList.hidden = draftGrouping.length === 0;
        draftGrouping.forEach((category, index) => {
            const item = add(chainList, "li", "filters-chain-item");
            item.style.setProperty("--depth", String(index));
            add(item, "span", "filters-chain-arrow", "↳").setAttribute("aria-hidden", "true");
            add(item, "span", "filters-chain-name", category);
            const remove = add(item, "button", "ts-icon-button");
            remove.type = "button";
            remove.setAttribute("aria-label", `Remove ${category}`);
            add(remove, "span", "ts-icon ts-icon-close").setAttribute("aria-hidden", "true");
            remove.addEventListener("click", () => {
                draftGrouping = draftGrouping.filter((name) => name !== category);
                renderFilters();
            });
        });

        optionsList.replaceChildren();
        const available = CATEGORIES.filter((category) => !draftGrouping.includes(category));
        if (!available.length)
            add(optionsList, "li", "filters-options-empty", "All categories added");
        available.forEach((category) => {
            const item = add(optionsList, "li", "filters-option");
            add(item, "span", "", category);
            const addButton = add(item, "button", "ts-icon-button ts-icon-button-add");
            addButton.type = "button";
            addButton.setAttribute("aria-label", `Add ${category}`);
            add(addButton, "span", "ts-icon ts-icon-plus").setAttribute("aria-hidden", "true");
            addButton.addEventListener("click", () => {
                draftGrouping = [...draftGrouping, category];
                renderFilters();
            });
        });
    };

    // People and project filters: a list with nothing ticked means all of them.
    const createPicker = (category, param) => {
        const panel = filtersDialog.querySelector(`[data-picker="${category}"]`);
        const boxes = [...panel.querySelectorAll(".filters-values input")];
        const search = panel.querySelector(".filters-search");
        const count = filtersDialog.querySelector(`[data-filter="${category}"] .filters-count`);
        const clear = filtersDialog.querySelector(`[data-clear-filter="${category}"]`);
        const chosen = () => boxes.filter((box) => box.checked).map((box) => box.value);
        const sync = () => {
            const total = chosen().length;
            count.textContent = String(total);
            count.hidden = total === 0;
            clear.hidden = total === 0;
        };
        const filter = () => {
            let visible = 0;
            panel.querySelectorAll(".filters-values li").forEach((item) => {
                item.hidden = matchScore(search.value, wordsOf(item.dataset.search)) === null;
                if (!item.hidden) visible += 1;
            });
            panel.querySelector("[data-pick-empty]").hidden = visible > 0;
        };
        const choose = (ids) => {
            boxes.forEach((box) => (box.checked = ids.includes(box.value)));
            sync();
        };
        search.addEventListener("input", filter);
        boxes.forEach((box) => box.addEventListener("change", sync));
        clear.addEventListener("click", () => choose([]));
        panel.querySelector("[data-pick-none]").addEventListener("click", () => choose([]));
        return {
            category,
            panel,
            param,
            choose,
            value: () => chosen().join(","),
            changed: () => boxes.some((box) => box.checked !== box.defaultChecked),
            // Choices that were not applied are forgotten.
            reset: () => {
                boxes.forEach((box) => (box.checked = box.defaultChecked));
                sync();
                search.value = "";
                filter();
            },
        };
    };
    const pickers = [createPicker("Employee", "people"), createPicker("Project", "projects")];
    const onlyMe = filtersDialog.querySelector("#filters-only-me");
    onlyMe?.addEventListener("click", () => pickers[0].choose([onlyMe.dataset.person]));

    document.querySelector("#open-filters").addEventListener("click", () => {
        pickers.forEach((picker) => picker.reset());
        draftGrouping = [...appliedGrouping];
        renderFilters();
        filtersDialog.showModal();
    });
    document.querySelectorAll("[data-filter]").forEach((button, _index, all) =>
        button.addEventListener("click", () => {
            all.forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
            const { filter } = button.dataset;
            pickers.forEach(({ category, panel }) => (panel.hidden = category !== filter));
            filtersDialog.querySelector("#filters-grouping").hidden = pickers.some(
                ({ category }) => category === filter,
            );
        }),
    );
    document.querySelector("#filters-default").addEventListener("click", () => {
        draftGrouping = [...DEFAULT_GROUPING];
        pickers.forEach((picker) => picker.choose([]));
        renderFilters();
    });
    document.querySelector("#filters-apply").addEventListener("click", () => {
        appliedGrouping = [...draftGrouping];
        filtersDialog.close();
        if (pickers.some((picker) => picker.changed())) {
            reload(Object.fromEntries(pickers.map(({ param, value }) => [param, value()])));
        }
    });
    closeOnBackdrop(filtersDialog);

    document
        .querySelector("#clear-filters")
        .addEventListener("click", () => reload({ hide: "", people: "", projects: "" }));

    // Logged hours dialog opens from a day cell with hours.
    let hoursDate = defaultDate;
    const hoursRows = document.querySelector("#hours-rows");
    const openHours = ({ employeeId, employeeName, date }) => {
        hoursDate = date;
        const entries = bootstrap.details[`${employeeId}|${date}`] || [];
        document.querySelector("#hours-title").textContent =
            `${employeeName} · ${formatDate(fromKey(date))} — Logged Hours`;
        const cell = table.querySelector(
            `[data-entry-cell][data-employee-id="${employeeId}"][data-date="${date}"]`,
        );
        document.querySelector("#hours-total").textContent = `${cell.dataset.text} total`;
        hoursRows.replaceChildren();
        entries.forEach((entry) => {
            const row = add(hoursRows, "tr");
            [
                entry.project,
                entry.comment || "—",
                "—",
                entry.time,
                entry.type,
                entry.reviewedBy || "—",
                entry.reviewedAt ? formatDate(new Date(entry.reviewedAt)) : "—",
                "",
            ].forEach((value) => add(row, "td", "", value));
        });
        hoursDialog.showModal();
    };
    table.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        const cell = event.target.closest("[data-entry-cell]");
        if (cell) openHours(cell.dataset);
        const day = event.target.closest("[data-select-day]");
        if (day) selectDay(day.dataset.selectDay);
    });
    document.querySelector("#hours-log-time").addEventListener("click", () => {
        hoursDialog.close();
        openLog(hoursDate);
    });
    closeOnBackdrop(hoursDialog);

    // Typo-tolerant search: every query word must match a word of the option (name or position).
    const normalize = (text) =>
        text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase().replace(/[’'`]/g, "");
    const wordsOf = (text) =>
        normalize(text)
            .split(/[^\p{L}\p{N}]+/u)
            .filter(Boolean);
    // Optimal string alignment distance, so a swapped pair of letters counts as one typo.
    const editDistance = (a, b) => {
        const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
        for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
        for (let i = 1; i <= a.length; i += 1) {
            for (let j = 1; j <= b.length; j += 1) {
                const cost = a[i - 1] === b[j - 1] ? 0 : 1;
                rows[i][j] = Math.min(
                    rows[i - 1][j] + 1,
                    rows[i][j - 1] + 1,
                    rows[i - 1][j - 1] + cost,
                );
                if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                    rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
                }
            }
        }
        return rows[a.length][b.length];
    };
    const tokenScore = (token, word) => {
        if (word.startsWith(token)) return 0;
        if (word.includes(token)) return 1;
        const allowed = token.length >= 7 ? 2 : token.length >= 4 ? 1 : 0;
        if (!allowed) return null;
        // Compare with the whole word and with its beginning, so a half-typed word still matches.
        const distance = Math.min(
            editDistance(token, word),
            ...[-1, 0, 1].map((delta) => editDistance(token, word.slice(0, token.length + delta))),
        );
        return distance <= allowed ? 2 + distance : null;
    };
    const matchScore = (query, words) => {
        let total = 0;
        for (const token of wordsOf(query)) {
            const scores = words.map((word) => tokenScore(token, word)).filter((s) => s !== null);
            if (!scores.length) return null;
            total += Math.min(...scores);
        }
        return total;
    };

    const createCombo = (select) => {
        const wrap = select.parentElement;
        select.hidden = true;
        select.tabIndex = -1;
        const labelId = select.getAttribute("aria-labelledby");
        const listId = `${select.name}-options`;

        const button = add(wrap, "button", "ts-input ts-combo-button");
        button.type = "button";
        button.setAttribute("aria-haspopup", "listbox");
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-labelledby", `${labelId} ${select.name}-combo-value`);
        const buttonText = add(button, "span", "ts-combo-value");
        buttonText.id = `${select.name}-combo-value`;

        const panel = add(wrap, "div", "ts-combo-panel");
        panel.hidden = true;
        const search = add(panel, "input", "ts-combo-search");
        search.type = "search";
        search.autocomplete = "off";
        search.placeholder = select.dataset.searchPlaceholder || "Search";
        search.setAttribute("role", "combobox");
        search.setAttribute("aria-controls", listId);
        search.setAttribute("aria-expanded", "true");
        search.setAttribute("aria-labelledby", labelId);
        const list = add(panel, "ul", "ts-combo-list");
        list.id = listId;
        list.setAttribute("role", "listbox");
        list.setAttribute("aria-labelledby", labelId);
        const empty = add(panel, "p", "ts-combo-empty", "Nothing found");
        empty.hidden = true;

        const items = [...select.options]
            .filter((option) => option.value)
            .map((option, index) => ({
                index,
                value: option.value,
                label: option.textContent.trim(),
                subtitle: option.dataset.subtitle || "",
                words: wordsOf(`${option.textContent} ${option.dataset.subtitle || ""}`),
            }));
        let visible = items;
        let active = 0;

        const sync = () => {
            const selected = select.selectedOptions[0];
            const hasValue = !!select.value;
            buttonText.textContent = selected ? selected.textContent.trim() : "";
            button.classList.toggle("is-placeholder", !hasValue);
        };
        const highlight = (index) => {
            active = Math.max(0, Math.min(index, visible.length - 1));
            list.querySelectorAll("[role=option]").forEach((node, i) => {
                node.classList.toggle("is-active", i === active);
                if (i === active) {
                    search.setAttribute("aria-activedescendant", node.id);
                    node.scrollIntoView({ block: "nearest" });
                }
            });
        };
        const renderList = () => {
            const query = search.value.trim();
            visible = query
                ? items
                      .map((item) => ({ item, score: matchScore(query, item.words) }))
                      .filter(({ score }) => score !== null)
                      .sort((a, b) => a.score - b.score || a.item.index - b.item.index)
                      .map(({ item }) => item)
                : items;
            list.replaceChildren();
            visible.forEach((item, i) => {
                const node = add(list, "li", "ts-combo-option");
                node.id = `${listId}-${i}`;
                node.setAttribute("role", "option");
                node.setAttribute("aria-selected", String(item.value === select.value));
                node.dataset.value = item.value;
                add(node, "span", "ts-combo-label", item.label);
                if (item.subtitle) add(node, "small", "ts-combo-subtitle", item.subtitle);
            });
            empty.hidden = visible.length > 0;
            search.removeAttribute("aria-activedescendant");
            if (visible.length) {
                const selectedIndex = visible.findIndex((item) => item.value === select.value);
                highlight(query || selectedIndex < 0 ? 0 : selectedIndex);
            }
        };
        const open = () => {
            panel.hidden = false;
            button.setAttribute("aria-expanded", "true");
            search.value = "";
            renderList();
            search.focus();
        };
        const close = (focusButton = true) => {
            if (panel.hidden) return;
            panel.hidden = true;
            button.setAttribute("aria-expanded", "false");
            if (focusButton) button.focus();
        };
        const choose = (value) => {
            select.value = value;
            select.dispatchEvent(new window.Event("change"));
            sync();
            setError(select.name, "");
            close();
        };

        button.addEventListener("click", () => (panel.hidden ? open() : close()));
        search.addEventListener("input", renderList);
        search.addEventListener("keydown", (event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                highlight(active + (event.key === "ArrowDown" ? 1 : -1));
            } else if (event.key === "Enter") {
                event.preventDefault();
                if (visible[active]) choose(visible[active].value);
            } else if (event.key === "Escape") {
                // Close only the dropdown, not the whole dialog.
                event.preventDefault();
                event.stopPropagation();
                close();
            } else if (event.key === "Tab") {
                close(false);
            }
        });
        list.addEventListener("mousedown", (event) => event.preventDefault());
        list.addEventListener("click", (event) => {
            const option =
                event.target instanceof Element ? event.target.closest("[role=option]") : null;
            if (option) choose(option.dataset.value);
        });
        document.addEventListener("click", (event) => {
            if (!wrap.contains(event.target)) close(false);
        });

        sync();
        return { sync, close: () => close(false), focus: () => button.focus() };
    };

    // Log time dialog
    const minutesByStepper = new Map();
    const formatDuration = (minutes) => {
        const hours = Math.floor(minutes / 60);
        const rest = minutes % 60;
        return `${pad(hours)}h${rest ? ` ${pad(rest)}m` : ""}`;
    };
    const setMinutes = (name, minutes) => {
        const value = Math.min(MAX_MINUTES, Math.max(0, minutes));
        minutesByStepper.set(name, value);
        logForm.querySelector(`[data-stepper="${name}"] [data-value]`).textContent =
            formatDuration(value);
    };
    logForm.querySelectorAll("[data-stepper]").forEach((stepper) => {
        const name = stepper.dataset.stepper;
        stepper
            .querySelectorAll("[data-step]")
            .forEach((button) =>
                button.addEventListener("click", () =>
                    setMinutes(
                        name,
                        (minutesByStepper.get(name) || 0) + Number(button.dataset.step),
                    ),
                ),
            );
    });
    logForm.querySelectorAll("[data-add]").forEach((button) =>
        button.addEventListener("click", () => {
            const name = button.dataset.target;
            setMinutes(name, (minutesByStepper.get(name) || 0) + Number(button.dataset.add));
        }),
    );

    const dateInput = logForm.elements.namedItem("date");
    const syncDateText = () => {
        logDateText.textContent = dateInput.value
            ? formatDate(fromKey(dateInput.value))
            : "Select date";
        logDateText.classList.toggle("is-placeholder", !dateInput.value);
    };
    dateInput.addEventListener("click", (event) => event.stopPropagation());
    dateInput.parentElement.addEventListener("click", (event) => {
        event.preventDefault();
        openPicker(dateInput);
    });
    dateInput.addEventListener("change", syncDateText);

    const setError = (field, message) => {
        logForm.querySelector(`[data-field="${field}"]`)?.classList.toggle("is-invalid", !!message);
        const error = logForm.querySelector(`[data-error-for="${field}"]`);
        if (error) error.textContent = message;
    };
    const resetErrors = () => {
        ["employee", "project", "type", "date", "time", "overtime"].forEach((field) =>
            setError(field, ""),
        );
        logMessage.hidden = true;
        logMessage.textContent = "";
    };

    const combos = [...logForm.querySelectorAll("select[data-combo]")].map(createCombo);

    // Time types belong to a project, so the list follows the chosen one.
    const projectSelect = logForm.elements.namedItem("project");
    const typeSelect = logForm.elements.namedItem("type");
    const syncTypes = () => {
        const types = bootstrap.projectTypes[projectSelect.value] || [];
        typeSelect.replaceChildren();
        const placeholder = !projectSelect.value
            ? "Select project first"
            : types.length
              ? "Select time type"
              : "This project has no time types";
        add(typeSelect, "option", "", placeholder).value = "";
        types.forEach((type) => (add(typeSelect, "option", "", type.name).value = type.id));
        typeSelect.disabled = types.length === 0;
        setError("type", "");
    };

    function openLog(dateKey = defaultDate) {
        logForm.reset();
        combos.forEach((combo) => {
            combo.close();
            combo.sync();
        });
        resetErrors();
        dateInput.value = dateKey;
        syncDateText();
        syncTypes();
        setMinutes("time", 0);
        setMinutes("overtime", 0);
        logDialog.showModal();
    }

    projectSelect.addEventListener("change", syncTypes);
    document.querySelector("#log-time").addEventListener("click", () => openLog());
    logForm.addEventListener("submit", (event) => {
        event.preventDefault();
        resetErrors();
        const data = new FormData(logForm);
        const errors = {
            employee: data.get("employee") ? "" : "Select an employee",
            project: data.get("project") ? "" : "Select a project",
            type: data.get("type") ? "" : "Select a time type",
            date: data.get("date") ? "" : "Select a date",
            time: (minutesByStepper.get("time") || 0) > 0 ? "" : "Add the time you worked",
        };
        Object.entries(errors).forEach(([field, message]) => setError(field, message));
        if (Object.values(errors).some(Boolean)) return;
        // Saving needs the timesheet API, which is not part of this front-end task.
        logMessage.textContent = "Logging time is not available yet.";
        logMessage.hidden = false;
    });
    closeOnBackdrop(logDialog);

    document
        .querySelectorAll("dialog [data-close]")
        .forEach((button) =>
            button.addEventListener("click", () => button.closest("dialog").close()),
        );
}
