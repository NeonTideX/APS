import '../src/main.ts';
import { getConfig } from '../src/core/config.ts';
import { APS, APS_EVENTS, MEDIA_STATE } from '../src/core/primitives.ts';
import { MediaScanner } from '../src/media/discovery.ts';
import { EventBus, MediaStore } from '../src/core/events.ts';
import { PageScope } from '../src/core/scope.ts';
import { configureRuntime } from '../src/app/settings.ts';
import { REQUEST, RESPONSE, isCommand, type PanelStatus } from './protocol.ts';

// Never send media URLs, titles, storage or general-purpose API calls across worlds.
let lastSnapshot = '';
let pending = false;

function publish(force = false) {
    if (APS.destroyed || !APS.started) return;
    const status: PanelStatus = {
        enabled: getConfig().recovery.enabled,
        total: MediaStore.size,
        playing: 0,
        recovering: 0,
    };
    MediaStore.forEach(({ media, state }) => {
        if (!media.paused && !media.ended && !media.error) status.playing++;
        if (state === MEDIA_STATE.RECOVERING) status.recovering++;
    });
    const detail = JSON.stringify(status);
    if (force || detail !== lastSnapshot) window.dispatchEvent(new CustomEvent(RESPONSE, { detail }));
    lastSnapshot = detail;
}

function schedule() {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
        pending = false;
        publish();
    });
}

for (const type of [APS_EVENTS.STATE_CHANGE, APS_EVENTS.INSTANCE_REMOVED, APS_EVENTS.CONFIG_CHANGED])
    EventBus.on(type, schedule);
PageScope.listen(window, REQUEST, (event) => {
    if (!APS.started || APS.destroyed || !(event instanceof CustomEvent) || !isCommand(event.detail)) return;
    if (event.detail === 'enable' || event.detail === 'disable')
        configureRuntime({ recovery: { enabled: event.detail === 'enable' } });
    if (event.detail === 'scan') MediaScanner.scan(document, true);
    publish(true);
});
PageScope.signal.addEventListener(
    'abort',
    () => window.dispatchEvent(new CustomEvent(RESPONSE, { detail: 'null' })),
    { once: true }
);
