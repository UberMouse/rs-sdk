// The line to a server far away, in front of a local instance: the lite client connects here instead of to the engine.
// Only our own side is touched. Every chunk is held for its share of the round trip, in order as TCP delivers.
//
//   bun conductor/local/line-relay.ts --to <engine web port> [--port 29888] [--rtt 235] [--server 75] [--spread 1] [--log <file>]
//
// --server: the time from the start of the far server's tick to the last of its output, 75 ms on 2026-12-23. A local engine
// is through in a few ms, so the output is held for it. --spread: scales LATE_MS, how late the states of the public server came.
// The log, times in ms: `T <tick output leaves the engine> <released to the client>` and
// `C <left the client> <reached the engine> <bytes>`.
// Measured with it: conductor/docs/tick-transfer.md, "The public server's line".
// --silence <file>: while that file exists nothing gets through, either way, and no connection closes; it goes through after, late,
// as TCP would send it again. With `old` in the file only the connections there are now fall silent, and stay so for good (a
// router that forgot them), while new ones work. The log then has `S on|old|off <time>`.
// Point a worker at it with SERVER=localhost:<port> in its bot.env (GATEWAY_URL stays the instance's own).
import { appendFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { Socket } from 'bun';

/** Lateness of 11,228 ticks against the median of the 121 around each, public server 2026-12-23: [share of ticks, ms]. */
const LATE_MS: readonly (readonly [number, number])[] = [
    [0, -57],
    [0.01, -32],
    [0.05, -23],
    [0.1, -18],
    [0.25, -11],
    [0.5, -1],
    [0.75, 20],
    [0.9, 45],
    [0.95, 72],
    [0.98, 99],
    [0.99, 125],
    [0.999, 170],
    [1, 282],
];
/** A chunk this long after the last one opens a new tick's output. */
const TICK_SILENCE_MS = 150;

const { values } = parseArgs({
    options: {
        to: { type: 'string' },
        port: { type: 'string', default: '29888' },
        rtt: { type: 'string', default: '235' },
        server: { type: 'string', default: '75' },
        spread: { type: 'string', default: '1' },
        log: { type: 'string' },
        silence: { type: 'string' },
    },
});
if (!values.to) throw new Error('--to <engine web port> is missing');
const [to, port, rtt, server, spread] = [values.to, values.port, values.rtt, values.server, values.spread].map(
    Number,
) as [number, number, number, number, number];

const note = (line: string) => values.log && appendFileSync(values.log, `${line}\n`);

function lateness(): number {
    const q = Math.random();
    const i = Math.max(
        1,
        LATE_MS.findIndex(([share]) => q <= share),
    );
    const [[q0, a], [q1, b]] = [LATE_MS[i - 1]!, LATE_MS[i]!];
    return spread * (a + ((b - a) * (q - q0)) / (q1 - q0));
}

let silent = false;
/** The connections opened up to this one never speak again. */
let deadUpTo = 0;
let opened = 0;
const lanes = new Set<Lane>();
if (values.silence) {
    const file = values.silence;
    let was = '';
    setInterval(() => {
        let is: string;
        try {
            is = readFileSync(file, 'utf8').trim() === 'old' ? 'old' : 'on';
        } catch {
            is = 'off';
        }
        if (is === (was || 'off')) return;
        was = is;
        silent = is === 'on';
        if (is === 'old') deadUpTo = opened;
        note(`S ${is} ${Date.now()}`);
        if (!silent) for (const lane of lanes) lane.flush();
    }, 20);
}

/** One direction of one connection: what is written into `socket` arrives after its hold, never before what came earlier. */
class Lane {
    private last = 0;
    private readonly held: Buffer[] = [];
    private readonly unsent: Buffer[] = [];
    socket?: Socket<unknown>;

    constructor(private readonly link: number) {
        lanes.add(this);
    }

    private get quiet(): boolean {
        return silent || this.link <= deadUpTo;
    }

    put(chunk: Buffer, holdMs: number): number {
        const now = Date.now();
        this.last = Math.max(this.last, now + holdMs);
        const at = this.last;
        this.held.push(chunk);
        // Of two timers due in the same ms the later one can fire first, so each lets the oldest chunk go, not its own.
        setTimeout(() => {
            this.unsent.push(this.held.shift()!);
            this.flush();
        }, at - now);
        return at;
    }

    flush(): void {
        while (this.socket && this.unsent.length > 0 && !this.quiet) {
            const head = this.unsent[0]!;
            const n = this.socket.write(head);
            if (n < 0) return;
            if (n < head.length) {
                this.unsent[0] = head.subarray(n);
                return;
            }
            this.unsent.shift();
        }
    }

    endAfter(): void {
        setTimeout(
            () => {
                // the other end hears nothing of a close either
                if (this.quiet) return void setTimeout(() => this.endAfter(), 100);
                lanes.delete(this);
                this.socket?.end();
            },
            Math.max(0, this.last - Date.now()) + 20,
        );
    }
}

interface Link {
    up: Lane;
    down: Lane;
}

Bun.listen<Link>({
    hostname: '127.0.0.1',
    port,
    socket: {
        open(client) {
            const id = ++opened;
            const link: Link = { up: new Lane(id), down: new Lane(id) };
            client.data = link;
            link.down.socket = client as Socket<unknown>;
            let lastOut = 0;
            let late = 0;
            Bun.connect({
                hostname: 'localhost',
                port: to,
                socket: {
                    open(engine) {
                        link.up.socket = engine as Socket<unknown>;
                        link.up.flush();
                    },
                    data(_, chunk) {
                        const now = Date.now();
                        const opens = now - lastOut > TICK_SILENCE_MS;
                        if (opens) late = lateness();
                        lastOut = now;
                        const at = link.down.put(Buffer.from(chunk), Math.max(0, server + rtt / 2 + late));
                        if (opens) note(`T ${now} ${Math.round(at)}`);
                    },
                    drain: () => link.up.flush(),
                    close: () => link.down.endAfter(),
                    error: () => link.down.endAfter(),
                },
            }).catch(() => client.end());
        },
        data(client, chunk) {
            const at = client.data.up.put(Buffer.from(chunk), rtt / 2);
            note(`C ${Date.now()} ${Math.round(at)} ${chunk.length}`);
        },
        drain: client => client.data.down.flush(),
        close: client => client.data.up.endAfter(),
    },
});
console.log(`line :${port} -> :${to}: ${rtt} ms there and back, ${server} ms of server work, spread x${spread}`);
