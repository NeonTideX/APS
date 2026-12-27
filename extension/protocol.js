export const REQUEST = 'aps:panel:request';
export const RESPONSE = 'aps:panel:response';
export const commands = Object.freeze(['status', 'scan', 'enable', 'disable']);

export function readStatus(detail) {
    if (typeof detail !== 'string' || detail.length > 256) return null;
    try {
        const { enabled, total, playing, recovering } = JSON.parse(detail);
        if (typeof enabled !== 'boolean' || total > 50 ||
            ![total, playing, recovering].every(n => Number.isInteger(n) && n >= 0 && n <= total)) return null;
        return { enabled, total, playing, recovering };
    } catch { return null; }
}
