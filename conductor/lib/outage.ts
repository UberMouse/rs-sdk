// After its connection to the gateway comes back the SDK still holds the state from before, up to a minute old, and wakes
// what waited to send at once. Nothing may be sent on that state: a take could get what another player's drop has become
// meanwhile, a prayer click is a toggle. `outageOf` says whether a bot's newest state is such a one, and waits it out.
import type { BotSDK } from '../../sdk/index';

export class Outage {
    /** The tick of the state held when the connection went, null while none is out. */
    private heldTick: number | null = null;
    private readonly waiting = new Set<() => void>();

    constructor(private readonly sdk: BotSDK) {
        const begin = () => (this.heldTick ??= sdk.getState()?.tick ?? -1);
        if (sdk.getConnectionState() === 'reconnecting') begin();
        sdk.onConnectionStateChange(c => {
            if (c === 'reconnecting') begin();
            // for good: the SDK's own send says so
            else if (c === 'disconnected') this.end();
        });
        sdk.onStateUpdate(s => {
            // the gateway's first word can be the very state held before
            if (s.tick !== this.heldTick) this.end();
        });
    }

    get on(): boolean {
        return this.heldTick !== null;
    }

    /** Resolves when it is over, or after `ms`. */
    over(ms: number): Promise<void> {
        if (!this.on) return Promise.resolve();
        return new Promise(resolve => {
            const done = () => {
                clearTimeout(timer);
                this.waiting.delete(done);
                resolve();
            };
            const timer = setTimeout(done, ms);
            this.waiting.add(done);
        });
    }

    private end(): void {
        this.heldTick = null;
        for (const done of this.waiting) done();
    }
}

const outages = new WeakMap<BotSDK, Outage>();
/** One per SDK, listening for as long as the process lives: an outage between two runs counts too. */
export const outageOf = (sdk: BotSDK): Outage => {
    let o = outages.get(sdk);
    if (!o) outages.set(sdk, (o = new Outage(sdk)));
    return o;
};
