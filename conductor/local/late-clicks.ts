// `--preload` for a lite client whose clicks reach the server a tick late now and then, as over the public server's line.
// tools/lib/client.ts adds it when LATE_CLICKS is set; without that nothing here runs.
//
//   LATE_CLICKS=share:0.19[:seed] bun conductor/tools/load.ts <worker> <save> --client --instance <n>
//   LATE_CLICKS=line:0.19[:seed]  ...
//
// The client answers a click at once, as it does over any line: only what it writes to the game server is held, all that
// is written in a tick together and in order, as TCP delivers it. What is held goes out when the next tick's output comes
// in: the server has read that tick's input by then, so the click counts one tick later.
// `share`: that share of the ticks with a click is late. `line`: the same share for a click sent as the state arrives,
// and more the later in the tick it is sent, by how late the public server's states came (LATE_MS).
// What is sent in the middle of a tick (Driver.midTick) has time to spare on that line and is never late.
// Each click message is a line in LATE_LOG: `<ms since the tick> <bytes> <held 0|1>`; the client's log ends with the sums.
import { appendFileSync } from 'node:fs';

/** Lateness of the public server's ticks against the median around them, 2026-12-23: [share of ticks, ms]. */
export const LATE_MS: readonly (readonly [number, number])[] = [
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
/** The lateness that `q` of the ticks do not go over. */
export function lateness(q: number): number {
    const i = Math.max(
        1,
        LATE_MS.findIndex(([share]) => q <= share),
    );
    const [q0, a] = LATE_MS[i - 1]!;
    const [q1, b] = LATE_MS[i]!;
    return a + ((b - a) * (q - q0)) / (q1 - q0);
}

/** A message this long after the last one opens a new tick's output. */
const TICK_SILENCE_MS = 150;
/** A click sent this long after the state is one for the middle of the tick. */
const MID_TICK_MS = 150;
/**
 * When the answer to a state leaves, after the client's and the run's 20 ms loops: 40 or 60 ms (1,438 clicks). Measured on
 * the client before it answered on arrival (LITE_ON_ARRIVAL=0): `line` is calibrated for that one. Now it leaves sooner.
 */
const PROMPT_MS = 50;
/** The ticks in a row after which the connection is the game's, not a login's. */
const TICKS_IN = 3;
/** A server that stopped sending: what is held goes out all the same. */
const RELEASE_MS = 1_000;

export interface Late {
    mode: 'share' | 'line';
    share: number;
    seed: number;
}

export function parseLate(spec: string): Late {
    const m = /^(share|line):([\d.]+)(?::(\d+))?$/.exec(spec);
    const share = Number(m?.[2]);
    if (!m || !(share >= 0 && share <= 1)) throw new Error(`LATE_CLICKS=${spec}: share|line:<0..1>[:<seed>]`);
    return { mode: m[1] as Late['mode'], share, seed: Number(m[3] ?? 1) };
}

/** mulberry32: numbers in [0, 1) that a seed repeats. */
export function dice(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), a | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
}

/** The outgoing side of one connection. `out` sends; `now` in ms. */
export class LateLane {
    clicks = 0;
    held = 0;
    private ticks = 0;
    private lastIn = Number.NEGATIVE_INFINITY;
    private tickAt = Number.NEGATIVE_INFINITY;
    /** This tick's draw; null until something is clicked in it. */
    private draw: number | null = null;
    private queue: Uint8Array[] = [];
    private readonly roll: () => number;

    constructor(
        private readonly late: Late,
        private readonly out: (data: Uint8Array) => void,
        private readonly now: () => number,
        private readonly note: (line: string) => void = () => {},
    ) {
        this.roll = dice(late.seed);
    }

    /** Something came from the server. */
    received(): void {
        const now = this.now();
        if (now - this.lastIn > TICK_SILENCE_MS) {
            this.ticks++;
            this.tickAt = now;
            this.draw = null;
            this.release();
        }
        this.lastIn = now;
    }

    send(data: Uint8Array): void {
        const since = this.now() - this.tickAt;
        // a keep-alive is one byte; it keeps its place in the line
        const click = data.length > 1 && this.ticks > TICKS_IN;
        const late = click && this.isLate(since);
        if (click) {
            this.clicks++;
            if (late) this.held++;
            this.note(`${Math.round(since)} ${data.length} ${late ? 1 : 0}`);
        }
        if (late || this.queue.length) this.queue.push(data.slice());
        else this.out(data);
    }

    release(): void {
        for (const data of this.queue.splice(0)) this.out(data);
    }

    get waiting(): boolean {
        return this.queue.length > 0;
    }

    private isLate(since: number): boolean {
        if (since >= MID_TICK_MS || this.late.share === 0) return false;
        this.draw ??= this.roll();
        // one draw a tick: what is sent later in it is late whenever what went before is
        if (this.late.mode === 'share') return this.draw >= 1 - this.late.share;
        return lateness(this.draw) + Math.max(0, since - PROMPT_MS) > lateness(1 - this.late.share);
    }
}

/** WebSocket whose binary sends go through a lane; text (the gateway's) goes straight out. */
function lateWebSocket(late: Late, log: string | undefined): typeof WebSocket {
    const Base = globalThis.WebSocket;
    return class LateWebSocket extends Base {
        private readonly lane = new LateLane(
            late,
            data => this.readyState === Base.OPEN && super.send(data as never),
            Date.now,
            line => log && appendFileSync(log, `${line}\n`),
        );

        constructor(...args: ConstructorParameters<typeof WebSocket>) {
            super(...args);
            this.addEventListener('message', e => {
                if (typeof e.data !== 'string') this.lane.received();
            });
            this.addEventListener('close', () => {
                if (this.lane.clicks)
                    console.log(`[late-clicks] ${this.lane.held} of ${this.lane.clicks} click messages held`);
            });
        }

        override send(data: Parameters<WebSocket['send']>[0]): void {
            if (!(data instanceof Uint8Array)) return super.send(data);
            const waited = this.lane.waiting;
            this.lane.send(data);
            if (!waited && this.lane.waiting) setTimeout(() => this.lane.release(), RELEASE_MS);
        }
    } as typeof WebSocket;
}

if (Bun.isMainThread && process.env.LATE_CLICKS && process.argv.some(a => a.endsWith('lite/runner.ts'))) {
    const late = parseLate(process.env.LATE_CLICKS);
    globalThis.WebSocket = lateWebSocket(late, process.env.LATE_LOG);
    console.log(`[late-clicks] ${late.mode} ${late.share}, seed ${late.seed}: clicks are held on purpose`);
}
