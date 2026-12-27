import { DEFAULTS, LIMITS, getConfig } from './config.ts';
import { APS, APSError, Clock, RingHistory } from './primitives.ts';

type Sample = { type: string; [key: string]: unknown };
function freshMetrics() {
    return {
        schedulerTickMs: 0,
        recoveryAvgMs: 0,
        _recoveryTimes: new RingHistory<number>(LIMITS.TELEMETRY_RECOVERY_SAMPLES),
        _recoverySum: 0,
        scanCount: 0,
        lastScanDuration: 0,
        scanNodeHits: 0,
        taskStats: { totalExecutions: 0, slowTasks: 0 },
    };
}

export const Telemetry = {
    buffer: new RingHistory<Sample>(DEFAULTS.telemetry.bufferSize),
    get enabled() {
        return getConfig().telemetry.enabled;
    },
    perfMetrics: freshMetrics(),
    resize() {
        this.buffer = this.buffer.resize(getConfig().telemetry.bufferSize);
    },
    push(entry: Sample) {
        if (!this.enabled) return;
        if (entry?.error instanceof APSError) entry.error = entry.error.toJSON();
        this.buffer.push({ ts: Clock.wall(), ...entry });
    },
    recordRecoveryTime(ms: number) {
        if (!isFinite(ms) || ms < 0) return;
        const ring = this.perfMetrics._recoveryTimes;
        if (ring.length === ring.capacity) this.perfMetrics._recoverySum -= ring.first();
        ring.push(ms);
        this.perfMetrics._recoverySum += ms;
        this.perfMetrics.recoveryAvgMs = ring.length > 0 ? this.perfMetrics._recoverySum / ring.length : 0;
    },
    dump() {
        return this.buffer.toArray();
    },
    metrics() {
        const { _recoveryTimes, _recoverySum, ...rest } = this.perfMetrics;
        return { ...rest, taskStats: { ...rest.taskStats } };
    },
    export(format = 'json') {
        const data = {
            version: APS.version,
            exportedAt: new Date().toISOString(),
            entries: this.buffer.toArray(),
            metrics: this.metrics(),
            config: { debug: getConfig().debug, telemetryEnabled: this.enabled },
        };
        if (format === 'json') return JSON.stringify(data, null, 2);
        if (format === 'session') {
            try {
                sessionStorage.setItem('APS23_TELEMETRY', JSON.stringify(data));
            } catch {
                return 'storage-unavailable';
            }
            return 'saved-to-session';
        }
        if (format === 'csv') {
            const entries = data.entries;
            if (!entries.length) return 'ts,type,detail\n';
            const csvEscape = (v: unknown) => {
                const s = typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');
                return s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')
                    ? '"' + s.replace(/"/g, '""') + '"'
                    : s;
            };
            const keys = [...new Set(entries.flatMap(Object.keys))];
            return [
                keys.map(csvEscape).join(','),
                ...entries.map((entry) => keys.map((key) => csvEscape(entry[key])).join(',')),
            ].join('\n');
        }
        return data;
    },
    clear() {
        this.buffer.clear();
        this.perfMetrics = freshMetrics();
    },
};
