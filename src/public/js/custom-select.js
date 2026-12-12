// Custom dropdown over a native <select data-custom-select>. The native select stays the form
// value and still fires input/change, so page scripts keep reading it as before; the button and
// list only mirror it. The list is fixed-positioned so dialogs and scroll areas do not clip it.
(() => {
    let openSelect = null;
    let nextId = 0;

    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };

    function closeSelect({ focusTrigger = false } = {}) {
        if (!openSelect) return;
        const { trigger, menu } = openSelect;
        menu.classList.remove("is-open");
        menu.hidden = true;
        trigger.setAttribute("aria-expanded", "false");
        if (focusTrigger) trigger.focus();
        openSelect = null;
    }

    function placeMenu(trigger, menu) {
        // A transformed ancestor (a dialog while it animates in) moves the origin of
        // position: fixed, so measure where (0, 0) actually lands and offset from there.
        menu.style.left = "0px";
        menu.style.top = "0px";
        // The closed state is translated and scaled; measure without it.
        menu.style.transition = "none";
        menu.style.transform = "none";
        const origin = menu.getBoundingClientRect();
        menu.style.transform = "";
        void menu.offsetWidth;
        menu.style.transition = "";
        const rect = trigger.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        const above = spaceBelow < menu.offsetHeight + 12 && rect.top > spaceBelow;
        menu.classList.toggle("is-above", above);
        menu.style.width = `${rect.width}px`;
        menu.style.left = `${rect.left - origin.left}px`;
        const top = above ? rect.top - menu.offsetHeight - 4 : rect.bottom + 4;
        menu.style.top = `${top - origin.top}px`;
    }

    function enhance(select) {
        const id = `custom-select-${(nextId += 1)}`;
        const wrapper = el("div", "custom-select");
        const trigger = el("button", "custom-select-trigger");
        trigger.type = "button";
        trigger.setAttribute("aria-haspopup", "listbox");
        trigger.setAttribute("aria-expanded", "false");
        const label = el("span", "custom-select-label");
        label.id = `${id}-value`;
        const chevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        chevron.setAttribute("viewBox", "0 0 24 24");
        chevron.setAttribute("aria-hidden", "true");
        chevron.classList.add("custom-select-chevron");
        chevron.innerHTML = '<path d="m7 10 5 5 5-5"/>';
        trigger.append(label, chevron);

        const menu = el("ul", "custom-select-menu");
        menu.setAttribute("role", "listbox");
        menu.hidden = true;

        // The field's own label names both the button and the list for screen readers.
        const fieldLabel = select.closest("label")?.querySelector("span");
        if (fieldLabel) {
            fieldLabel.id ||= `${id}-label`;
            trigger.setAttribute("aria-labelledby", `${fieldLabel.id} ${label.id}`);
            menu.setAttribute("aria-labelledby", fieldLabel.id);
        }

        select.hidden = true;
        select.tabIndex = -1;
        wrapper.append(trigger, menu);
        select.after(wrapper);

        const sync = () => {
            label.textContent = select.options[select.selectedIndex]?.textContent || "";
            trigger.disabled = select.disabled;
            menu.replaceChildren(
                ...[...select.options]
                    .filter((option) => !option.disabled && !option.hidden)
                    .map((option) => {
                        const item = el("li", "", option.textContent);
                        item.setAttribute("role", "option");
                        item.tabIndex = -1;
                        item.dataset.value = option.value;
                        item.setAttribute("aria-selected", String(option.value === select.value));
                        return item;
                    }),
            );
        };

        const choose = (value) => {
            closeSelect({ focusTrigger: true });
            if (select.value === value) return;
            select.value = value;
            sync();
            select.dispatchEvent(new window.Event("input", { bubbles: true }));
            select.dispatchEvent(new window.Event("change", { bubbles: true }));
        };

        const open = () => {
            closeSelect();
            sync();
            menu.hidden = false;
            placeMenu(trigger, menu);
            trigger.setAttribute("aria-expanded", "true");
            openSelect = { trigger, menu, wrapper };
            // Commit the closed state first so the opening transition runs.
            void menu.offsetWidth;
            menu.classList.add("is-open");
            (menu.querySelector("[aria-selected=true]") || menu.firstElementChild)?.focus();
        };

        trigger.addEventListener("click", () => (menu.hidden ? open() : closeSelect()));
        trigger.addEventListener("keydown", (event) => {
            if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
                event.preventDefault();
                open();
            }
        });
        menu.addEventListener("click", (event) => {
            const item = event.target instanceof Element && event.target.closest("[role=option]");
            if (item instanceof HTMLElement) choose(item.dataset.value || "");
        });
        menu.addEventListener("keydown", (event) => {
            const items = [...menu.querySelectorAll("[role=option]")];
            const index = items.indexOf(document.activeElement);
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                items[(index + step + items.length) % items.length]?.focus();
            } else if (event.key === "Home" || event.key === "End") {
                event.preventDefault();
                items[event.key === "Home" ? 0 : items.length - 1]?.focus();
            } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (index >= 0) choose(items[index].dataset.value || "");
            } else if (event.key === "Escape") {
                // Close only the list, not the dialog around it.
                event.preventDefault();
                event.stopPropagation();
                closeSelect({ focusTrigger: true });
            } else if (event.key === "Tab") {
                closeSelect();
            }
        });
        // Values set by a script or a form reset show up in the button too.
        select.addEventListener("change", sync);
        select.form?.addEventListener("reset", () => window.setTimeout(sync));

        sync();
    }

    document.querySelectorAll("select[data-custom-select]").forEach(enhance);

    document.addEventListener("click", (event) => {
        if (openSelect && !openSelect.wrapper.contains(event.target)) closeSelect();
    });
    window.addEventListener("resize", () => closeSelect());
    document.addEventListener(
        "scroll",
        (event) => {
            if (openSelect && !openSelect.menu.contains(event.target)) closeSelect();
        },
        true,
    );
    // A dialog closing with the list open must not leave the list behind.
    document.addEventListener("close", () => closeSelect(), true);
})();
