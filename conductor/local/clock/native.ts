// The runtime's own time functions, taken before install.ts replaces them. Import this module first.
export const native = {
    Date: globalThis.Date,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    setImmediate: globalThis.setImmediate,
    clearImmediate: globalThis.clearImmediate,
    fetch: globalThis.fetch,
    WebSocket: globalThis.WebSocket,
    serve: Bun.serve,
};

const origin = performance.timeOrigin;
const sinceOrigin = performance.now.bind(performance);
/** Real ms since the epoch, with fractions. (Bun's hrtime counts from each process's own start: no use between two.) */
export const realNow = (): number => origin + sinceOrigin();
