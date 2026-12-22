// One virtual clock for several processes (engine, gateway, clients, runs), in memory they share. Virtual time stands
// still while any of them has work, and jumps to the next timer of any of them once none has: so however slow the
// computer, no process is ever late, and nothing waits for real time.
//
// "None has work" is counted, never guessed. A process is busy from the moment something wakes it until its event loop
// has drained; a message in flight on a tracked connection is work too, counted before it is sent and taken off by the
// receiver after it marked itself busy. The process whose release leaves no work moves the clock itself and wakes the
// owner of the next timer. There is no server to ask: a process whose own timers come next (the client's 20 ms loop)
// just goes on.
//
// The shared memory is a file mapped by every process (preload.ts); this class only needs the buffer, so tests run
// several "processes" over one.

const CLOCK_VERSION = 1;
const MAX_PROCS = 16;
const MAX_CONNS = 64;

/**
 * What a process is to the clock. Time passes only while a `run` or a `tool` is there, so a bot nobody drives stands in
 * a world that stands still: between two runs, and after a run was killed. A `tool` (load.ts, waiting for a logout) is
 * a process in real time that only wants the clock to go.
 */
export const ROLES = ['engine', 'gateway', 'client', 'run', 'tool'] as const;
export type Role = (typeof ROLES)[number];

/** The two directions of a tracked connection. */
export const TO_SERVER = 0;
export const TO_CLIENT = 1;
type Direction = typeof TO_SERVER | typeof TO_CLIENT;

// Layout: Float64 cells, then Int32 cells.
const F_NOW = 0; // virtual ms since the epoch
const F_SPEED = 1; // most virtual ms per real ms while a run is on; 0: no limit
const F_TOOL_SPEED = 2; // the same with only a tool there
const F_PACE_REAL = 3; // the real time `now` was due at, which a speed limit counts from
const F_MOVED = 4; // the real time the clock last moved
const F_NEXT = 8; // per process: its next timer
const F_CELLS = F_NEXT + MAX_PROCS;
const I_BASE = F_CELLS * 2;
const I_VERSION = I_BASE;
const I_LOCK = I_BASE + 1; // the pid that holds the lock
const I_PROCS = I_BASE + 8;
const P_CELLS = 8;
const P_PID = 0;
const P_PORT = 1;
const P_BUSY = 2;
const P_HOLDS = 3;
const P_ROLE = 4;
const I_CONNS = I_PROCS + MAX_PROCS * P_CELLS;
const C_CELLS = 8;
const C_GEN = 0; // 0: free
const C_INFLIGHT = 1; // two cells, by Direction
const C_OWNER = 3; // two cells: process index + 1 of the client, of the server; 0 once that end has closed
const C_OPENING = 5;
const I_CELLS = I_CONNS + MAX_CONNS * C_CELLS;
export const CLOCK_BYTES = I_CELLS * 4;

const CLIENT_END = 0;
const SERVER_END = 1;
/** How far behind its speed limit the clock may be and still catch up, in real ms. */
const PACE_DEBT_MS = 50;

/** A tracked connection as both its ends name it. The generation makes a reused cell a different connection. */
export interface ConnRef {
    index: number;
    gen: number;
}

export interface ClockLimits {
    /** Most virtual ms per real ms while a run is on; Infinity for none. */
    speed: number;
    /** The same while there is only a tool. */
    toolSpeed: number;
}

export interface Host {
    /** Is the process alive? */
    alive(pid: number): boolean;
    /** Wakes the process listening on `port`: it must call `granted()`. */
    wake(port: number): void;
    /** Real ms, the same in every process. */
    realNow(): number;
    /** Gives up the CPU for a moment while another process holds the lock. */
    yield?(): void;
}

/** What `release` asks of its process. */
export type Next =
    /** Nothing: another process goes on, or everybody waits for a message. */
    | { kind: 'rest' }
    /** Its own timers are due: run them and release again. */
    | { kind: 'run' }
    /** The speed limit: still busy, release again after `ms` real ms. */
    | { kind: 'pace'; ms: number };

const views = (buffer: ArrayBufferLike, offset = 0) => ({
    f: new Float64Array(buffer, offset, F_CELLS),
    i: new Int32Array(buffer, offset, I_CELLS),
});

/** Writes a fresh clock at virtual time `now`. */
export function initClock(buffer: ArrayBufferLike, now: number, limits: ClockLimits, offset = 0): void {
    const { f, i } = views(buffer, offset);
    f.fill(0);
    i.fill(0);
    f[F_NOW] = now;
    f.fill(Infinity, F_NEXT, F_NEXT + MAX_PROCS);
    f[F_SPEED] = Number.isFinite(limits.speed) ? limits.speed : 0;
    f[F_TOOL_SPEED] = Number.isFinite(limits.toolSpeed) ? limits.toolSpeed : 0;
    Atomics.store(i, I_VERSION, CLOCK_VERSION);
}

/** What wants time to pass: a run before a tool. */
function wantedBy(i: Int32Array): 'run' | 'tool' | null {
    let tool = false;
    for (let at = I_PROCS; at < I_CONNS; at += P_CELLS) {
        if (!i[at + P_PID]) continue;
        const role = ROLES[i[at + P_ROLE]!];
        if (role === 'run') return 'run';
        tool ||= role === 'tool';
    }
    return tool ? 'tool' : null;
}

function blockersOf(i: Int32Array): string[] {
    const out: string[] = [];
    if (!wantedBy(i)) return out;
    const who = (at: number) => `${ROLES[i[at + P_ROLE]!]} (pid ${i[at + P_PID]})`;
    for (let at = I_PROCS; at < I_CONNS; at += P_CELLS) {
        if (!i[at + P_PID]) continue;
        if (i[at + P_BUSY]) out.push(`${who(at)} is working`);
        if (i[at + P_HOLDS]) out.push(`${who(at)} waits for ${i[at + P_HOLDS]} request(s)`);
    }
    for (let c = I_CONNS; c < I_CELLS; c += C_CELLS) {
        const end = (e: number) => (i[c + e] ? who(I_PROCS + (i[c + e]! - 1) * P_CELLS) : 'a closed end');
        const [client, server] = [end(C_OWNER), end(C_OWNER + 1)];
        if (i[c + C_INFLIGHT]) out.push(`${server} has not read ${i[c + C_INFLIGHT]} message(s) from ${client}`);
        if (i[c + C_INFLIGHT + 1])
            out.push(`${client} has not read ${i[c + C_INFLIGHT + 1]} message(s) from ${server}`);
        if (i[c + C_OPENING]) out.push(`${client} is connecting`);
    }
    return out;
}

/** A read-only look at a clock (its status, for tools). */
export function readClock(buffer: ArrayBufferLike, offset = 0) {
    const { f, i } = views(buffer, offset);
    if (Atomics.load(i, I_VERSION) !== CLOCK_VERSION) return null;
    const procs = [];
    for (let p = 0; p < MAX_PROCS; p++) {
        const at = I_PROCS + p * P_CELLS;
        const pid = i[at + P_PID]!;
        if (!pid) continue;
        procs.push({
            pid,
            role: ROLES[i[at + P_ROLE]!]!,
            busy: i[at + P_BUSY] !== 0,
            holds: i[at + P_HOLDS]!,
            next: f[F_NEXT + p]!,
        });
    }
    return {
        now: f[F_NOW]!,
        speed: f[F_SPEED] || Infinity,
        movedAt: f[F_MOVED]!,
        wanted: wantedBy(i),
        blockers: blockersOf(i),
        procs,
    };
}

export class LockstepClock {
    private readonly f: Float64Array;
    private readonly i: Int32Array;
    private readonly index: number;
    private readonly at: number;
    /** This process's own copy of its busy cell: set by itself, or by the process that granted it the turn. */
    private busy = false;

    constructor(
        buffer: ArrayBufferLike,
        private readonly me: { pid: number; port: number; role: Role },
        private readonly host: Host,
        offset = 0,
    ) {
        ({ f: this.f, i: this.i } = views(buffer, offset));
        if (Atomics.load(this.i, I_VERSION) !== CLOCK_VERSION) throw new Error('not a clock of this version');
        this.index = this.locked(() => {
            this.reapDead();
            for (let p = 0; p < MAX_PROCS; p++) {
                const at = I_PROCS + p * P_CELLS;
                if (this.i[at + P_PID]) continue;
                this.i[at + P_PID] = me.pid;
                this.i[at + P_PORT] = me.port;
                this.i[at + P_BUSY] = me.role === 'tool' ? 0 : 1;
                this.i[at + P_HOLDS] = 0;
                this.i[at + P_ROLE] = ROLES.indexOf(me.role);
                this.f[F_NEXT + p] = Infinity;
                return p;
            }
            throw new Error(`the clock has no room for another process (${MAX_PROCS})`);
        });
        this.at = I_PROCS + this.index * P_CELLS;
        this.busy = me.role !== 'tool';
    }

    now(): number {
        return this.f[F_NOW]!;
    }

    isBusy(): boolean {
        return this.busy;
    }

    /** Most virtual ms per real ms while a run is on. */
    speed(): number {
        return this.f[F_SPEED] || Infinity;
    }

    /** Something woke this process that the clock did not (a message, a signal): time stands still until it releases. */
    enter(): void {
        if (this.busy) return;
        this.busy = true;
        this.locked(() => void (this.i[this.at + P_BUSY] = 1));
    }

    /**
     * This process's event loop has drained and its next timer is due at `next`. Moves the clock if nobody else has
     * work, and says what this process does now.
     */
    release(next: number): Next {
        let wake = 0;
        const out = this.locked((): Next => {
            this.f[F_NEXT + this.index] = next;
            if (next <= this.f[F_NOW]!) return { kind: 'run' };
            this.i[this.at + P_BUSY] = 0;
            const move = this.advance();
            if (move.kind === 'pace') {
                this.i[this.at + P_BUSY] = 1;
                return { kind: 'pace', ms: move.ms };
            }
            if (move.kind === 'none') return { kind: 'rest' };
            const port = this.grant(move.index);
            if (move.index === this.index) return { kind: 'run' };
            wake = port;
            return { kind: 'rest' };
        });
        if (out.kind === 'rest') this.busy = false;
        if (wake) this.host.wake(wake);
        return out;
    }

    /** Is this process's turn, given by another, still to be taken? True at a wake, and at a wake that got lost. */
    granted(): boolean {
        if (this.busy || Atomics.load(this.i, this.at + P_BUSY) === 0) return false;
        this.busy = true;
        return true;
    }

    /** Work the event loop does not show (a fetch under way): time stands still until `unhold`. */
    hold(): void {
        this.enter();
        this.locked(() => void this.i[this.at + P_HOLDS]!++);
    }

    unhold(): void {
        this.enter();
        this.locked(() => {
            if (this.i[this.at + P_HOLDS]! > 0) this.i[this.at + P_HOLDS]!--;
        });
    }

    /** The client end of a new connection; it counts as work until `opened`. Null when there is no room: untracked. */
    connect(): ConnRef | null {
        this.enter();
        return this.locked(() => {
            for (let index = 0; index < MAX_CONNS; index++) {
                const c = I_CONNS + index * C_CELLS;
                if (this.i[c + C_OWNER + CLIENT_END] || this.i[c + C_OWNER + SERVER_END]) continue;
                const gen = (this.i[c + C_GEN]! + 1) & 0x3fffffff || 1;
                this.i.fill(0, c, c + C_CELLS);
                this.i[c + C_GEN] = gen;
                this.i[c + C_OWNER + CLIENT_END] = this.index + 1;
                this.i[c + C_OPENING] = 1;
                return { index, gen };
            }
            return null;
        });
    }

    /** The server end took the connection. False for one it does not know (the client gave it up). */
    accept(ref: ConnRef): boolean {
        this.enter();
        return this.withConn(ref, c => {
            this.i[c + C_OWNER + SERVER_END] = this.index + 1;
        });
    }

    /** The client saw its connection open, or fail to. */
    opened(ref: ConnRef): void {
        this.enter();
        this.withConn(ref, c => void (this.i[c + C_OPENING] = 0));
    }

    /** Counts a message about to be sent. False when the other end is gone: then nobody will take it off again. */
    sending(ref: ConnRef, dir: Direction): boolean {
        this.enter();
        let counted = false;
        this.withConn(ref, c => {
            if (!this.i[c + C_OWNER + (dir === TO_SERVER ? SERVER_END : CLIENT_END)]) return;
            this.i[c + C_INFLIGHT + dir]!++;
            counted = true;
        });
        return counted;
    }

    /** Takes a message off: received, or never sent after all. */
    received(ref: ConnRef, dir: Direction): void {
        this.enter();
        this.withConn(ref, c => {
            if (this.i[c + C_INFLIGHT + dir]! > 0) this.i[c + C_INFLIGHT + dir]!--;
        });
    }

    /** This end of the connection is closed: what was on its way to it will never arrive. */
    closed(ref: ConnRef, end: 'client' | 'server'): void {
        this.enter();
        this.withConn(ref, c => this.closeEnd(c, end === 'server' ? SERVER_END : CLIENT_END));
    }

    /**
     * Called now and then in real time by every process: frees what dead ones left behind, and moves the clock if
     * nothing holds it (the one that held it died, or a run or tool has come).
     */
    checkUp(): void {
        let wake = 0;
        this.locked(() => {
            this.reapDead();
            const move = this.advance();
            if (move.kind !== 'none') wake = this.grant(move.index);
        });
        if (wake) this.host.wake(wake);
    }

    /** Who keeps the clock from moving; nobody when no run or tool wants it to. */
    blockers(): string[] {
        return this.locked(() => blockersOf(this.i));
    }

    /** This process ends: the clock goes on without it. */
    leave(): void {
        let wake = 0;
        this.locked(() => {
            this.freeProc(this.index);
            const move = this.advance();
            if (move.kind !== 'none') wake = this.grant(move.index);
        });
        if (wake) this.host.wake(wake);
    }

    // Everything below runs under the lock.

    /** With no work anywhere, moves the clock to the next timer of any process and names its owner. */
    private advance(): { kind: 'none' } | { kind: 'go'; index: number } | { kind: 'pace'; index: number; ms: number } {
        let index = -1;
        let next = Infinity;
        for (let p = 0; p < MAX_PROCS; p++) {
            const at = I_PROCS + p * P_CELLS;
            if (!this.i[at + P_PID]) continue;
            if (this.i[at + P_BUSY] || this.i[at + P_HOLDS]) return { kind: 'none' };
            if (this.f[F_NEXT + p]! < next) {
                next = this.f[F_NEXT + p]!;
                index = p;
            }
        }
        const wanted = wantedBy(this.i);
        if (index < 0 || !wanted) return { kind: 'none' };
        for (let c = I_CONNS; c < I_CELLS; c += C_CELLS) {
            if (this.i[c + C_INFLIGHT] || this.i[c + C_INFLIGHT + 1] || this.i[c + C_OPENING]) return { kind: 'none' };
        }
        const now = this.f[F_NOW]!;
        const real = this.host.realNow();
        const limit = this.f[wanted === 'run' ? F_SPEED : F_TOOL_SPEED]!;
        // The computer's clock was set back.
        if (this.f[F_PACE_REAL]! > real) this.f[F_PACE_REAL] = real;
        const due = limit ? this.f[F_PACE_REAL]! + Math.max(0, next - now) / limit : real;
        if (due > real) return { kind: 'pace', index, ms: due - real };
        // A late step is made up for by the next ones, up to PACE_DEBT_MS.
        this.f[F_PACE_REAL] = Math.max(due, real - PACE_DEBT_MS);
        this.f[F_MOVED] = real;
        if (next > now) this.f[F_NOW] = next;
        return { kind: 'go', index };
    }

    /**
     * Makes a process busy on its behalf: its turn. Returns the port to wake it at. One that finds its timers not yet
     * due (the turn came from a clock under its speed limit) paces the clock itself.
     */
    private grant(index: number): number {
        this.i[I_PROCS + index * P_CELLS + P_BUSY] = 1;
        return this.i[I_PROCS + index * P_CELLS + P_PORT]!;
    }

    private closeEnd(c: number, end: typeof CLIENT_END | typeof SERVER_END): void {
        this.i[c + C_OWNER + end] = 0;
        this.i[c + C_INFLIGHT + (end === SERVER_END ? TO_SERVER : TO_CLIENT)] = 0;
        if (end === CLIENT_END) this.i[c + C_OPENING] = 0;
    }

    private freeProc(index: number): void {
        const at = I_PROCS + index * P_CELLS;
        this.i.fill(0, at, at + P_CELLS);
        this.f[F_NEXT + index] = Infinity;
        for (let c = I_CONNS; c < I_CELLS; c += C_CELLS) {
            for (const end of [CLIENT_END, SERVER_END] as const) {
                if (this.i[c + C_OWNER + end] === index + 1) this.closeEnd(c, end);
            }
        }
    }

    private reapDead(): void {
        for (let p = 0; p < MAX_PROCS; p++) {
            const pid = this.i[I_PROCS + p * P_CELLS + P_PID]!;
            if (!pid || this.host.alive(pid)) continue;
            this.freeProc(p);
        }
    }

    private withConn(ref: ConnRef, act: (cell: number) => void): boolean {
        return this.locked(() => {
            const c = I_CONNS + ref.index * C_CELLS;
            if (this.i[c + C_GEN] !== ref.gen) return false;
            act(c);
            return true;
        });
    }

    private locked<T>(act: () => T): T {
        for (let spin = 0; ; spin++) {
            const holder = Atomics.compareExchange(this.i, I_LOCK, 0, this.me.pid);
            if (holder === 0) break;
            // Critical sections take microseconds: a holder still there after this long was descheduled, or killed in one.
            if (spin % 1000 === 999) {
                if (!this.host.alive(holder)) Atomics.compareExchange(this.i, I_LOCK, holder, 0);
                else this.host.yield?.();
            }
        }
        try {
            return act();
        } finally {
            Atomics.store(this.i, I_LOCK, 0);
        }
    }
}
