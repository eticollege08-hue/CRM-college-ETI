(() => {
    const card = document.querySelector("#email-card");
    if (!card) return;
    const status = card.querySelector("[data-email-status]");
    const toggle = card.querySelector("[data-email-toggle]");
    let subscribed = false;

    const render = (settings) => {
        subscribed = settings.subscribed;
        card.hidden = !settings.enabled;
        toggle.textContent = subscribed ? "Turn off" : "Turn on";
        toggle.className = subscribed ? "secondary-button" : "primary-button";
        status.textContent = subscribed
            ? `On. Notifications are also sent to ${settings.email}.`
            : `Get your CRM notifications at ${settings.email}.`;
    };

    const request = async (options = {}) => {
        const response = await fetch("/api/email-notifications", {
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            ...options,
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || "Request failed.");
        return result.emailNotifications;
    };

    toggle.addEventListener("click", async () => {
        toggle.disabled = true;
        try {
            render(
                await request({
                    method: "PATCH",
                    body: JSON.stringify({ subscribed: !subscribed }),
                }),
            );
        } catch (error) {
            status.textContent = error.message;
        } finally {
            toggle.disabled = false;
        }
    });

    request()
        .then(render)
        .catch(() => {});
})();
