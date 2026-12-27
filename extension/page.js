import '../src/main.js';
import { getConfig } from '../src/config.js';
import { APS } from '../src/core.js';
import { MediaScanner } from '../src/discovery.js';
import { MediaStore } from '../src/events.js';
import { PageScope } from '../src/scope.js';
import { configureRuntime } from '../src/settings.js';
import { REQUEST, RESPONSE, commands } from './protocol.js';

// The page can see these messages. No player URLs, storage or privileged
// browser operations are accessible through this interface.
PageScope.listen(window, REQUEST, event => {
    if (!APS.started || APS.destroyed || !commands.includes(event.detail)) return;
    switch (event.detail) {
        case 'enable':
        case 'disable':
            configureRuntime({ recovery: { enabled: event.detail === 'enable' } });
            break;
        case 'scan':
            MediaScanner.scan(document, true);
            break;
    }
    const players = MediaStore.list();
    const detail = JSON.stringify({
        enabled: getConfig().recovery.enabled,
        total: players.length,
        playing: players.filter(({ media }) => !media.paused && !media.ended && !media.error).length,
        recovering: players.filter(ins => ins.recovering).length
    });
    window.dispatchEvent(new CustomEvent(RESPONSE, { detail }));
});
