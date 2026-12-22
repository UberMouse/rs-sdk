// Keeps a prayer flick whole. The controller sends each click and waits for its reply, and the runner runs one a pass
// (20 ms), so an off and its on leave in different websocket messages: the engine reads what has arrived when its tick
// starts, and a tick that starts between the two leaves the prayer off for that tick. While a prayer clicked off is
// not back on, the output is held; both then leave in one message and are read in one tick, this one or the next, unless
// that tick's limit of 5 user events (a prayer click is one) cuts between them.

import type { BotAction } from '#/bot/types.js';

/** The longest hold: an off meant to stay off, or a controller that stalls, goes out after it. */
export const PRAYER_PAIR_HOLD_MS = 150;

export class PrayerPairHold {
    /** Prayers clicked off and not clicked again; kept past the hold, so that a late on is not taken for an off. */
    private readonly off = new Set<number>();
    private until = 0;

    constructor(private readonly now: () => number = Date.now) {}

    /** Note an action about to be written. `active`: the prayer is on as the client last heard from the server. */
    onAction(action: BotAction, active: (prayerIndex: number) => boolean): void {
        if (action.type !== 'togglePrayer') {
            // Nothing else may wait behind an off that has no on yet.
            this.until = 0;
            return;
        }
        if (this.off.delete(action.prayerIndex) || !active(action.prayerIndex)) {
            return;
        }
        if (!this.holding) {
            this.off.clear();
            this.until = this.now() + PRAYER_PAIR_HOLD_MS;
        }
        this.off.add(action.prayerIndex);
    }

    /** Whether the output is to stay in the buffer. */
    get holding(): boolean {
        return this.off.size > 0 && this.now() < this.until;
    }
}
