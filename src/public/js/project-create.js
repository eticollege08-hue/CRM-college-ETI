(() => {
    const form = document.querySelector("[data-project-create-form]");
    if (!(form instanceof HTMLFormElement)) return;

    const title = form.elements.namedItem("title");
    const owner = form.querySelector('select[name="ownerId"]');
    const budget = form.elements.namedItem("budget");
    const deadline = form.elements.namedItem("deadline");
    const description = form.elements.namedItem("description");
    const error = document.querySelector("[data-create-error]");
    const submit = document.querySelector("[data-create-submit]");
    const count = document.querySelector("[data-description-count]");
    const linkFields = document.querySelector("[data-link-fields]");
    const teamDialog = document.querySelector("[data-team-dialog]");
    const teamOptions = document.querySelector("[data-team-options]");
    const teamNoResults = document.querySelector("[data-team-no-results]");
    const teamSearch = document.querySelector("[data-team-search]");
    const teamEmpty = document.querySelector("[data-team-empty]");
    const teamChips = document.querySelector("[data-team-chips]");
    const teamSelectedList = document.querySelector("[data-team-selected-list]");
    const teamSelectedCount = document.querySelector("[data-team-selected-count]");
    const selectedTeamIds = new Set();
    const selectedNames = new Map();

    if (!(linkFields instanceof HTMLElement)) return;

    const setFieldInvalid = (name, invalid) => {
        const field = form.querySelector(`[data-field="${name}"]`);
        if (field instanceof HTMLElement) field.classList.toggle("is-invalid", invalid);
    };

    const updateTeamPreview = () => {
        if (!(teamOptions instanceof HTMLElement) || !(teamSelectedList instanceof HTMLElement))
            return;
        const selected = [...teamOptions.querySelectorAll("[data-employee-id]")].filter(
            (checkbox) => checkbox instanceof HTMLInputElement && checkbox.checked,
        );
        teamSelectedList.replaceChildren();
        if (selected.length === 0) {
            const empty = document.createElement("p");
            empty.textContent = "No employees selected yet.";
            teamSelectedList.append(empty);
        }
        selected.forEach((checkbox) => {
            if (!(checkbox instanceof HTMLInputElement)) return;
            const option = checkbox.closest("[data-employee-option]");
            const name = option?.querySelector("strong")?.textContent?.trim() || "Team member";
            const item = document.createElement("div");
            item.className = "project-team-selected-item";
            const avatar = document.createElement("span");
            avatar.className = "project-team-option-avatar";
            avatar.setAttribute("aria-hidden", "true");
            avatar.textContent = name.slice(0, 1).toLocaleUpperCase();
            const label = document.createElement("span");
            label.textContent = name;
            const remove = document.createElement("button");
            remove.type = "button";
            remove.setAttribute("aria-label", `Remove ${name}`);
            remove.textContent = "×";
            remove.addEventListener("click", () => {
                checkbox.checked = false;
                updateTeamPreview();
            });
            item.append(avatar, label, remove);
            teamSelectedList.append(item);
        });
        if (teamSelectedCount instanceof HTMLElement) {
            teamSelectedCount.textContent = `${selected.length} member${selected.length === 1 ? "" : "s"} will be added to the project`;
        }
    };

    description?.addEventListener("input", () => {
        if (description instanceof HTMLTextAreaElement && count instanceof HTMLElement) {
            count.textContent = String(description.value.length);
        }
        setFieldInvalid("description", !description.value.trim());
    });
    title?.addEventListener("input", () => {
        if (title instanceof HTMLInputElement) setFieldInvalid("title", !title.value.trim());
    });
    budget?.addEventListener("input", () => {
        if (budget instanceof HTMLInputElement) setFieldInvalid("budget", !budget.validity.valid);
    });
    owner?.addEventListener("change", () => {
        if (owner) setFieldInvalid("owner", !owner.value);
    });

    document.querySelector("[data-add-link]")?.addEventListener("click", () => {
        if (linkFields.children.length >= 20) return;
        const row = document.createElement("div");
        row.className = "project-link-row";
        row.innerHTML =
            '<label class="project-link-input"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.1 0l3-3A5 5 0 0 0 13 2.9l-1.7 1.7M14 11a5 5 0 0 0-7.1 0l-3 3A5 5 0 0 0 11 21.1l1.7-1.7"/></svg><input type="url" maxlength="2048" placeholder="Add link" aria-label="Project link"></label><button class="project-link-remove" type="button" aria-label="Remove link">×</button>';
        linkFields.append(row);
    });

    linkFields.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        const removeButton = event.target.closest("[aria-label='Remove link']");
        if (removeButton) removeButton.closest(".project-link-row")?.remove();
    });

    document.querySelector("[data-add-team]")?.addEventListener("click", () => {
        if (!(teamDialog instanceof HTMLDialogElement)) return;
        teamDialog.querySelectorAll("[data-employee-id]").forEach((checkbox) => {
            if (checkbox instanceof HTMLInputElement) {
                checkbox.checked = selectedTeamIds.has(checkbox.value);
            }
        });
        updateTeamPreview();
        teamDialog.showModal();
    });
    document.querySelectorAll("[data-team-close]").forEach((button) => {
        button.addEventListener("click", () => {
            if (teamDialog instanceof HTMLDialogElement) teamDialog.close();
        });
    });
    teamSearch?.addEventListener("input", () => {
        if (!(teamSearch instanceof HTMLInputElement)) return;
        const query = teamSearch.value.trim().toLocaleLowerCase();
        const options = teamOptions?.querySelectorAll("[data-employee-option]") ?? [];
        let visibleCount = 0;
        options.forEach((option) => {
            if (!(option instanceof HTMLElement)) return;
            option.hidden = !(option.dataset.searchTerms || "").includes(query);
            if (!option.hidden) visibleCount += 1;
        });
        if (teamNoResults instanceof HTMLElement) {
            teamNoResults.hidden = visibleCount > 0 || options.length === 0;
        }
    });
    teamOptions?.addEventListener("change", updateTeamPreview);

    const renderTeam = () => {
        if (!(teamChips instanceof HTMLElement) || !(teamEmpty instanceof HTMLElement)) return;
        teamChips.replaceChildren();
        teamEmpty.hidden = selectedTeamIds.size > 0;
        teamChips.hidden = selectedTeamIds.size === 0;
        selectedTeamIds.forEach((id) => {
            const chip = document.createElement("span");
            chip.className = "project-team-chip";
            chip.textContent = selectedNames.get(id) || "Team member";
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "project-team-chip-remove";
            remove.setAttribute("aria-label", `Remove ${chip.textContent}`);
            remove.textContent = "×";
            remove.addEventListener("click", () => {
                selectedTeamIds.delete(id);
                renderTeam();
            });
            chip.append(remove);
            teamChips.append(chip);
        });
    };

    document.querySelector("[data-save-team]")?.addEventListener("click", () => {
        teamDialog?.querySelectorAll("[data-employee-id]").forEach((checkbox) => {
            if (!(checkbox instanceof HTMLInputElement)) return;
            if (checkbox.checked) {
                selectedTeamIds.add(checkbox.value);
                const name = checkbox.closest(".project-team-option")?.querySelector("strong");
                selectedNames.set(checkbox.value, name?.textContent?.trim() || "Team member");
            } else {
                selectedTeamIds.delete(checkbox.value);
            }
        });
        renderTeam();
        if (teamDialog instanceof HTMLDialogElement) teamDialog.close();
    });

    const settingValue = (name) => {
        const input = form.elements.namedItem(name);
        return input instanceof HTMLInputElement || input instanceof HTMLSelectElement
            ? input.value.trim()
            : "";
    };
    const readSettings = () => {
        const isPrivate = form.elements.namedItem("isPrivate");
        return {
            billingType: settingValue("billingType") || undefined,
            currency: settingValue("currency") || undefined,
            status: settingValue("status") || undefined,
            clientName: settingValue("clientName") || undefined,
            clientContact: settingValue("clientContact") || undefined,
            isPrivate: isPrivate instanceof HTMLInputElement && isPrivate.checked,
        };
    };

    // The budget means something different for each billing type, and shows its currency.
    const billingType = form.querySelector("[data-billing-type]");
    const budgetTitle = form.querySelector("[data-budget-title]");
    const currency = form.querySelector("[data-currency]");
    const currencySymbol = form.querySelector("[data-currency-symbol]");
    const syncBudgetLabels = () => {
        if (billingType instanceof HTMLSelectElement && budgetTitle instanceof HTMLElement) {
            budgetTitle.textContent = billingType.selectedOptions[0]?.dataset.budgetLabel || "";
        }
        if (currency instanceof HTMLSelectElement && currencySymbol instanceof HTMLElement) {
            currencySymbol.textContent = currency.selectedOptions[0]?.dataset.symbol || "";
        }
    };
    billingType?.addEventListener("change", syncBudgetLabels);
    currency?.addEventListener("change", syncBudgetLabels);
    syncBudgetLabels();

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (
            !(title instanceof HTMLInputElement) ||
            !owner ||
            !(budget instanceof HTMLInputElement) ||
            !(deadline instanceof HTMLInputElement) ||
            !(description instanceof HTMLTextAreaElement)
        )
            return;

        setFieldInvalid("title", !title.value.trim());
        setFieldInvalid("owner", !owner.value);
        setFieldInvalid("budget", !budget.validity.valid);
        setFieldInvalid("description", !description.value.trim());
        if (!form.reportValidity()) return;

        const links = [...linkFields.querySelectorAll("input[type='url']")]
            .map((input) => (input instanceof HTMLInputElement ? input.value.trim() : ""))
            .filter(Boolean);
        if (links.some((link) => !/^https?:\/\//i.test(link))) {
            if (error instanceof HTMLElement) error.textContent = "Links must use http or https.";
            return;
        }

        if (submit instanceof HTMLButtonElement) submit.disabled = true;
        if (error instanceof HTMLElement) error.textContent = "";
        try {
            const payload = {
                title: title.value.trim(),
                description: description.value.trim(),
                ownerId: owner.value,
                budget: budget.value.trim() || undefined,
                deadline: deadline.value || undefined,
                links,
                teamIds: [...selectedTeamIds],
                ...readSettings(),
            };
            const response = await fetch("/api/projects", {
                method: "POST",
                headers: { "Content-Type": "application/json", Accept: "application/json" },
                credentials: "include",
                cache: "no-store",
                body: JSON.stringify(payload),
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(
                    typeof result?.message === "string"
                        ? result.message
                        : "Unable to create project. Please try again.",
                );
            }

            const id = result?.project?.id;
            window.location.assign(
                typeof id === "string" ? `/projects/${encodeURIComponent(id)}` : "/projects",
            );
        } catch (requestError) {
            if (error instanceof HTMLElement) {
                error.textContent =
                    requestError instanceof Error
                        ? requestError.message
                        : "Unable to create project. Please try again.";
            }
        } finally {
            if (submit instanceof HTMLButtonElement) submit.disabled = false;
        }
    });
})();
