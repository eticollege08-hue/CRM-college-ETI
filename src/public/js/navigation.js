document.querySelectorAll(".sidebar-toggle").forEach((toggle) => {
    toggle.addEventListener("click", () => {
        const submenu = document.getElementById(toggle.getAttribute("aria-controls") || "");
        if (!submenu) return;
        const expanded = toggle.getAttribute("aria-expanded") === "true";
        toggle.setAttribute("aria-expanded", String(!expanded));
        submenu.hidden = expanded;
    });
});

document.querySelector(".sidebar-about")?.addEventListener("click", async () => {
    const dialog = document.getElementById("company-info");
    const details = dialog.querySelector("[data-company-info]");
    details.textContent = "Loading…";
    dialog.showModal();
    try {
        const response = await fetch("/api/about-us");
        if (!response.ok) throw new Error();
        const { aboutUsRecords } = await response.json();
        details.textContent =
            aboutUsRecords
                .map(({ title, description }) => [title, description].join("\n"))
                .join("\n\n") || "No company information yet.";
    } catch {
        details.textContent = "Unable to load company information.";
    }
});
