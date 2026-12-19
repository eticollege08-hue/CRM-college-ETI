// Keeps the period inputs consistent: "From" can never be later than "To" and vice versa.
(() => {
    const form = document.querySelector("[data-salary-range]");
    if (!form) return;

    const fromInput = form.querySelector("[data-range-from]");
    const toInput = form.querySelector("[data-range-to]");

    const syncLimits = () => {
        toInput.min = fromInput.value;
        fromInput.max = toInput.value;
    };

    fromInput.addEventListener("change", syncLimits);
    toInput.addEventListener("change", syncLimits);
})();

// The settings menu is a native <details>; close it on an outside click or Escape like a popover.
(() => {
    const settings = document.querySelector("[data-salary-settings]");
    if (!settings) return;

    document.addEventListener("click", (event) => {
        if (settings.open && !settings.contains(event.target)) settings.open = false;
    });
    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !settings.open) return;
        settings.open = false;
        settings.querySelector("summary").focus();
    });
})();
