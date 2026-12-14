const root = document.querySelector("[data-rooms]");
if (root) {
    const canManage = root.dataset.canManage === "true";
    const bootstrapEl = document.querySelector("#rooms-bootstrap");
    const initial = bootstrapEl ? JSON.parse(bootstrapEl.textContent || "{}") : {};
    let rooms = Array.isArray(initial.rooms) ? initial.rooms : [];
    let availableTags = Array.isArray(initial.tags?.all) ? initial.tags.all : [];

    const listEl = document.querySelector("#rooms-list");
    const countEl = document.querySelector("#rooms-count");
    const searchInput = document.querySelector("#rooms-search");
    const minCapacityInput = document.querySelector("#rooms-min-capacity");
    const toastsEl = document.querySelector("#rooms-toasts");

    const dialog = document.querySelector("#room-dialog");
    const form = document.querySelector("#room-form");
    const dialogTitle = document.querySelector("#room-dialog-title");
    const tagPicker = document.querySelector("#room-tag-options");
    const customTagInput = document.querySelector("#custom-tag-input");
    const addCustomTagBtn = document.querySelector("#add-custom-tag");
    const formAlert = document.querySelector("#room-form-alert");
    const saveBtn = document.querySelector("#save-room-btn");

    const deleteDialog = document.querySelector("#room-delete-dialog");
    const deleteCopy = document.querySelector("#room-delete-copy");
    const deleteWarning = document.querySelector("#room-delete-warning");
    const confirmDeleteBtn = document.querySelector("#confirm-room-delete");

    let editingRoom = null;
    let deletingRoom = null;
    let forceDelete = false;
    const selectedTags = new Set();

    function showToast(message, isError = false) {
        const toast = document.createElement("div");
        toast.className = `rooms-toast${isError ? " is-error" : ""}`;
        toast.textContent = message;
        toastsEl.append(toast);
        window.setTimeout(() => toast.remove(), 4500);
    }

    async function request(url, options = {}) {
        const response = await fetch(url, {
            credentials: "same-origin",
            headers: {
                Accept: "application/json",
                ...(options.body ? { "Content-Type": "application/json" } : {}),
            },
            ...options,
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
            const err = new Error(data.message || "Request failed.");
            err.status = response.status;
            err.details = data.details || [];
            throw err;
        }
        return data;
    }

    function filteredRooms() {
        const query = (searchInput?.value || "").trim().toLowerCase();
        const minCap = Number(minCapacityInput?.value || 0);
        return rooms.filter((room) => {
            if (minCap > 0 && room.capacity < minCap) return false;
            if (!query) return true;
            const hay = [room.name, room.description || "", ...(room.tags || [])]
                .join(" ")
                .toLowerCase();
            return hay.includes(query);
        });
    }

    function renderRooms() {
        const visible = filteredRooms();
        countEl.textContent = `${visible.length} room${visible.length === 1 ? "" : "s"}`;
        listEl.replaceChildren();

        if (visible.length === 0) {
            const empty = document.createElement("div");
            empty.className = "rooms-empty";
            const h2 = document.createElement("h2");
            h2.textContent = rooms.length === 0 ? "No rooms yet" : "No matching rooms";
            const p = document.createElement("p");
            p.textContent =
                rooms.length === 0
                    ? canManage
                        ? "Add your first room so team members can book it in the calendar."
                        : "No rooms have been added for this company yet."
                    : "Try adjusting your search or minimum capacity filter.";
            empty.append(h2, p);
            if (rooms.length === 0 && canManage) {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "rooms-primary-btn";
                btn.textContent = "Add room";
                btn.addEventListener("click", () => openRoomDialog(null));
                empty.append(btn);
            }
            listEl.append(empty);
            return;
        }

        for (const room of visible) {
            const card = document.createElement("article");
            card.className = "room-card";
            card.dataset.roomId = room.id;

            const head = document.createElement("div");
            head.className = "room-card-head";

            const info = document.createElement("div");
            const title = document.createElement("h2");
            title.textContent = room.name;
            const cap = document.createElement("p");
            cap.className = "room-capacity";
            cap.textContent = `Up to ${room.capacity} ${room.capacity === 1 ? "person" : "people"}`;
            info.append(title, cap);
            head.append(info);

            if (canManage) {
                const actions = document.createElement("div");
                actions.className = "room-actions";
                const editBtn = document.createElement("button");
                editBtn.type = "button";
                editBtn.className = "room-action-btn";
                editBtn.textContent = "Edit";
                editBtn.addEventListener("click", () => openRoomDialog(room));

                const delBtn = document.createElement("button");
                delBtn.type = "button";
                delBtn.className = "room-action-btn is-danger";
                delBtn.textContent = "Delete";
                delBtn.addEventListener("click", () => openDeleteDialog(room));
                actions.append(editBtn, delBtn);
                head.append(actions);
            }

            card.append(head);

            if (room.description) {
                const desc = document.createElement("p");
                desc.className = "room-description";
                desc.textContent = room.description;
                card.append(desc);
            }

            const tagsWrap = document.createElement("div");
            tagsWrap.className = "room-tags";
            if (room.tags && room.tags.length > 0) {
                for (const tag of room.tags) {
                    const chip = document.createElement("span");
                    chip.className = "room-tag";
                    chip.textContent = tag;
                    tagsWrap.append(chip);
                }
            } else {
                const emptyChip = document.createElement("span");
                emptyChip.className = "room-tag is-empty";
                emptyChip.textContent = "No equipment tags";
                tagsWrap.append(emptyChip);
            }
            card.append(tagsWrap);
            listEl.append(card);
        }
    }

    async function refreshRooms() {
        const data = await request("/api/rooms");
        rooms = data.rooms || [];
        availableTags = data.tags?.all || availableTags;
        renderRooms();
    }

    function setFieldError(name, message) {
        const target = form?.querySelector(`[data-error-for="${name}"]`);
        if (target) target.textContent = message;
    }

    function renderTagPicker() {
        if (!tagPicker) return;
        tagPicker.replaceChildren();
        const merged = [...new Set([...availableTags, ...selectedTags])];
        for (const tag of merged) {
            const btn = document.createElement("button");
            btn.type = "button";
            const active = [...selectedTags].some(
                (item) => item.toLowerCase() === tag.toLowerCase(),
            );
            btn.className = `rooms-tag-chip${active ? " is-selected" : ""}`;
            btn.textContent = tag;
            btn.setAttribute("aria-pressed", String(active));
            btn.addEventListener("click", () => {
                const existing = [...selectedTags].find(
                    (item) => item.toLowerCase() === tag.toLowerCase(),
                );
                if (existing) selectedTags.delete(existing);
                else selectedTags.add(tag);
                renderTagPicker();
            });
            tagPicker.append(btn);
        }
    }

    function addCustomTag() {
        const raw = customTagInput.value.trim();
        if (!raw) return;
        const existing = [...availableTags, ...selectedTags].find(
            (item) => item.toLowerCase() === raw.toLowerCase(),
        );
        const canonical = existing || raw;
        if (!existing) availableTags.push(canonical);
        selectedTags.add(canonical);
        customTagInput.value = "";
        setFieldError("tags", "");
        renderTagPicker();
    }

    function openRoomDialog(room) {
        if (!dialog || !form) return;
        editingRoom = room;
        form.reset();
        formAlert.hidden = true;
        ["name", "capacity", "description", "tags"].forEach((f) => setFieldError(f, ""));
        selectedTags.clear();
        if (room) {
            dialogTitle.textContent = "Edit room";
            form.elements.name.value = room.name || "";
            form.elements.capacity.value = String(room.capacity || "");
            form.elements.description.value = room.description || "";
            for (const tag of room.tags || []) selectedTags.add(tag);
        } else {
            dialogTitle.textContent = "Add room";
        }
        renderTagPicker();
        dialog.showModal();
    }

    function openDeleteDialog(room) {
        if (!deleteDialog) return;
        deletingRoom = room;
        forceDelete = false;
        deleteCopy.textContent = `Are you sure you want to delete "${room.name}"?`;
        deleteWarning.hidden = true;
        confirmDeleteBtn.textContent = "Delete";
        deleteDialog.showModal();
    }

    searchInput?.addEventListener("input", renderRooms);
    minCapacityInput?.addEventListener("input", renderRooms);

    if (canManage) {
        document
            .querySelector("#create-room-btn")
            ?.addEventListener("click", () => openRoomDialog(null));
        document
            .querySelector("[data-empty-add]")
            ?.addEventListener("click", () => openRoomDialog(null));
        document
            .querySelectorAll("[data-close-room]")
            .forEach((btn) => btn.addEventListener("click", () => dialog.close()));
        document
            .querySelectorAll("[data-close-room-delete]")
            .forEach((btn) => btn.addEventListener("click", () => deleteDialog.close()));

        addCustomTagBtn?.addEventListener("click", addCustomTag);
        customTagInput?.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                addCustomTag();
            }
        });

        form?.addEventListener("submit", async (event) => {
            event.preventDefault();
            formAlert.hidden = true;
            ["name", "capacity", "description", "tags"].forEach((f) => setFieldError(f, ""));

            const name = form.elements.name.value.trim();
            const capacity = Number(form.elements.capacity.value);
            const description = form.elements.description.value.trim();

            let valid = true;
            if (!name) {
                setFieldError("name", "Name or number is required.");
                valid = false;
            }
            if (!Number.isInteger(capacity) || capacity < 1) {
                setFieldError("capacity", "Capacity must be a whole number greater than 0.");
                valid = false;
            }
            if (!valid) return;

            saveBtn.disabled = true;
            try {
                const payload = {
                    name,
                    capacity,
                    description: description || null,
                    tags: [...selectedTags],
                };
                if (editingRoom) {
                    await request(`/api/rooms/${editingRoom.id}`, {
                        method: "PATCH",
                        body: JSON.stringify(payload),
                    });
                    showToast("Room updated successfully.");
                } else {
                    await request("/api/rooms", {
                        method: "POST",
                        body: JSON.stringify(payload),
                    });
                    showToast("Room created successfully.");
                }
                dialog.close();
                await refreshRooms();
            } catch (error) {
                const fieldErr = error.details?.[0]?.field;
                if (fieldErr === "name") setFieldError("name", error.message);
                else {
                    formAlert.textContent = error.message || "Could not save room.";
                    formAlert.hidden = false;
                }
            } finally {
                saveBtn.disabled = false;
            }
        });

        confirmDeleteBtn?.addEventListener("click", async () => {
            if (!deletingRoom) return;
            confirmDeleteBtn.disabled = true;
            try {
                const suffix = forceDelete ? "?confirm=true" : "";
                await request(`/api/rooms/${deletingRoom.id}${suffix}`, { method: "DELETE" });
                deleteDialog.close();
                showToast("Room deleted successfully.");
                await refreshRooms();
            } catch (error) {
                if (error.status === 409 && !forceDelete) {
                    const count = error.details?.find(
                        (d) => d.field === "futureBookingsCount",
                    )?.message;
                    deleteWarning.textContent = count
                        ? `This room has ${count} upcoming booking(s). Deleting it will unlink the room from those events.`
                        : error.message;
                    deleteWarning.hidden = false;
                    forceDelete = true;
                    confirmDeleteBtn.textContent = "Delete anyway";
                } else {
                    deleteWarning.textContent = error.message || "Could not delete room.";
                    deleteWarning.hidden = false;
                }
            } finally {
                confirmDeleteBtn.disabled = false;
            }
        });
    }

    renderRooms();
}
