// A process's side of the lockstep clock (lockstep.ts): runs its virtual timers when the clock gives it the turn, and
// tells the clock when its event loop has drained.
import { LockstepClock } from './lockstep';
import { native, realNow } from './native';
import type { TimerQueue, TimeSource } from './timers';

/** How often a process checks, in real time, for a lost wake-up and for processes that died. */
const CHECK_MS = 500;
/** Real time the clock may stand still before a process says what holds it. */
const STUCK_MS = 10_000;
/** A process busy for this much real time within one step of the clock would have cost game time on a real server. */
const SLOW_STEP_MS = 200;

export class LockstepSource implements TimeSource {
    private settling = false;
    private immediates = 0;
    private stuckAt = { now: -1, since: 0, told: false };
    private readonly check: ReturnType<typeof setInterval>;
    private stepStarted = realNow();
    /** Steps in which this process alone took over SLOW_STEP_MS of real time, and the longest. */
    readonly slow = { steps: 0, longestMs: 0 };

    constructor(
        readonly clock: LockstepClock,
        private readonly queue: TimerQueue,
        private readonly warn: (msg: string) => void,
    ) {
        this.check = native.setInterval(() => this.checkUp(), CHECK_MS);
        this.check.unref();
        this.settle();
    }

    now(): number {
        return this.clock.now();
    }

    touched(): void {
        if (!this.clock.isBusy()) this.stepStarted = realNow();
        this.clock.enter();
        this.settle();
    }

    /** A wake-up from the clock. */
    wake(): void {
        if (!this.clock.granted()) return;
        this.stepStarted = realNow();
        this.settle();
    }

    private readonly queued = new WeakSet<object>();
    /** setImmediate, counted: the event loop has not drained while one is queued. */
    readonly setImmediate = (fn: (...args: unknown[]) => void, ...args: unknown[]) => {
        this.touched();
        this.immediates++;
        const handle = native.setImmediate(() => {
            this.queued.delete(handle);
            this.immediates--;
            fn(...args);
        });
        this.queued.add(handle);
        return handle;
    };

    readonly clearImmediate = (handle: unknown) => {
        if (handle && typeof handle === 'object' && this.queued.delete(handle)) {
            this.immediates--;
            native.clearImmediate(handle as NodeJS.Immediate);
        }
    };

    /** Releases the turn once the event loop has drained: an immediate runs after everything queued before it. */
    private settle(): void {
        if (this.settling) return;
        this.settling = true;
        native.setImmediate(() => this.step());
    }

    private step(): void {
        this.settling = false;
        if (this.queue.refs > 0) this.check.ref();
        else this.check.unref();
        if (this.immediates > 0) return this.settle();
        this.countSlow();
        const next = this.clock.release(this.queue.next());
        if (next.kind === 'rest') return;
        if (next.kind === 'pace') {
            // Shorter than a native timer can time: wait it out a turn of the event loop at a time.
            if (next.ms < 2) return this.settle();
            this.settling = true;
            native.setTimeout(() => {
                this.stepStarted = realNow();
                this.step();
            }, next.ms - 1);
            return;
        }
        this.stepStarted = realNow();
        // First, so a timer that throws does not stop the clock.
        this.settle();
        this.queue.take(this.clock.now())?.run();
    }

    private countSlow(): void {
        const ms = realNow() - this.stepStarted;
        if (ms < SLOW_STEP_MS) return;
        this.slow.steps++;
        this.slow.longestMs = Math.max(this.slow.longestMs, Math.round(ms));
    }

    private checkUp(): void {
        this.wake();
        this.clock.checkUp();
        const now = this.clock.now();
        const real = realNow();
        if (now !== this.stuckAt.now) this.stuckAt = { now, since: real, told: false };
        else if (!this.stuckAt.told && real - this.stuckAt.since > STUCK_MS) {
            const by = this.clock.blockers();
            // Nobody wants it to move (no run): the wait starts over when somebody does.
            if (!by.length) this.stuckAt.since = real;
            else {
                this.warn(`standing still for ${STUCK_MS / 1000} s, held by: ${by.join('; ')}`);
                this.stuckAt.told = true;
            }
        }
    }
}
