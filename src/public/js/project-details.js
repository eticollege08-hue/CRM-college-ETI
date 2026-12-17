(() => {
    const page = document.querySelector("[data-project-id]");
    const editDialog = document.querySelector("[data-project-dialog]");
    const editForm = document.querySelector("[data-project-form]");
    const deleteDialog = document.querySelector("[data-delete-dialog]");
    const feedbackDialog = document.querySelector("[data-feedback-dialog]");
    const feedbackContent = document.querySelector("[data-feedback-kind]");
    const feedbackTitle = document.querySelector("[data-feedback-title]");
    const feedbackMessage = document.querySelector("[data-feedback-message]");
    const notifications = document.querySelector("[data-notifications]");
    const error = document.querySelector("[data-project-error]");
    const submit = document.querySelector("[data-project-submit]");
    if (
        !(page instanceof HTMLElement) ||
        !(editDialog instanceof HTMLDialogElement) ||
        !(editForm instanceof HTMLFormElement)
    )
        return;

    const projectId = page.dataset.projectId;
    const title = editForm.elements.namedItem("title");
    const description = editForm.elements.namedItem("description");
    const openEdit = document.querySelector("[data-project-edit]");
    const toggleProject = document.querySelector("[data-project-toggle]");
    const openDelete = document.querySelector("[data-project-delete]");
    const confirmDelete = document.querySelector("[data-delete-confirm]");
    const deleteName = document.querySelector("[data-delete-name]");
    let nextAction = "";

    const showFeedback = (kind, titleText, message, action = "") => {
        if (!(feedbackDialog instanceof HTMLDialogElement)) return;
        if (feedbackContent instanceof HTMLElement) feedbackContent.dataset.feedbackKind = kind;
        if (feedbackTitle instanceof HTMLElement) feedbackTitle.textContent = titleText;
        if (feedbackMessage instanceof HTMLElement) feedbackMessage.textContent = message;
        const feedbackButton = feedbackDialog.querySelector(".project-feedback-button");
        if (feedbackButton instanceof HTMLButtonElement) {
            feedbackButton.textContent = kind === "success" ? "OK" : "Close";
        }
        nextAction = action;
        feedbackDialog.showModal();
    };

    const addNotification = (kind, titleText, message) => {
        if (!(notifications instanceof HTMLElement)) return;
        const item = document.createElement("div");
        item.className = "project-notification";
        item.dataset.kind = kind;
        const icon = document.createElement("span");
        icon.className = "project-notification-icon";
        icon.textContent = kind === "success" ? "✓" : "!";
        const copy = document.createElement("span");
        copy.className = "project-notification-copy";
        const titleNode = document.createElement("strong");
        titleNode.textContent = titleText;
        const messageNode = document.createElement("span");
        messageNode.textContent = message;
        copy.append(titleNode, messageNode);
        item.append(icon, copy);
        notifications.hidden = false;
        notifications.append(item);
        window.setTimeout(() => {
            item.remove();
            if (!notifications.querySelector(".project-notification")) notifications.hidden = true;
        }, 6000);
    };

    openEdit?.addEventListener("click", () => editDialog.showModal());
    toggleProject?.addEventListener("click", async () => {
        if (!projectId || !(toggleProject instanceof HTMLButtonElement)) return;
        const nextActive = page.dataset.projectActive !== "true";
        toggleProject.disabled = true;
        try {
            const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json", Accept: "application/json" },
                credentials: "include",
                cache: "no-store",
                body: JSON.stringify({ isActive: nextActive }),
            });
            const payload = await response.json();
            if (!response.ok)
                throw new Error(payload.message || "Unable to update project status.");

            page.dataset.projectActive = String(nextActive);
            toggleProject.textContent = nextActive ? "Put on hold" : "Activate";
            showFeedback(
                "success",
                "Project status updated",
                `Project is now ${nextActive ? "active" : "on hold"}.`,
                "reload",
            );
        } catch (requestError) {
            const message =
                requestError instanceof Error
                    ? requestError.message
                    : "Unable to update project status.";
            addNotification("error", "Failed to update project status.", "Please try again.");
            showFeedback("error", "Error", message);
        } finally {
            toggleProject.disabled = false;
        }
    });
    document.querySelectorAll("[data-project-close]").forEach((button) => {
        button.addEventListener("click", () => editDialog.close());
    });
    openDelete?.addEventListener("click", () => {
        if (deleteDialog instanceof HTMLDialogElement) {
            if (deleteName instanceof HTMLInputElement) deleteName.value = "";
            if (confirmDelete instanceof HTMLButtonElement) confirmDelete.disabled = true;
            deleteDialog.showModal();
        }
    });
    deleteName?.addEventListener("input", () => {
        if (deleteName instanceof HTMLInputElement && confirmDelete instanceof HTMLButtonElement) {
            confirmDelete.disabled = deleteName.value.trim() !== (page.dataset.projectTitle || "");
        }
    });
    document.querySelectorAll("[data-feedback-close]").forEach((button) => {
        button.addEventListener(
            "click",
            () => feedbackDialog instanceof HTMLDialogElement && feedbackDialog.close(),
        );
    });
    feedbackDialog?.addEventListener("close", () => {
        if (nextAction === "reload") window.location.reload();
        if (nextAction === "projects") window.location.assign("/projects");
        nextAction = "";
    });

    const editLinkFields = editForm.querySelector("[data-edit-link-fields]");
    const editTeamSearch = editForm.querySelector("[data-edit-team-search]");
    const editTeamOptions = editForm.querySelectorAll("[data-edit-team-option]");

    const createLinkRow = (value = "") => {
        const row = document.createElement("div");
        row.className = "project-edit-link-row";
        const input = document.createElement("input");
        input.type = "url";
        input.maxLength = 2048;
        input.value = value;
        input.placeholder = "https://";
        input.setAttribute("aria-label", "Project link");
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "project-edit-remove";
        remove.setAttribute("aria-label", "Remove link");
        remove.textContent = "×";
        row.append(input, remove);
        return row;
    };

    document.querySelector("[data-edit-add-link]")?.addEventListener("click", () => {
        if (!(editLinkFields instanceof HTMLElement) || editLinkFields.children.length >= 20)
            return;
        editLinkFields.append(createLinkRow());
    });
    editLinkFields?.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        event.target.closest(".project-edit-link-row")?.remove();
    });

    editTeamSearch?.addEventListener("input", () => {
        if (!(editTeamSearch instanceof HTMLInputElement)) return;
        const query = editTeamSearch.value.trim().toLocaleLowerCase();
        editTeamOptions.forEach((option) => {
            if (!(option instanceof HTMLElement)) return;
            option.hidden = !(option.dataset.searchTerms || "").includes(query);
        });
    });

    const collectEditPayload = () => {
        const owner = editForm.querySelector("select[name='ownerId']")?.value || null;
        const budget = editForm.querySelector("input[name='budget']")?.value.trim() || null;
        const deadline = editForm.querySelector("input[name='deadline']")?.value || null;
        const links = [...editForm.querySelectorAll("[data-edit-link-fields] input[type='url']")]
            .map((input) => input.value.trim())
            .filter(Boolean);
        const teamIds = [
            ...editForm.querySelectorAll("[data-edit-team-list] input[type='checkbox']:checked"),
        ].map((input) => input.value);
        const field = (name) => editForm.elements.namedItem(name);
        const text = (name) => {
            const input = field(name);
            return input instanceof HTMLInputElement || input instanceof HTMLSelectElement
                ? input.value.trim()
                : "";
        };
        const isPrivate = field("isPrivate");
        return {
            title: title.value.trim(),
            description: description.value.trim(),
            ownerId: owner,
            budget,
            deadline,
            links,
            teamIds,
            status: text("status"),
            billingType: text("billingType"),
            currency: text("currency"),
            clientName: text("clientName") || null,
            clientContact: text("clientContact") || null,
            isPrivate: isPrivate instanceof HTMLInputElement && isPrivate.checked,
        };
    };

    // The budget means something different for each billing type.
    const billingType = editForm.querySelector("[data-billing-type]");
    const budgetLabel = editForm.querySelector("[data-budget-title]");
    billingType?.addEventListener("change", () => {
        if (!(billingType instanceof HTMLSelectElement) || !(budgetLabel instanceof HTMLElement))
            return;
        budgetLabel.textContent =
            billingType.selectedOptions[0]?.dataset.budgetLabel || budgetLabel.textContent;
    });

    const teamMore = document.querySelector("[data-team-more]");
    teamMore?.addEventListener("click", () => {
        document.querySelectorAll(".project-team-list .is-extra").forEach((item) => {
            if (item instanceof HTMLElement) item.hidden = false;
        });
        teamMore.remove();
    });

    editForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (
            !(title instanceof HTMLInputElement) ||
            !(description instanceof HTMLTextAreaElement) ||
            !projectId
        )
            return;
        const updatedTitle = title.value.trim();
        if (submit instanceof HTMLButtonElement) submit.disabled = true;
        if (error) error.textContent = "";
        try {
            const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json", Accept: "application/json" },
                credentials: "include",
                cache: "no-store",
                body: JSON.stringify(collectEditPayload()),
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.message || "Unable to update project.");
            editDialog.close();
            addNotification(
                "success",
                `Project “${updatedTitle}”`,
                "has been successfully updated.",
            );
            showFeedback(
                "success",
                "Success",
                payload.message || `Project “${updatedTitle}” has been successfully updated.`,
                "reload",
            );
        } catch (requestError) {
            const message =
                requestError instanceof Error ? requestError.message : "Unable to update project.";
            if (error) error.textContent = message;
            addNotification("error", "Failed to update project.", "Please try again.");
            showFeedback("error", "Error", message);
        } finally {
            if (submit instanceof HTMLButtonElement) submit.disabled = false;
        }
    });

    confirmDelete?.addEventListener("click", async () => {
        if (!projectId || !(confirmDelete instanceof HTMLButtonElement)) return;
        confirmDelete.disabled = true;
        try {
            const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
                method: "DELETE",
                headers: {
                    "Content-Type": "application/json",
                    Accept: "application/json",
                },
                credentials: "include",
                cache: "no-store",
                body: JSON.stringify({ confirmName: page.dataset.projectTitle || "" }),
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.message || "Unable to delete project.");
            if (deleteDialog instanceof HTMLDialogElement) deleteDialog.close();
            addNotification(
                "success",
                `Project “${page.dataset.projectTitle || ""}”`,
                "has been deleted.",
            );
            showFeedback(
                "success",
                "Success",
                payload.message || "Project has been successfully deleted.",
                "projects",
            );
        } catch (requestError) {
            const message =
                requestError instanceof Error ? requestError.message : "Unable to delete project.";
            if (deleteDialog instanceof HTMLDialogElement) deleteDialog.close();
            addNotification("error", "Failed to delete project.", "Please try again.");
            showFeedback("error", "Error", message);
        } finally {
            confirmDelete.disabled = false;
        }
    });
})();
