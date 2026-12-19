(() => {
    const card = document.querySelector("#telegram-card");
    if (!card) return;
    const status = card.querySelector("[data-telegram-status]");
    const connectButton = card.querySelector("[data-telegram-connect]");
    const disconnectButton = card.querySelector("[data-telegram-disconnect]");
    const openLink = card.querySelector("[data-telegram-open]");
    const POLL_MS = 3000;
    let pollTimer = null;
    let pollUntil = 0;
    let waiting = false;

    const stopPolling = () => {
        window.clearTimeout(pollTimer);
        pollTimer = null;
    };

    const render = (telegram) => {
        card.hidden = !telegram.enabled;
        connectButton.hidden = telegram.connected;
        disconnectButton.hidden = !telegram.connected;
        if (telegram.connected) {
            stopPolling();
            waiting = false;
            openLink.hidden = true;
            status.textContent = "Connected. Notifications are also sent to your Telegram.";
        } else if (!waiting) {
            status.textContent = "Get your CRM notifications in Telegram.";
        }
    };

    const request = async (path, method = "GET") => {
        const response = await fetch(`/api/telegram${path}`, {
            method,
            credentials: "same-origin",
            headers: { Accept: "application/json" },
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || "Request failed.");
        return result;
    };

    const load = async () => render((await request("")).telegram);

    // The connection is completed in Telegram, so the page waits for the bot to confirm it.
    const poll = () => {
        stopPolling();
        if (Date.now() > pollUntil) {
            waiting = false;
            openLink.hidden = true;
            status.textContent = "The link expired. Press Connect Telegram to get a new one.";
            return;
        }
        pollTimer = window.setTimeout(async () => {
            await load().catch(() => {});
            if (!connectButton.hidden) poll();
        }, POLL_MS);
    };

    connectButton.addEventListener("click", async () => {
        connectButton.disabled = true;
        // Opened before the request: browsers block a new tab once the click has been awaited.
        const botTab = window.open("", "_blank");
        if (botTab) botTab.opener = null;
        try {
            const { link } = await request("/link", "POST");
            openLink.href = link.url;
            if (botTab) botTab.location.replace(link.url);
            // The link is shown only as a fallback for a blocked pop-up.
            openLink.hidden = Boolean(botTab);
            status.textContent = botTab
                ? "Press Start in Telegram. This page will update by itself."
                : "Open the bot and press Start. The link works for 15 minutes.";
            waiting = true;
            pollUntil = Date.parse(link.expiresAt);
            poll();
        } catch (error) {
            botTab?.close();
            status.textContent = error.message;
        } finally {
            connectButton.disabled = false;
        }
    });

    disconnectButton.addEventListener("click", async () => {
        disconnectButton.disabled = true;
        try {
            await request("", "DELETE");
            await load();
        } catch (error) {
            status.textContent = error.message;
        } finally {
            disconnectButton.disabled = false;
        }
    });

    load().catch(() => {});
})();
