import { LIMITS, getConfig } from '../core/config.ts';
import { APS, CONST, SafeRegex, THRESHOLDS } from '../core/primitives.ts';
import { isObject, type SiteRule } from '../core/model.ts';
import { PageScope } from '../core/scope.ts';

const _RULE_DANGEROUS_PATTERNS = [
    /eval\s*\(/,
    /new\s+Function/,
    /__proto__/,
    /constructor\s*\[/,
    /Reflect\.construct/,
    /globalThis\s*\[/,
    /window\s*\[/,
    /\[\s*['"](?:eval|Function|constructor|__proto__|prototype)['"]\s*\]/,
    /`[^`]*\$\{/,
    /['"][^'"]*['"]\s*\+\s*['"]/,
    /String\.fromCharCode/,
    /atob\s*\(/,
    /Array\.prototype\.join/,
    /\.call\s*\(\s*this/,
    /\.apply\s*\(\s*this/,
    /import\s*\(/,
    /require\s*\(/,
    /Function\s*\(\s*['"]return/,
    /self\s*\[/,
    /\(\s*0\s*,\s*(?:eval|Function)/,
];

const hooks = ['detect', 'recover', 'init', 'dispose', 'onPause', 'onResume'] as const;
const allowed = new Set<string>(['name', 'match', 'version', 'config', ...hooks]);
type Options = { dryRun?: boolean; expectedHash?: string | null };
type RuleResult = { ok: true; count: number } | { ok: false; reason: string; index?: number };

function parseRule(input: unknown, local = false): SiteRule | null {
    if (!isObject(input)) return null;
    const raw = { ...input };
    const { name, match, version } = raw;
    if (
        typeof name !== 'string' ||
        !name.trim() ||
        name.length > THRESHOLDS.RULE_NAME_MAX ||
        typeof match !== 'string' ||
        !SafeRegex.create(match) ||
        Object.keys(raw).some((k) => !allowed.has(k))
    )
        return null;
    if (
        version !== undefined &&
        (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0)
    )
        return null;
    if (raw.config !== undefined) {
        if (!isObject(raw.config)) return null;
        const config = { ...raw.config };
        const { interval, retry, protectRate } = config;
        if (Object.keys(config).some((k) => !['interval', 'retry', 'protectRate'].includes(k))) return null;
        if (
            interval !== undefined &&
            (typeof interval !== 'number' || !Number.isFinite(interval) || interval < 500 || interval > 60000)
        )
            return null;
        if (
            retry !== undefined &&
            (typeof retry !== 'number' || !Number.isInteger(retry) || retry < 1 || retry > 20)
        )
            return null;
        if (protectRate !== undefined && typeof protectRate !== 'boolean') return null;
        raw.config = Object.freeze(config);
    }
    for (const key of hooks) {
        const fn = raw[key];
        if (fn === undefined) continue;
        if (!local || typeof fn !== 'function') return null;
        const body = Function.prototype.toString.call(fn);
        if (
            body.includes('[native code]') ||
            body.length > THRESHOLDS.RULE_FN_BODY_MAX ||
            _RULE_DANGEROUS_PATTERNS.some((pattern) => pattern.test(body))
        )
            return null;
    }
    const text = JSON.stringify(raw);
    if (
        text.length > THRESHOLDS.RULE_MAX_LENGTH ||
        _RULE_DANGEROUS_PATTERNS.some((pattern) => pattern.test(text))
    )
        return null;
    return Object.freeze({ ...raw, name, match }) as SiteRule;
}

async function download(url: URL, expectedHash?: string | null) {
    if (
        url.protocol !== 'https:' ||
        !LIMITS.TRUSTED_RULE_DOMAINS.some(
            (host) => host === url.hostname || url.hostname.endsWith('.' + host)
        )
    )
        throw new Error('Unsupported rule source');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    PageScope.signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, CONST.RULE_FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(url, {
            signal: controller.signal,
            credentials: 'omit',
            redirect: 'error',
        });
        if (!response.ok) throw new Error('Rule download failed');
        const text = await response.text();
        if (expectedHash) {
            const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
            const hex = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
            if (hex !== expectedHash.toLowerCase()) throw new Error('Hash mismatch');
        }
        return text;
    } finally {
        clearTimeout(timer);
        PageScope.signal.removeEventListener('abort', cancel);
    }
}

export class RuleBook {
    private storageKey = '';
    private entries = new Map<string, SiteRule>();
    constructor(
        private readonly changed: () => void,
        private readonly names: () => string[]
    ) {}
    private load() {
        const key = getConfig().strategy.storageKey;
        if (key === this.storageKey) return;
        this.storageKey = key;
        this.entries.clear();
        try {
            const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
            const list = isObject(data) ? data.rules : data;
            if (Array.isArray(list))
                for (const item of list) {
                    const rule = parseRule(item);
                    if (rule) this.entries.set(rule.name, rule);
                }
        } catch {
            /* Origin storage can be unavailable. Keep built-ins active. */
        }
    }
    values() {
        this.load();
        return this.entries.values();
    }
    has(name: string) {
        return this.entries.has(name);
    }
    private save(entries: Map<string, SiteRule>) {
        try {
            localStorage.setItem(
                this.storageKey,
                JSON.stringify({ _schemaVersion: 2, rules: [...entries.values()] })
            );
            return true;
        } catch {
            return false;
        }
    }
    private apply(input: unknown[], options: Options, local: boolean): RuleResult {
        if (APS.destroyed || input.length === 0 || input.length > 256)
            return { ok: false, reason: 'Invalid batch or inactive runtime' };
        this.load();
        const next = new Map(this.entries);
        for (const [index, entry] of input.entries()) {
            const rule = parseRule(entry, local);
            if (!rule) return { ok: false, reason: 'Invalid rule', index };
            next.set(rule.name, rule);
        }
        if (!options.dryRun) {
            if (!local && !this.save(next)) return { ok: false, reason: 'Storage unavailable' };
            this.entries = next;
            this.changed();
        }
        return { ok: true, count: input.length };
    }

    // Only these operations are exposed to the page. Hook functions can be
    // registered in memory, never read from JSON or origin storage.
    readonly api = Object.freeze({
        list: () => this.names(),
        persist: () => {
            this.load();
            return this.save(this.entries);
        },
        remove: (name: string) => {
            this.load();
            if (this.entries.delete(name)) this.changed();
        },
        upsert: (rule: SiteRule, options: Options = {}) => this.apply([rule], options, true),
        import: async (source: string, options: Options = {}): Promise<RuleResult> => {
            const key = getConfig().strategy.storageKey;
            try {
                const text = /^https?:/i.test(source)
                    ? await download(new URL(source), options.expectedHash)
                    : source;
                if (key !== getConfig().strategy.storageKey)
                    return { ok: false, reason: 'Rule store changed' };
                const data: unknown = JSON.parse(text);
                const list = isObject(data) && Array.isArray(data.rules) ? data.rules : data;
                return this.apply(Array.isArray(list) ? list : [list], options, false);
            } catch (error) {
                return { ok: false, reason: error instanceof Error ? error.message : 'Invalid rule data' };
            }
        },
    });
}
