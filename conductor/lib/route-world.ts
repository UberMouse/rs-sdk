// The world as a route run reads it: the states since its start, and the bank as its runs have left it.
import type { BotWorldState } from '../../sdk/types';
import type { PlanView } from './plan';
import type { RouteDeps } from './route-run';
import { routeView } from './route-view';
import { checkStops, type StopCondition } from './stop';
import { errMessage, findSkill, skillXpGained } from './util';

/** A state read failed on the route's normal path (the client is gone): the route ends `failed` with its rows. */
export class StateReadFailed extends Error {
    override name = 'StateReadFailed';
}

type Bank = ReadonlyMap<string, number>;

export class RouteWorld {
    /** The bank as the route knows it; null unknown. */
    bank: Bank | null;
    /** An epilogue moved things in or out of the bank, outside any run's bankDelta: no later leg is handed the record. */
    bankStale = false;
    /** The purse of the leg being played (pursePlanned), as its start had it. */
    purse: PlanView['purse'] = { need: 0, keep: 0 };
    /** The tick of the last state read: what the kill path counts to when it cannot read one itself. */
    lastSeen = 0;
    /** The state the route starts from. */
    readonly first: PlanView;
    readonly startTick: number;
    private readonly xpBefore: Record<string, number>;

    constructor(private readonly deps: RouteDeps) {
        this.bank = deps.bank ?? null;
        this.first = this.view();
        this.startTick = this.first.state.tick;
        this.xpBefore = Object.fromEntries(this.first.state.skills.map(k => [k.name, k.experience]));
    }

    state(): BotWorldState {
        let s: BotWorldState;
        try {
            s = this.deps.readState();
        } catch (e) {
            throw new StateReadFailed(errMessage(e), { cause: e });
        }
        this.lastSeen = s.tick;
        return s;
    }

    readonly view = (): PlanView => this.viewWith(this.state(), this.bank);

    /** `s` with `bank` for the bank. */
    viewWith(s: BotWorldState, bank: Bank | null): PlanView {
        return routeView(s, bank, this.purse, this.deps.keptCounts?.(), this.deps.shelves);
    }

    /**
     * Moves the bank on by a run's bankDelta (its bank as last seen open less as first seen open). Returns the items that went
     * below 0: the record lacked what the run took out, so it was wrong before the run.
     */
    moveBank(bank: Bank, delta: Record<string, number>): string[] {
        const next = new Map(bank);
        const negative: string[] = [];
        for (const [item, d] of Object.entries(delta)) {
            const n = (next.get(item) ?? 0) + d;
            if (n < 0) negative.push(`${item} ${n}`);
            if (n > 0) next.set(item, n);
            else next.delete(item);
        }
        this.bank = next;
        return negative;
    }

    /** The route's `--until` as it applies to a leg starting on `s`, or the reason one is already reached. */
    stopsNow(s: BotWorldState): StopCondition[] | string {
        const { xpBefore } = this;
        const elapsed = s.tick - this.startTick;
        const hit = checkStops(this.deps.stops, s, xpBefore, 0, elapsed);
        if (hit) return hit;
        return this.deps.stops.map(c => {
            if (c.kind === 'ticks') return { ...c, ticks: c.ticks - elapsed };
            if (c.kind === 'xp') {
                const k = findSkill(s, c.skill);
                return { ...c, amount: c.amount - (k ? skillXpGained(k, xpBefore) : 0) };
            }
            return c;
        });
    }
}
