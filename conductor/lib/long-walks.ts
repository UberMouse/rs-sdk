// The long trips of a bot's recorded runs (tools/long-walks.ts): a trip is what lies between two stops, whichever phases,
// legs and doors it crosses, so a walk split over a leg's end counts once and whole.
import { chebyshev, type Tile } from './connectors';

/** One tick of the account, in the order they were played. */
export interface Step<S = unknown> extends Tile {
    tick: number;
    leg: string;
    phase: string;
    /** The run's task. */
    task: string;
    run: string;
    /** A bank or a shop is open. */
    counter: boolean;
    dialog: boolean;
    /** XP or an item came in, or an animation plays. */
    busy: boolean;
    /** What the caller keeps of the tick (the state a teleport is judged on). */
    keep: S;
}

export interface Trip<S = unknown> {
    from: Step<S>;
    to: Step<S>;
    ticks: number;
}

/** Ticks on one tile, with nothing shown, that make a stop: a door or a slow click takes fewer. */
const STILL_TICKS = 8;
/** Busy ticks on one tile that make a stop: a stile's or a lever's animation takes fewer. */
const BUSY_TICKS = 4;
/** A journey by dialog (a ship, a cart, a glider) lands this far off within this many ticks of its chat, in the chat's own run. */
const JOURNEY = { tiles: 40, ticks: 20 };
/** Ticks without a state after which nobody knows what the bot did: a run with no recording, a save loaded. */
const UNSEEN_TICKS = 20;
/** Tasks whose dialogs are the way itself: a toll, a door that asks. */
const WALKER_CHAT = new Set(['travel', 'bank', 'shop', 'teleport']);
/** A stretch whose bot moves on fewer of its ticks than this, or is busy on more, is work on the move (chopping, laps), not a trip. */
const MOVING_SHARE = 0.6;
const BUSY_SHARE = 0.1;
/** Tiles round a place that count as standing in it. */
export const NEAR = 8;

/** The tile over an underground one, 6,400 south: a ladder after a chat is no journey. */
const above = (t: Tile) => ({ x: t.x, z: t.z % 6_400 });
const near = (a: Tile, b: Tile, r = NEAR) => a.level === b.level && chebyshev(a, b) <= r;

/** `b` does not follow `a`: the clock went back, or the time between them was not recorded. */
const cut = (a: Step, b: Step) => b.tick <= a.tick || b.tick - a.tick > UNSEEN_TICKS;

/** The first index after `i` on another tile, or that does not follow. */
function leaves(steps: readonly Step[], i: number): number {
    let j = i + 1;
    while (j < steps.length && !cut(steps[j - 1]!, steps[j]!) && near(steps[j]!, steps[i]!, 0)) j++;
    return j;
}

/** Every stretch between two stops, in order. A clock that went back or ticks nobody recorded cut one. */
export function trips<S>(steps: readonly Step<S>[], minTicks: number): Trip<S>[] {
    const out: Trip<S>[] = [];
    let from: Step<S> | undefined;
    let fromAt = 0;
    const travelled = (a: number, b: number) => {
        const on = steps.slice(a, b + 1);
        const moved = on.filter((s, k) => k > 0 && !near(s, on[k - 1]!, 0)).length;
        return moved >= MOVING_SHARE * (on.length - 1) && on.filter(s => s.busy).length <= BUSY_SHARE * on.length;
    };
    const end = (to: Step<S>, i: number) => {
        if (from && to.tick - from.tick >= minTicks && !near(from, to) && travelled(fromAt, i))
            out.push({ from, to, ticks: to.tick - from.tick });
    };
    for (let i = 0; i < steps.length;) {
        const s = steps[i]!;
        const j = leaves(steps, i);
        const stay = steps.slice(i, j);
        const ticks = stay.at(-1)!.tick - s.tick + 1;
        const chat = stay.some(x => x.dialog && !WALKER_CHAT.has(x.task));
        const sails = () => {
            const t = stay.at(-1)!;
            // a teleport cast at a bank jumps as far with no chat in its run: the bank was a stop
            if (!stay.some(x => x.dialog && x.run === t.run)) return false;
            for (let k = j; k < steps.length; k++) {
                const to = steps[k]!;
                if (to.run !== t.run || to.tick <= t.tick || to.tick - t.tick > JOURNEY.ticks) return false;
                if (chebyshev(above(to), above(t)) > JOURNEY.tiles) return true;
            }
            return false;
        };
        const busy = stay.filter(x => x.busy).length >= BUSY_TICKS;
        const stops = stay.some(x => x.counter) || busy || ticks >= STILL_TICKS || chat;
        if (stops && !sails()) {
            end(s, i);
            from = stay.at(-1);
            fromAt = j - 1;
        }
        const next = steps[j];
        if (next && cut(stay.at(-1)!, next)) {
            from = next;
            fromAt = j;
        }
        i = j;
    }
    return out;
}

/** The other legs that stood where this trip ends, nearest in time first: the errand may ride along with one. */
export function alsoAt(steps: readonly Step[], trip: Trip): { leg: string; phase: string; ticks: number }[] {
    const seen = new Map<string, { leg: string; phase: string; ticks: number }>();
    for (const s of steps) {
        if (s.leg === trip.to.leg || !near(s, trip.to)) continue;
        const ticks = s.tick - trip.to.tick;
        const had = seen.get(s.leg);
        if (!had || Math.abs(ticks) < Math.abs(had.ticks)) seen.set(s.leg, { leg: s.leg, phase: s.phase, ticks });
    }
    return [...seen.values()].sort((a, b) => Math.abs(a.ticks) - Math.abs(b.ticks));
}

/** Trips of other legs between the same two places, either way round. */
export const sameWay = <S>(all: readonly Trip<S>[], t: Trip<S>, r = 25): Trip<S>[] =>
    all.filter(
        o =>
            o !== t &&
            o.to.leg !== t.to.leg &&
            ((near(o.from, t.from, r) && near(o.to, t.to, r)) || (near(o.from, t.to, r) && near(o.to, t.from, r))),
    );
