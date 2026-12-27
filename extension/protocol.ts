export const REQUEST = 'aps:panel:request';
export const RESPONSE = 'aps:panel:response';
export const CHANNEL = 'aps-panel-v1';
export type Command = 'status' | 'scan' | 'enable' | 'disable';
export interface PanelStatus {
    enabled: boolean;
    total: number;
    playing: number;
    recovering: number;
}

export function isCommand(input: unknown): input is Command {
    return input === 'status' || input === 'scan' || input === 'enable' || input === 'disable';
}

export function readStatus(detail: unknown): PanelStatus | null {
    if (typeof detail !== 'string' || detail.length > 256) return null;
    try {
        const data: unknown = JSON.parse(detail);
        if (
            !data ||
            typeof data !== 'object' ||
            !('enabled' in data) ||
            !('total' in data) ||
            !('playing' in data) ||
            !('recovering' in data)
        )
            return null;
        const { enabled, total, playing, recovering } = data;
        if (
            typeof enabled !== 'boolean' ||
            typeof total !== 'number' ||
            typeof playing !== 'number' ||
            typeof recovering !== 'number' ||
            total > 50 ||
            ![total, playing, recovering].every((n) => Number.isInteger(n) && n >= 0 && n <= total)
        )
            return null;
        return { enabled, total, playing, recovering };
    } catch {
        return null;
    }
}
