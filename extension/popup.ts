import { CHANNEL, type Command, type PanelStatus } from './protocol.ts';

const element = (id: string) => document.getElementById(id)!;
const toggle = element('toggle') as HTMLButtonElement;
const scan = element('scan') as HTMLButtonElement;
let channel: chrome.runtime.Port | undefined;
let timeout: ReturnType<typeof setTimeout> | undefined;

function render(status: PanelStatus | null) {
    toggle.disabled = scan.disabled = !status;
    toggle.setAttribute('aria-checked', String(status?.enabled ?? false));
    if (!status) {
        document.body.dataset.state = 'offline';
        element('status').textContent = 'Unavailable';
        element('count').textContent = 'No connection to this page';
        element('notice').textContent = 'Open an HTTP or HTTPS page, check site access and reload the tab.';
        return;
    }
    const { total, playing, recovering } = status;
    const state = recovering ? 'recovering' : playing ? 'playing' : total ? 'paused' : 'idle';
    document.body.dataset.state = state;
    element('status').textContent = {
        recovering: 'Recovering',
        playing: 'Playing',
        paused: 'Ready',
        idle: 'No media',
    }[state];
    element('count').textContent = total
        ? playing + ' playing · ' + total + (total === 1 ? ' player' : ' players')
        : 'Waiting for a player';
    element('notice').textContent = status.enabled ? '' : 'Recovery is off for this page';
}

function request(command: Command) {
    try {
        channel?.postMessage(command);
        if (command === 'scan') element('notice').textContent = 'Scan requested';
    } catch {
        render(null);
    }
}

async function connect() {
    try {
        const [tab] = await chrome.tabs.query({ currentWindow: true, active: true });
        if (tab?.id == null) return render(null);
        channel = chrome.tabs.connect(tab.id, { name: CHANNEL, frameId: 0 });
        timeout = setTimeout(() => render(null), 1800);
        channel.onMessage.addListener((snapshot: PanelStatus | null) => {
            clearTimeout(timeout);
            render(snapshot);
        });
        channel.onDisconnect.addListener(() => {
            void chrome.runtime.lastError;
            clearTimeout(timeout);
            channel = undefined;
            render(null);
        });
    } catch {
        render(null);
    }
}

element('version').textContent = 'v' + chrome.runtime.getManifest().version;
toggle.addEventListener('click', () =>
    request(toggle.getAttribute('aria-checked') === 'true' ? 'disable' : 'enable')
);
scan.addEventListener('click', () => request('scan'));
void connect();
