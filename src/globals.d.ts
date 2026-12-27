declare const __APS_VERSION__: string;
interface Window {
    __APS23?: import('./app/console.ts').PageApi;
    webkitAudioContext?: typeof AudioContext;
    yt?: unknown;
    player?: unknown;
}
interface Performance {
    memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
}
