import { CHANNEL, REQUEST, RESPONSE, isCommand, readStatus, type Command } from './protocol.ts';

// A browser port exists only while the toolbar is open. The page can reply
// with bounded display data but cannot initiate an extension command.
chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== CHANNEL || port.sender?.id !== chrome.runtime.id) return;
    const request = (command: Command) => window.dispatchEvent(new CustomEvent(REQUEST, { detail: command }));
    const receive = (event: Event) => {
        if (!(event instanceof CustomEvent)) return;
        const status = readStatus(event.detail);
        if (status || event.detail === 'null') port.postMessage(status);
    };
    port.onMessage.addListener((command: unknown) => {
        if (isCommand(command)) request(command);
    });
    window.addEventListener(RESPONSE, receive);
    port.onDisconnect.addListener(() => window.removeEventListener(RESPONSE, receive));
    request('status');
});
