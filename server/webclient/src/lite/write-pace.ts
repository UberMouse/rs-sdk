/**
 * The most messages a client that answers on arrival sends: BURST at once, then one per PACE_MS, which is what the 20 ms
 * poll sent at most. Without it, actions awaited one after another made 133 messages in 400 ms, and the server is not ours.
 */
const BURST = 3;
const PACE_MS = 20;

export class WritePace {
    private left = BURST;
    private at: number;

    constructor(private readonly now: () => number = () => performance.now()) {
        this.at = now();
    }

    /** Whether a message may leave now. */
    get ready(): boolean {
        const now = this.now();
        this.left = Math.min(BURST, this.left + (now - this.at) / PACE_MS);
        this.at = now;
        return this.left >= 1;
    }

    /** Counts a message that leaves; false, and none counted, when it has to stay for a later frame. */
    take(): boolean {
        if (!this.ready) {
            return false;
        }
        this.left--;
        return true;
    }
}
