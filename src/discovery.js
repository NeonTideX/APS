import { LIMITS, getConfig } from './config.js';
import { APS, Clock, TIMING } from './core.js';
import { MediaStore } from './events.js';
import { MediaRegistry, isAttached } from './playback.js';
import { Utils } from './runtime.js';
import { patchProperty } from './scope.js';
import { observeUserIntent } from './state.js';
import { Telemetry } from './telemetry.js';

function capturePlay(event) {
    // A large document may still be scanning when playback begins.
    if (Utils.isMedia(event.target) && !MediaStore.get(event.target)) MediaRegistry.add(event.target);
}

const mutations = { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] };

// Open shadow trees and same-origin documents share the same mutation pipeline.
export const ShadowObserver = {
    _roots: new Map(),
    _visited: new WeakSet(),

    watchHosts(doc) {
        if (!getConfig().scanner.shadow) return;
        // Attaching a shadow tree to an existing host produces no childList
        // mutation. Observe only open trees and leave detached hosts to insertion.
        const proto = doc.defaultView?.Element?.prototype;
        const attach = proto?.attachShadow;
        if (!attach) return;
        return Utils.safeSilent(() => patchProperty(proto, 'attachShadow', {
            writable: true,
            value: function attachShadow(...args) {
                const root = Reflect.apply(attach, this, args);
                if (root.mode === 'open' && this.isConnected && !APS.destroyed) {
                    Utils.safeSilent(() => {
                        let depth = 1;
                        for (let parent = this.getRootNode(); parent.host; parent = parent.host.getRootNode())
                            depth++;
                        if (depth <= getConfig().shadow.maxDepth) {
                            ShadowObserver.observe(root, depth);
                            if (root.childElementCount) MediaScanner.scan(root, false, depth);
                        }
                    });
                }
                return root;
            }
        })).value;
    },

    isVisited(root) { return this._visited.has(root); },
    invalidateAll() { this._visited = new WeakSet(); },

    observe(root, depth = 1) {
        this._visited.add(root);
        if (this._roots.has(root)) return;
        const observer = new MutationObserver(records => DOMObserver.collect(records, depth));
        observer.observe(root, mutations);
        root.addEventListener?.('play', capturePlay, true);
        this._roots.set(root, observer);
    },

    disconnect(root) {
        root.removeEventListener?.('play', capturePlay, true);
        this._roots.get(root)?.disconnect();
        this._roots.delete(root);
        this._visited.delete(root);
    },

    prune() {
        for (const root of this._roots.keys()) {
            if (!isAttached(root.host)) this.disconnect(root);
        }
    },

    reset() {
        for (const root of this._roots.keys()) this.disconnect(root);
        this.invalidateAll();
    }
};

export const FrameBridge = {
    _frames: new Map(),

    observe(frame, force = false) {
        if (!getConfig().scanner.iframe || !isAttached(frame)) return;
        let entry = this._frames.get(frame);
        if (entry && !force) return;
        if (!entry) {
            const onLoad = () => this.inspect(frame);
            entry = { onLoad };
            this._frames.set(frame, entry);
            frame.addEventListener('load', onLoad);
        }
        this.inspect(frame, force);
    },

    inspect(frame, force = false) {
        const entry = this._frames.get(frame);
        if (!entry || APS.destroyed) return;
        const doc = Utils.safeSilent(() => frame.contentDocument).value;
        const previous = entry.doc;
        if (previous !== doc) {
            this._disconnectDocument(entry);
            if (previous) DOMObserver.prune();
        }
        if (doc) {
            if (doc !== previous) {
                entry.doc = doc;
                entry.restoreHosts = ShadowObserver.watchHosts(doc);
                entry.controller = new AbortController();
                observeUserIntent(doc, entry.controller.signal);
                doc.addEventListener('play', capturePlay, { capture: true, signal: entry.controller.signal });
                entry.observer = new MutationObserver(records => DOMObserver.collect(records, 0));
                entry.observer.observe(doc, mutations);
            }
            MediaScanner.scan(doc, force);
            return;
        }
    },

    _disconnectDocument(entry) {
        entry.controller?.abort();
        Utils.safeSilent(() => entry.restoreHosts?.());
        entry.restoreHosts = null;
        entry.observer?.disconnect();
        entry.doc = entry.controller = entry.observer = null;
    },

    prune(all = false) {
        for (const [frame, entry] of this._frames) {
            if (!all && isAttached(frame)) continue;
            this._disconnectDocument(entry);
            frame.removeEventListener('load', entry.onLoad);
            this._frames.delete(frame);
        }
    }
};

// One resumable walk finds media, frames and shadow hosts together. A mutation
// batch queues all its roots before starting a single time-bounded slice.
export const MediaScanner = {
    _lastFullScan: -Infinity,
    _roots: new Map(),
    _walks: [],
    _media: new Set(),
    _timer: null,
    _running: false,

    scan(root = document, force = false, depth = 0) {
        if (!root || APS.destroyed) return;
        const cfg = getConfig();
        if (root === document) {
            const now = Clock.mono();
            if (!force && now - this._lastFullScan < cfg.scanner.throttle) return;
            this._lastFullScan = now;
            if (force) ShadowObserver.invalidateAll();
        }
        this.queue(root, depth, force);
        this.drain();
    },

    queue(root, depth, force = false) {
        this._roots.set(root, { depth, force: force || !!this._roots.get(root)?.force });
    },

    drain() {
        if (!this._running && this._timer === null && this._roots.size) this._drain();
    },

    _visit(node, force) {
        if (Utils.isMedia(node)) {
            if (!MediaStore.get(node)) this._media.add(node);
        } else if (node.localName === 'iframe') {
            FrameBridge.observe(node, force);
        }
    },

    _shadow(host, depth, force) {
        const root = host.shadowRoot;
        if (!root || (!force && ShadowObserver.isVisited(root))) return;
        ShadowObserver.observe(root, depth + 1);
        this.queue(root, depth + 1, force);
    },

    _start(root, { depth, force }, cfg) {
        if (root.nodeType === 1) {
            if (!isAttached(root)) return;
            this._visit(root, force);
        } else if (root.host && !isAttached(root.host)) return;
        const shadow = cfg.scanner.shadow && depth < cfg.shadow.maxDepth;
        if (shadow) this._shadow(root, depth, force);
        if (!root.childElementCount) return;
        const doc = root.ownerDocument || root;
        const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        this._walks.push({ walker, depth, force, shadow });
    },

    _drain() {
        if (APS.destroyed) return;
        this._running = true;
        this._timer = null;
        const cfg = getConfig();
        const started = Clock.mono();
        let nodes = 0;
        try {
            while (nodes < cfg.scanner.maxNodes && (this._roots.size || this._walks.length)) {
                if (this._roots.size) {
                    const [root, options] = this._roots.entries().next().value;
                    this._roots.delete(root);
                    Utils.safe(() => this._start(root, options, cfg), 'scan root');
                } else {
                    const { walker, depth, force, shadow } = this._walks.at(-1);
                    const node = walker.nextNode();
                    if (!node) this._walks.pop();
                    else {
                        if (node.localName === 'video' || node.localName === 'audio' || node.localName === 'iframe')
                            this._visit(node, force);
                        if (shadow) this._shadow(node, depth, force);
                    }
                }
                nodes++;
                if (nodes % 32 === 0 && Clock.mono() - started >= LIMITS.SCHEDULER_TICK_BUDGET_MS) break;
            }
            let remaining = cfg.scanner.chunk;
            for (const media of this._media) {
                this._media.delete(media);
                if (MediaStore.size >= cfg.filters.maxManaged) { this._media.clear(); break; }
                Utils.safe(() => MediaRegistry.add(media), 'register media');
                if (--remaining <= 0 || Clock.mono() - started >= LIMITS.SCHEDULER_TICK_BUDGET_MS) break;
            }
        } finally {
            this._running = false;
            if (cfg.telemetry.enabled) {
                const metrics = Telemetry.perfMetrics;
                metrics.scanCount++;
                if (nodes >= cfg.scanner.maxNodes) metrics.scanNodeHits++;
                metrics.lastScanDuration = Clock.mono() - started;
            }
            if (!APS.destroyed && (this._media.size || this._roots.size || this._walks.length))
                this._timer = setTimeout(() => this._drain(), cfg.scanner.delay);
        }
    },

    stop() {
        clearTimeout(this._timer);
        this._timer = null;
        this._roots.clear();
        this._walks.length = 0;
        this._media.clear();
    }
};

export const DOMObserver = {
    _observer: null,
    _added: new Map(),
    _removed: false,
    _overflow: false,
    _timer: null,

    start() {
        if (this._observer) return;
        this._restoreHosts = ShadowObserver.watchHosts(document);
        this._observer = new MutationObserver(records => this.collect(records, 0));
        this._observer.observe(document, mutations);
        document.addEventListener('play', capturePlay, true);
    },

    collect(records, depth) {
        if (APS.destroyed || this._overflow) return;
        for (const record of records) {
            if (record.type === 'attributes') {
                const node = record.target.localName === 'source' ? record.target.parentElement : record.target;
                if (Utils.isMedia(node) && !MediaStore.get(node)) this._added.set(node, depth);
                continue;
            }
            if (record.removedNodes.length) this._removed = true;
            for (const node of record.addedNodes) {
                if (node.nodeType !== 1) continue;
                if (node.localName === 'source' && Utils.isMedia(node.parentElement))
                    this._added.set(node.parentElement, depth);
                else this._added.set(node, depth);
                if (this._added.size >= TIMING.DOM_OBSERVER_QUEUE_MAX) {
                    this._added.clear();
                    this._overflow = true;
                    break;
                }
            }
            if (this._overflow) break;
        }
        if (this._timer !== null || !(this._removed || this._added.size || this._overflow)) return;
        this._timer = setTimeout(() => this.flush(), Utils.visible() ? 0 : TIMING.DOM_OBSERVER_BG_DELAY);
    },

    reconfigure() {
        this.stop();
        for (const { media } of MediaStore.list()) {
            if ((!getConfig().scanner.iframe && media.ownerDocument !== document) ||
                (!getConfig().scanner.shadow && media.getRootNode()?.host)) MediaRegistry.remove(media);
        }
        this.start();
    },

    prune() {
        MediaRegistry.cleanup();
        ShadowObserver.prune();
        FrameBridge.prune();
    },

    flush() {
        this._timer = null;
        if (APS.destroyed) return;
        // Reparented nodes are still connected when the mutation batch settles.
        if (this._removed || this._overflow) this.prune();
        if (this._overflow) MediaScanner.scan(document, true);
        else for (const [node, depth] of this._added) {
            if (!isAttached(node)) continue;
            let parent = node.parentElement;
            while (parent && !this._added.has(parent)) parent = parent.parentElement;
            if (!parent) MediaScanner.queue(node, depth);
        }
        MediaScanner.drain();
        this._added.clear();
        this._removed = this._overflow = false;
    },

    stop() {
        clearTimeout(this._timer);
        this._timer = null;
        if (this._observer) document.removeEventListener('play', capturePlay, true);
        this._observer?.disconnect();
        Utils.safeSilent(() => this._restoreHosts?.());
        this._restoreHosts = null;
        this._observer = null;
        this._added.clear();
        this._removed = this._overflow = false;
        MediaScanner.stop();
        ShadowObserver.reset();
        FrameBridge.prune(true);
    }
};
