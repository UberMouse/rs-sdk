// conductor/local/line-relay.ts as a process between a server and a client: what the server sent arrives whole and in order.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { resolve } from 'node:path';

const RELAY = resolve(import.meta.dir, '../../local/line-relay.ts');
const CHUNKS = 400;

/** One number a line, a tick's worth at a time: with a high `--spread` a late tick and the one after it fall due together. */
const server = Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
        async open(socket) {
            for (let i = 0; i < CHUNKS; i++) {
                socket.write(`${i}\n`);
                // Now and then the silence that opens a new tick, with a lateness of its own.
                await Bun.sleep(i % 8 === 0 ? 160 : 3);
            }
            socket.end('end\n');
        },
        data() {},
    },
});
const freePort = () => {
    const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
    const { port } = probe;
    probe.stop(true);
    return port;
};
const port = freePort();
let relay: Bun.Subprocess<'ignore', 'pipe', 'inherit'>;

beforeAll(async () => {
    const args = ['--to', `${server.port}`, '--port', `${port}`, '--rtt', '100', '--server', '400', '--spread', '4'];
    relay = Bun.spawn(['bun', RELAY, ...args], { stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' });
    // It says so once it listens.
    await relay.stdout.getReader().read();
});
afterAll(() => {
    relay.kill();
    server.stop(true);
});

test('no chunk overtakes an earlier one', async () => {
    let got = '';
    await new Promise<void>(done => {
        void Bun.connect({
            hostname: '127.0.0.1',
            port,
            socket: {
                data: (_, chunk) => {
                    got += chunk.toString();
                    if (got.includes('end')) done();
                },
                close: () => done(),
            },
        });
    });
    const sent = Array.from({ length: CHUNKS }, (_, i) => `${i}`);
    expect(got.trim().split('\n')).toEqual([...sent, 'end']);
}, 30_000);
