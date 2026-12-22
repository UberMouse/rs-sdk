// One process of clock-processes.test.ts, run with the clock's preload: a small engine and client that are slow in real
// time, at random, wherever they can be.
const [role, port, ticks] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
const cell = new Int32Array(new SharedArrayBuffer(4));
/** Real time spent working: virtual time must not see it. */
const work = () => void Atomics.wait(cell, 0, 0, Math.random() * 6);

if (role === 'engine') {
    const started = Date.now();
    const replies: number[] = [];
    const tickAt: number[] = [];
    const sockets = new Set<Bun.ServerWebSocket<unknown>>();
    Bun.serve({
        port,
        fetch: (req, server) => (server.upgrade(req) ? undefined : new Response('ok')),
        websocket: {
            open: ws => void sockets.add(ws),
            message(_, m) {
                work();
                replies.push(Date.now() - tickAt[Number(m)]!);
            },
            close: ws => void sockets.delete(ws),
        },
    });
    let tick = 0;
    const cycle = () => {
        work();
        if (sockets.size > 0) {
            tickAt[++tick] = Date.now();
            for (const ws of sockets) ws.send(String(tick));
        }
        if (tick < ticks) setTimeout(cycle, 400);
        else
            setTimeout(() => {
                console.log(JSON.stringify({ replies, virtualMs: Date.now() - started }));
                process.exit(0);
            }, 200);
    };
    setTimeout(cycle, 400);
} else {
    // Like the lite client: reads its socket on a 20 ms loop, never in the message handler.
    const inbox: string[] = [];
    const ws = new WebSocket(`ws://localhost:${port}`);
    ws.addEventListener('message', e => void inbox.push(String(e.data)));
    ws.addEventListener('close', () => process.exit(0));
    setInterval(() => {
        if (inbox.length === 0) return;
        work();
        for (const m of inbox.splice(0)) ws.send(m);
    }, 20);
}
