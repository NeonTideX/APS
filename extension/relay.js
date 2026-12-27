import { REQUEST, RESPONSE, commands, readStatus } from './protocol.js';

// Only extension messages initiate a request. The page response is untrusted
// and is reduced to four display values before it leaves this isolated world.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !commands.includes(message?.command)) return;
    let status = null;
    const receive = event => { status = readStatus(event.detail); };
    window.addEventListener(RESPONSE, receive, { once: true });
    try {
        window.dispatchEvent(new CustomEvent(REQUEST, { detail: message.command }));
    } finally { window.removeEventListener(RESPONSE, receive); }
    reply(status);
});
