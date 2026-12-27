import type { Cleanup, Timer } from './model.ts';
// One owner for page listeners and delayed callbacks. Media elements have
// their own, shorter-lived AbortControllers.
export const PageScope = {
    controller: new AbortController(),
    timers: new Map<string, Timer>(),
    get signal() {
        return this.controller.signal;
    },

    listen<K extends string>(
        target: EventTarget,
        type: K,
        fn: (event: K extends keyof WindowEventMap ? WindowEventMap[K] : Event) => void
    ) {
        target.addEventListener(type, fn as EventListener, { capture: true, signal: this.signal });
    },

    defer(key: string, fn: Cleanup, delay: number) {
        if (this.signal.aborted) return;
        clearTimeout(this.timers.get(key));
        this.timers.set(
            key,
            setTimeout(() => {
                this.timers.delete(key);
                if (!this.signal.aborted) fn();
            }, delay)
        );
    },

    close() {
        this.controller.abort();
        for (const id of this.timers.values()) clearTimeout(id);
        this.timers.clear();
    },
};

// Restore only descriptors still owned by this runtime. A site may install
// a newer player wrapper after APS starts.
export function patchProperty(target: object, key: string, descriptor: PropertyDescriptor) {
    const original = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, {
        configurable: true,
        enumerable: original?.enumerable ?? false,
        ...descriptor,
    });
    return () => {
        const current = Object.getOwnPropertyDescriptor(target, key);
        if (!current || current.value !== descriptor.value || current.get !== descriptor.get) return;
        if (original) Object.defineProperty(target, key, original);
        else Reflect.deleteProperty(target, key);
    };
}
