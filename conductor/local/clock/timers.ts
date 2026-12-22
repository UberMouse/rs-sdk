// Timers on a virtual clock: the queue, and the setTimeout/setInterval that fill it. Nothing here knows how time
// advances: a TimeSource (lockstep-source.ts) reads the queue and runs what is due.

interface Timer {
    /** Virtual ms at which it is due. */
    at: number;
    /** Creation order: two timers due together run in it. */
    readonly seq: number;
    readonly run: () => void;
    /** Position in the heap, -1 when not in it. */
    index: number;
    ref: boolean;
}

/** A binary heap by (at, seq), with removal by handle: a client sets and clears a timer per action. */
export class TimerQueue {
    private readonly heap: Timer[] = [];
    private seq = 0;
    /** Queued timers that keep the process alive. */
    refs = 0;

    add(at: number, run: () => void, ref = true): Timer {
        const t: Timer = { at, seq: this.seq++, run, index: -1, ref };
        this.push(t);
        return t;
    }

    remove(t: Timer): void {
        const i = t.index;
        if (i < 0) return;
        t.index = -1;
        if (t.ref) this.refs--;
        const last = this.heap.pop()!;
        if (last === t) return;
        this.heap[i] = last;
        last.index = i;
        this.up(i);
        this.down(last.index);
    }

    /** When the next timer is due; Infinity for none. */
    next(): number {
        return this.heap[0]?.at ?? Infinity;
    }

    /** Takes the next timer if it is due at `now`. */
    take(now: number): Timer | null {
        const t = this.heap[0];
        if (!t || t.at > now) return null;
        this.remove(t);
        return t;
    }

    setRef(t: Timer, ref: boolean): void {
        if (t.ref !== ref && t.index >= 0) this.refs += ref ? 1 : -1;
        t.ref = ref;
    }

    private push(t: Timer): void {
        t.index = this.heap.length;
        this.heap.push(t);
        if (t.ref) this.refs++;
        this.up(t.index);
    }

    private before(a: Timer, b: Timer): boolean {
        return a.at < b.at || (a.at === b.at && a.seq < b.seq);
    }

    private swap(i: number, j: number): void {
        const a = this.heap[i]!;
        const b = this.heap[j]!;
        this.heap[i] = b;
        this.heap[j] = a;
        b.index = i;
        a.index = j;
    }

    private up(i: number): void {
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (!this.before(this.heap[i]!, this.heap[parent]!)) return;
            this.swap(i, parent);
            i = parent;
        }
    }

    private down(i: number): void {
        for (;;) {
            let least = i;
            for (const c of [2 * i + 1, 2 * i + 2]) {
                if (c < this.heap.length && this.before(this.heap[c]!, this.heap[least]!)) least = c;
            }
            if (least === i) return;
            this.swap(i, least);
            i = least;
        }
    }
}

/** How a process's virtual time passes. */
export interface TimeSource {
    /** Virtual ms since the epoch, with fractions. */
    now(): number;
    /** Called after the queue changed, and before anything of the process's reaches another. */
    touched(): void;
}

/** Node's rule: a delay under 1 ms, over 2^31-1 or no number is 1 ms. Also what keeps `sleep(0)` polls advancing time. */
export const delayOf = (ms: unknown): number => {
    const n = Number(ms);
    return n >= 1 && n <= 0x7fffffff ? n : 1;
};

/** Handles read as a number (`clearTimeout(+handle)`), and the numbers given out. */
const byNumber = new Map<number, WeakRef<VirtualTimeout>>();
let ids = 1;

/** What the virtual setTimeout and setInterval return: the members of Node's Timeout that code here and its libraries use. */
class VirtualTimeout {
    private timer: Timer;
    private readonly id = ids++;

    constructor(
        private readonly queue: TimerQueue,
        private readonly source: TimeSource,
        private readonly fn: () => void,
        private readonly ms: number,
        private readonly repeat: boolean,
    ) {
        this.timer = this.arm(true);
    }

    private arm(ref: boolean): Timer {
        const t = this.queue.add(this.source.now() + this.ms, () => this.fire(), ref);
        this.source.touched();
        return t;
    }

    private fire(): void {
        // Re-armed first, so the callback can clear it, and one that throws does not end the interval.
        if (this.repeat) this.timer = this.arm(this.timer.ref);
        this.fn();
    }

    close(): this {
        this.queue.remove(this.timer);
        return this;
    }

    ref(): this {
        this.queue.setRef(this.timer, true);
        return this;
    }

    unref(): this {
        this.queue.setRef(this.timer, false);
        return this;
    }

    hasRef(): boolean {
        return this.timer.ref;
    }

    refresh(): this {
        const { ref } = this.timer;
        this.queue.remove(this.timer);
        this.timer = this.arm(ref);
        return this;
    }

    [Symbol.toPrimitive](): number {
        byNumber.set(this.id, new WeakRef(this));
        return this.id;
    }

    [Symbol.dispose](): void {
        this.close();
    }
}

interface VirtualTimers {
    setTimeout(fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]): VirtualTimeout;
    setInterval(fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]): VirtualTimeout;
    clear(handle: unknown): void;
    sleep(until: number | Date | undefined): Promise<void>;
}

export function virtualTimers(queue: TimerQueue, source: TimeSource): VirtualTimers {
    const make = (repeat: boolean) => {
        return (fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) =>
            new VirtualTimeout(queue, source, args.length ? () => fn(...args) : fn, delayOf(ms), repeat);
    };
    return {
        setTimeout: make(false),
        setInterval: make(true),
        clear(handle) {
            if (handle instanceof VirtualTimeout) handle.close();
            else if (handle !== null && handle !== undefined) {
                byNumber.get(Number(handle))?.deref()?.close();
                byNumber.delete(Number(handle));
            }
        },
        sleep(until) {
            const ms = until instanceof Date ? until.getTime() - source.now() : until;
            return new Promise<void>(resolve => void make(false)(() => resolve(), ms));
        },
    };
}
