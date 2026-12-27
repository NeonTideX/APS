const element = id => document.getElementById(id);
const toggle = element('toggle');
const scan = element('scan');
let tabId;
let busy = false;

function render(status) {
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
        recovering: 'Recovering', playing: 'Playing', paused: 'Ready', idle: 'No media'
    }[state];
    element('count').textContent = total ?
        playing + ' playing · ' + total + (total === 1 ? ' player' : ' players') : 'Waiting for a player';
    element('notice').textContent = '';
}

async function request(command) {
    if (busy) return;
    busy = true;
    try {
        if (tabId == null) {
            const [tab] = await chrome.tabs.query({ currentWindow: true, active: true });
            tabId = tab.id;
        }
        const status = await chrome.tabs.sendMessage(tabId, { command }, { frameId: 0 });
        render(status);
        if (status && command === 'scan') element('notice').textContent = 'Scan requested';
    } catch { render(null); }
    finally { busy = false; }
}

element('version').textContent = 'v' + chrome.runtime.getManifest().version;
toggle.addEventListener('click', () => request(toggle.getAttribute('aria-checked') === 'true' ? 'disable' : 'enable'));
scan.addEventListener('click', () => request('scan'));
request('status');
setInterval(() => request('status'), 1500);
