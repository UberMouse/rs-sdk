// The predicates of a route's legs, and the bank opened for those that hang on it: nothing is run, skipped or ended on a guess.
import type { BotWorldState } from '../../sdk/types';
import type { PlanView, Predicate } from './plan';
import type { RouteRecord } from './route-record';
import { BANK_RESUME, type RouteResult, type RouteStatus, type RouteStopKind } from './route-result';
import type { RouteDeps } from './route-run';
import { decide } from './route-view';
import type { RouteWorld } from './route-world';

/** Why the bank stays unread in a run with no way to open it. */
const NO_OPEN = 'this run cannot open it';

const tileOf = (s: BotWorldState) => `${s.player?.worldX},${s.player?.worldZ}`;
/** The kind of stop a run that ended `s` makes. */
export const failKind = (s: RouteStatus): RouteStopKind =>
    s === 'stopped' ? 'cap' : s === 'stuck' ? 'stuck' : 'failed';

export class RouteJudge {
    /** Where the bank was last found out of reach, and why. */
    private unreadAt: string | null;
    private unreadWhy: string | undefined;

    constructor(
        private readonly deps: RouteDeps,
        private readonly world: RouteWorld,
        private readonly record: RouteRecord,
    ) {
        this.unreadWhy = deps.bankUnread;
        this.unreadAt = deps.bankUnread !== undefined ? tileOf(world.first.state) : null;
    }

    /** Why the bank is not read, for what cannot be judged without it. */
    unread(): string {
        return `bank not read (${this.unreadWhy ?? NO_OPEN})`;
    }

    /** Opens the bank while the record is null, unless from the tile it was refused on; a RouteResult stops the route. */
    readonly openBank = async (leg: string): Promise<RouteResult | null> => {
        const { deps, world, record } = this;
        if (world.bank || !deps.openBank) return null;
        const s = world.state();
        if (tileOf(s) === this.unreadAt) return null;
        const stops = world.stopsNow(s);
        if (typeof stops === 'string') return record.result('cap', 'stopped', leg, stops);
        const opened = await deps.openBank(stops);
        record.lastTick = world.state().tick;
        if ('status' in opened) return record.result(failKind(opened.status), opened.status, leg, opened.reason);
        if ('bank' in opened) world.bank = opened.bank;
        else {
            this.unreadAt = tileOf(world.state());
            this.unreadWhy = opened.unread;
            record.warn(`${leg}: bank not read: ${opened.unread}`);
        }
        return null;
    };

    /**
     * A route predicate (`what`, of leg `leg`) on the state now. One that hangs on the unread bank has the bank read
     * first, and stops the route when that cannot be done.
     */
    async judge(
        leg: string,
        p: Predicate,
        what: string,
    ): Promise<{ met: boolean; view: PlanView } | { stop: RouteResult }> {
        const { deps, world, record } = this;
        let view = world.view();
        let met = decide(p, view);
        if (met === undefined) {
            const stop = await this.openBank(leg);
            if (stop) return { stop };
            view = world.view();
            met = decide(p, view);
        }
        if (met === undefined && deps.oldBank) {
            met = decide(p, world.viewWith(view.state, deps.oldBank));
            if (met !== undefined) record.warn(`${what}: judged by an old bank record: ${this.unreadWhy ?? NO_OPEN}`);
        }
        if (met !== undefined) return { met, view };
        const reason = `${this.unread()}: cannot judge ${what} without it`;
        return { stop: record.result('failed', 'failed', leg, reason, undefined, BANK_RESUME) };
    }
}
