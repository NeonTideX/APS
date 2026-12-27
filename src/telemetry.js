import { DEFAULTS, LIMITS, getConfig } from './config.js';
import { APS, APSError, Clock, RingHistory } from './core.js';

export const Telemetry = {
    buffer: new RingHistory(DEFAULTS.telemetry.bufferSize),
    get enabled() { return getConfig().telemetry.enabled; },
    perfMetrics: {
        schedulerTickMs:0, recoveryAvgMs:0,
        _recoveryTimes:null, _recoverySum:0,
        scanCount:0, lastScanDuration:0, scanNodeHits:0,
        taskStats: { totalExecutions:0, slowTasks:0 }
    },
    _getRecoveryTimes() {
        if (!this.perfMetrics._recoveryTimes)
            this.perfMetrics._recoveryTimes = new RingHistory(LIMITS.TELEMETRY_RECOVERY_SAMPLES);
        return this.perfMetrics._recoveryTimes;
    },
    resize() {
        const size = getConfig().telemetry.bufferSize;
        if (size === this.buffer.capacity) return;
        const old = this.buffer;
        this.buffer = new RingHistory(size);
        for (const entry of old) this.buffer.push(entry);
    },
    push(entry) {
        if (!this.enabled) return;
        if (entry?.error instanceof APSError) entry.error = entry.error.toJSON();
        this.buffer.push({ ts: Clock.wall(), ...entry });
    },
    recordRecoveryTime(ms) {
        if (!isFinite(ms) || ms < 0) return;
        const ring = this._getRecoveryTimes();
        if (ring.length === ring.capacity) this.perfMetrics._recoverySum -= ring.first();
        ring.push(ms);
        this.perfMetrics._recoverySum += ms;
        this.perfMetrics.recoveryAvgMs = ring.length > 0 ? this.perfMetrics._recoverySum / ring.length : 0;
    },
    dump(){ return this.buffer.toArray(); },
    metrics(){ const {_recoveryTimes,_recoverySum,...rest} = this.perfMetrics; return rest; },
    export(format = 'json') {
        const data = {
            version: APS.version, exportedAt: new Date().toISOString(),
            entries: this.buffer.toArray(), metrics: this.metrics(),
            config: { debug: getConfig().debug, telemetryEnabled: this.enabled }
        };
        if (format === 'json') return JSON.stringify(data, null, 2);
        if (format === 'session') { try{ sessionStorage.setItem('APS23_TELEMETRY',JSON.stringify(data)); }catch(_){} return 'saved-to-session'; }
        if (format === 'csv') {
            const entries = data.entries;
            if (!entries.length) return 'ts,type,detail\n';
            const csvEscape = v => {
                const s = typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');
                return (s.includes(',')||s.includes('"')||s.includes('\n')) ? '"'+s.replace(/"/g,'""')+'"' : s;
            };
            const keys = [...new Set(entries.flatMap(Object.keys))];
            return [keys.map(csvEscape).join(','), ...entries.map(entry =>
                keys.map(key => csvEscape(entry[key])).join(','))].join('\n');
        }
        return data;
    },
    clear() {
        this.buffer.clear();
        if (this.perfMetrics._recoveryTimes) this.perfMetrics._recoveryTimes.clear();
        this.perfMetrics._recoverySum = 0; this.perfMetrics.recoveryAvgMs = 0;
        this.perfMetrics.taskStats.totalExecutions = 0;
        this.perfMetrics.taskStats.slowTasks = 0;
    }
};
