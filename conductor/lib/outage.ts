// After its connection to the gateway comes back the SDK still holds the state from before, up to a minute old, and wakes
// what waited to send at once. Nothing may be sent on that state: a take could get what another player's drop has become
// meanwhile, a prayer click is a toggle. `outageOf` says whether a bot's newest state is, or may be, such a one, and waits it out.
import type { BotSDK } from '../../sdk/index';

export class Outage {
    /**
     * The tick of the state held when the connection went, and of the first other one since it last did; null while none is
     * out. That one proves nothing: the gateway's first word is the last state it had of the bot, which can be one later
     * than ours and as old as the outage (it comes once a connection, server/gateway/gateway.ts). The next is new.
     */
    private out: { held: number; first: number | null } | null = null;
    private readonly waiting = new Set<() => void>();

    constructor(private readonly sdk: BotSDK) {
        const begin = () => (this.out = { held: this.out?.held ?? sdk.getState()?.tick ?? -1, first: null });
        if (sdk.getConnectionState() === 'reconnecting') begin();
        sdk.onConnectionStateChange(c => {
            if (c === 'reconnecting') begin();
            // for good: the SDK's own send says so
            else if (c === 'disconnected') this.end();
        });
        sdk.onStateUpdate(s => {
            if (!this.out || s.tick === this.out.held || s.tick === this.out.first) return;
            if (this.out.first === null) this.out.first = s.tick;
            else this.end();
        });
    }

    get on(): boolean {
        return this.out !== null;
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
        this.out = null;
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
