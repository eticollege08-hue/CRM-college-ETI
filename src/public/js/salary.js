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
