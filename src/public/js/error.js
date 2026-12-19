// Both actions need JS, so they stay hidden until it is known they can work.
const backButton = document.querySelector("[data-error-back]");
if (backButton && window.history.length > 1) {
    backButton.hidden = false;
    backButton.addEventListener("click", () => window.history.back());
}

const retryButton = document.querySelector("[data-error-retry]");
if (retryButton) {
    retryButton.hidden = false;
    retryButton.addEventListener("click", () => window.location.reload());
}
