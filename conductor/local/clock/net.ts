// Counts what is on its way between the processes of a lockstep clock, so time never moves past a message: WebSockets
// between two of them (each message, both ways) and fetch (from the request to the end of the body). The client end
// names its connection in a request header; a socket without it (a browser, a tool in real time) is not tracked, and
// what it sends just wakes the receiver.
import { type ConnRef, TO_CLIENT, TO_SERVER } from './lockstep';
import type { LockstepSource } from './lockstep-source';
import { native } from './native';

const CONN_HEADER = 'x-clock-conn';
/** A fetch holds the clock at most this long in real time: an answer may itself wait for game time. */
const FETCH_HOLD_MS = 2_000;

const parseRef = (header: string | null): ConnRef | null => {
    const m = /^(\d+)\.(\d+)$/.exec(header ?? '');
    return m ? { index: Number(m[1]), gen: Number(m[2]) } : null;
};

const isLocal = (url: string | URL): boolean => /^wss?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(`${url}/`);

type SocketOptions = { headers?: Record<string, string>; protocols?: string | string[] };

function trackedWebSocket(source: LockstepSource): typeof WebSocket {
    const { clock } = source;
    const Real = native.WebSocket as unknown as new (url: string | URL, options?: SocketOptions) => WebSocket;
    class ClockWebSocket extends Real {
        private readonly conn: ConnRef | null;

        constructor(url: string | URL, options?: string | string[] | SocketOptions) {
            const plain = typeof options === 'string' || Array.isArray(options);
            const protocols = plain ? options : options?.protocols;
            source.touched();
            // An address super() throws on must not count as opening for ever.
            const local = isLocal(url) && URL.canParse(url);
            const conn = local ? clock.connect() : null;
            if (local && !conn) console.error(`[clock] no room for another connection: time does not wait for ${url}`);
            super(url, {
                ...(plain ? {} : options),
                ...(protocols !== undefined && { protocols: Array.isArray(protocols) ? protocols : [protocols] }),
                headers: {
                    ...(plain ? {} : options?.headers),
                    ...(conn && { [CONN_HEADER]: `${conn.index}.${conn.gen}` }),
                },
            });
            this.conn = conn;
            // Added first, so they run before the owner's handlers.
            this.addEventListener('open', () => {
                source.touched();
                if (conn) clock.opened(conn);
            });
            this.addEventListener('message', () => {
                source.touched();
                if (conn) clock.received(conn, TO_CLIENT);
            });
            for (const end of ['close', 'error'] as const) {
                this.addEventListener(end, () => {
                    source.touched();
                    if (conn) clock.closed(conn, 'client');
                });
            }
        }

        override send(data: Parameters<WebSocket['send']>[0]): void {
            source.touched();
            // A send on a socket that is not open throws or is dropped: nothing to count.
            const counted =
                this.conn && this.readyState === native.WebSocket.OPEN && clock.sending(this.conn, TO_SERVER);
            try {
                super.send(data);
            } catch (e) {
                if (counted) clock.received(this.conn!, TO_SERVER);
                throw e;
            }
        }

        override close(code?: number, reason?: string): void {
            // Bun fires no close event for a socket closed while connecting: it must not count as opening for ever.
            if (this.conn && this.readyState === native.WebSocket.CONNECTING) clock.closed(this.conn, 'client');
            source.touched();
            super.close(code, reason);
        }
    }
    return ClockWebSocket as unknown as typeof WebSocket;
}

/** The part of Bun's ServerWebSocket this file wraps. */
type ServerSocket = Record<'send' | 'sendText' | 'sendBinary', (data: never, compress?: boolean) => number>;
type Handlers = Record<string, ((ws: ServerSocket, ...rest: unknown[]) => unknown) | undefined>;
type ServeOptions = { fetch?: (...args: unknown[]) => unknown; websocket?: Handlers };
type Upgrade = (req: Request, options?: unknown) => boolean;

function trackedServe(source: LockstepSource): typeof Bun.serve {
    const { clock } = source;
    const conns = new WeakMap<ServerSocket, ConnRef>();
    /** The connection being upgraded: Bun calls `open` inside `upgrade`. */
    let upgrading: ConnRef | null = null;
    let wrapped = false;

    /** Counts what the server sends, on the prototype all its sockets share. */
    const wrapSends = (ws: ServerSocket) => {
        if (wrapped) return;
        wrapped = true;
        const proto = Object.getPrototypeOf(ws) as ServerSocket;
        for (const name of ['send', 'sendText', 'sendBinary'] as const) {
            const real = proto[name];
            proto[name] = function (this: ServerSocket, data: never, compress?: boolean) {
                source.touched();
                const conn = conns.get(this);
                const counted = conn && clock.sending(conn, TO_CLIENT);
                const sent = real.call(this, data, compress);
                // 0: dropped, the socket is closing. -1 (backpressure) is queued and will arrive.
                if (counted && sent === 0) clock.received(conn, TO_CLIENT);
                return sent;
            };
        }
    };

    return ((options: ServeOptions) => {
        const { fetch, websocket } = options;
        const server = native.serve({
            ...options,
            ...(fetch && {
                fetch(this: unknown, ...args: unknown[]) {
                    source.touched();
                    return fetch.apply(this, args);
                },
            }),
            ...(websocket && {
                websocket: {
                    ...websocket,
                    open(ws: ServerSocket) {
                        source.touched();
                        wrapSends(ws);
                        if (upgrading && clock.accept(upgrading)) conns.set(ws, upgrading);
                        upgrading = null;
                        return websocket.open?.(ws);
                    },
                    message(ws: ServerSocket, ...rest: unknown[]) {
                        source.touched();
                        const conn = conns.get(ws);
                        if (conn) clock.received(conn, TO_SERVER);
                        return websocket.message?.(ws, ...rest);
                    },
                    close(ws: ServerSocket, ...rest: unknown[]) {
                        source.touched();
                        const conn = conns.get(ws);
                        if (conn) clock.closed(conn, 'server');
                        return websocket.close?.(ws, ...rest);
                    },
                },
            }),
        } as never) as unknown as { upgrade: Upgrade };
        const upgrade = server.upgrade.bind(server);
        server.upgrade = (req, upgradeOptions) => {
            upgrading = parseRef(req.headers.get(CONN_HEADER));
            try {
                return upgrade(req, upgradeOptions);
            } finally {
                upgrading = null;
            }
        };
        return server;
    }) as unknown as typeof Bun.serve;
}

function trackedFetch(source: LockstepSource): typeof fetch {
    const { clock } = source;
    const held = async <T>(url: unknown, work: () => Promise<T>): Promise<T> => {
        source.touched();
        clock.hold();
        let holding = true;
        const letGo = () => {
            if (!holding) return;
            holding = false;
            source.touched();
            clock.unhold();
        };
        const timer = native.setTimeout(() => {
            console.error(`[clock] a request took over ${FETCH_HOLD_MS / 1000} s, time goes on without it: ${url}`);
            letGo();
        }, FETCH_HOLD_MS);
        try {
            return await work();
        } finally {
            native.clearTimeout(timer);
            letGo();
        }
    };
    const wrapped = async (...args: Parameters<typeof fetch>): Promise<Response> => {
        const url = args[0] instanceof Request ? args[0].url : args[0];
        const res = await held(url, () => native.fetch(...args));
        for (const body of ['json', 'text', 'arrayBuffer', 'bytes', 'blob'] as const) {
            const read = (res as unknown as Record<string, () => Promise<unknown>>)[body]!.bind(res);
            Object.defineProperty(res, body, { value: () => held(url, read), configurable: true });
        }
        return res;
    };
    return Object.assign(wrapped, { preconnect: native.fetch.preconnect }) as typeof fetch;
}

export function trackNetwork(source: LockstepSource): void {
    globalThis.WebSocket = trackedWebSocket(source);
    (Bun as { serve: typeof Bun.serve }).serve = trackedServe(source);
    globalThis.fetch = trackedFetch(source);
}
