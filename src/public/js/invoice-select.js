// Styled listbox over a native <select>: the select stays in the form and keeps the value.
(() => {
    let openSelect = null;
    document.querySelectorAll("select[data-select]").forEach((select, index) => {
        const wrap = document.createElement("div");
        const button = document.createElement("button");
        const list = document.createElement("ul");
        const listId = "invoice-select-" + index;
        const name = select.dataset.label || select.name;
        let active = 0;

        wrap.className = "select";
        button.type = "button";
        button.className = "select-button";
        button.setAttribute("role", "combobox");
        button.setAttribute("aria-haspopup", "listbox");
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-controls", listId);
        list.className = "select-list";
        list.id = listId;
        list.hidden = true;
        list.setAttribute("role", "listbox");
        list.setAttribute("aria-label", name);

        const items = Array.from(select.options, (option, i) => {
            const item = document.createElement("li");
            item.id = listId + "-" + i;
            item.setAttribute("role", "option");
            item.textContent = option.text;
            list.append(item);
            return item;
        });

        function sync() {
            const text = select.options[select.selectedIndex].text;
            button.textContent = text;
            button.setAttribute("aria-label", name + ": " + text);
            items.forEach((item, i) =>
                item.setAttribute("aria-selected", String(i === select.selectedIndex)),
            );
        }
        function highlight(next) {
            active = Math.max(0, Math.min(items.length - 1, next));
            items.forEach((item, i) => item.classList.toggle("is-active", i === active));
            button.setAttribute("aria-activedescendant", items[active].id);
            items[active].scrollIntoView({ block: "nearest" });
        }
        function close() {
            list.hidden = true;
            button.setAttribute("aria-expanded", "false");
            button.removeAttribute("aria-activedescendant");
            if (openSelect === close) openSelect = null;
        }
        function open() {
            openSelect?.();
            openSelect = close;
            list.hidden = false;
            button.setAttribute("aria-expanded", "true");
            highlight(select.selectedIndex);
        }
        function choose(i) {
            close();
            if (i === select.selectedIndex) return;
            select.selectedIndex = i;
            sync();
            select.dispatchEvent(new window.Event("input", { bubbles: true }));
            select.dispatchEvent(new window.Event("change", { bubbles: true }));
        }

        button.addEventListener("click", () => (list.hidden ? open() : close()));
        button.addEventListener("blur", close);
        button.addEventListener("keydown", (event) => {
            const { key } = event;
            if (list.hidden) {
                if (key === "ArrowDown" || key === "ArrowUp") {
                    event.preventDefault();
                    open();
                }
                return;
            }
            if (key === "Tab") return close();
            const moves = {
                ArrowDown: active + 1,
                ArrowUp: active - 1,
                Home: 0,
                End: items.length,
            };
            if (key in moves) highlight(moves[key]);
            else if (key === "Enter" || key === " ") choose(active);
            else if (key === "Escape") close();
            else return;
            event.preventDefault();
        });
        // Keeps focus on the button, so blur does not close the list before the click lands.
        list.addEventListener("mousedown", (event) => event.preventDefault());
        list.addEventListener("click", (event) => {
            event.preventDefault();
            const i = items.indexOf(event.target.closest("li"));
            if (i >= 0) choose(i);
        });

        select.hidden = true;
        wrap.append(button, list);
        select.after(wrap);
        sync();
    });
})();
