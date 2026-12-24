// The prayers a run leaves to be switched off. A prayer click takes a tick or two to show, a flick's clicks may straddle a
// tick, and an end that waits for them stands still in a fight, with nothing to eat or walk for it. So the run sends the
// click and ends at once: the click neither stops a walk nor holds an eat back (every `prayer:` script of the server runs
// `if_close` and `p_clearpendingaction`, which leave the walk's waypoints alone). The next runs see it through beside
// whatever they do (`OwedPrayers.guard`): still on once the click has had time to land, it is clicked again. A run with
// nothing after it sees it through itself, its guards on (engine.ts `landOwed`). Plain data between the runs, so that a
// run's recording holds it (ExecuteOptions.owedPrayers).
//
// A protection prayer that works against what attacks the bot is not clicked off there: it stays up through whatever comes
// next (a dose, one more kill, the walk out), until nothing attacks or the next fight takes it over. Unflicked, as a
// flick's clicks drop what that run is about to use: it takes about a point every 5 ticks.
import type { BotWorldState } from '../../sdk/types';
import { prayerActive, prayerIndex, PRAYERS } from '../actions/prayer';
import { log, type Op, send, ticks } from '../core/op';
import { LATE_TICKS } from './hidden-drops';
import { protectionsAgainst } from './epilogue';
import { isAttacked, type TaskGuard } from './interrupts';
import { FLICK_PRAYERS, onOnceLanded, ticksSinceFlick } from './prayer-flick';

export interface OwedPrayer {
    name: string;
    /** The tick of the last click on it that may still be landing. */
    at: number;
    /** The offs sent. With none it is on, and the next run that does not fight with it switches it off. */
    offs: number;
    /** Other clicks may be landing with the last one: seen off once, it can be on again a tick later. */
    mixed?: true;
    /** Left on against what attacks the bot, and off once nothing does. */
    shields?: true;
    /** The plan's to keep on: here only while its last clicks land. */
    kept?: true;
    /** On when the plan started: its own to keep, until a fight with it takes it over. */
    found?: true;
}

/** Ticks a click is given to show before the next one. */
const LAND_TICKS = 3;
/** Offs sent LAND_TICKS apart; after them one every SLOW_TICKS, as each drops what the bot was about to use or take. */
const QUICK_OFFS = 4;
const SLOW_TICKS = 25;
/** The guard's name. */
export const PRAYER_OFF = 'prayer-off';

const since = (o: OwedPrayer, s: BotWorldState) => (s.tick < o.at ? Infinity : s.tick - o.at);
const isOn = (o: OwedPrayer, s: BotWorldState) => prayerActive(s, prayerIndex(o.name)!);
/** Nothing is left to do about `o`: off with no click on it that could still land, or the plan's to keep. */
const over = (o: OwedPrayer, s: BotWorldState) =>
    o.kept
        ? since(o, s) >= LAND_TICKS
        : !isOn(o, s) && (!o.mixed || since(o, s) >= (o.offs > 1 ? LATE_TICKS : LAND_TICKS));
/** Those of `owed` still to be seen through in `s`. */
export const stillOwed = (owed: readonly OwedPrayer[], s: BotWorldState): OwedPrayer[] => owed.filter(o => !over(o, s));

/**
 * The prayers on as a plan starts, as a process that ended in a fight leaves them. A boost is nobody's by then. A protection may be
 * what the plan was going on under (its phases ask whether it is on): only a fight with it switches it off, at its end.
 */
export const foundOn = (s: BotWorldState): OwedPrayer[] =>
    PRAYERS.filter((_, i) => prayerActive(s, i)).map(name => ({
        name,
        at: s.tick,
        offs: 0,
        ...(isProtection(name) && { found: true as const }),
    }));

/** The server closes an open box on a prayer click. */
const boxOpen = (s: BotWorldState) => s.dialog.isOpen || s.interface.isOpen || s.shop.isOpen || s.bank.isOpen;

const isProtection = (name: string) => FLICK_PRAYERS.some(p => prayerIndex(p) === prayerIndex(name));

/** Protection prayer `name` works against one that attacks the bot in `s`, or may: an attacker out of view has no style to read. */
function shields(name: string, s: BotWorldState): boolean {
    if (!isProtection(name) || !isAttacked(s)) return false;
    const against = protectionsAgainst(s);
    return against.length === 0 || against.includes(prayerIndex(name)!);
}

const upAgainst = (name: string, s: BotWorldState) => shields(name, s) && { shields: true as const };

export class OwedPrayers {
    private owed: OwedPrayer[];
    /** The prayers this run's task switches itself (TaskDef.holdsPrayers): not clicked here. */
    private held: readonly string[];
    /** Those something else of the run has on: not clicked here, and that one's to switch off. */
    private readonly others: (s: BotWorldState) => readonly string[];
    /** Another run follows this one. */
    private readonly goesOn: boolean;

    /** `from` is what the runs before left. */
    constructor(
        from: readonly OwedPrayer[],
        {
            held = [],
            others = () => [],
            goesOn = false,
        }: {
            held?: readonly string[];
            others?: (s: BotWorldState) => readonly string[];
            goesOn?: boolean;
        } = {},
    ) {
        this.owed = from.map(o => ({ ...o }));
        this.held = held;
        this.others = others;
        this.goesOn = goesOn;
    }

    /** What the next run is to be told in `s`: also of the held ones, as one the task found on is not its own to switch off. */
    left(s: BotWorldState): OwedPrayer[] {
        this.owed = stillOwed(this.owed, s).filter(o => o.kept || !this.others(s).includes(o.name));
        return this.owed;
    }

    /** The task is over: none is its own to switch any more. */
    taskOver(): void {
        this.held = [];
    }

    /** Those of the runs before that are not this run's own: on against what attacks the bot, or on their way off. */
    notHeld(s: BotWorldState, shielding: boolean): string[] {
        return this.left(s).flatMap(o =>
            o.kept || o.found || this.holds(o) || !!o.shields !== shielding ? [] : [o.name],
        );
    }

    /** Those of the runs before that the run's task has taken over: its own to switch off, though it found them on. */
    takenOver(s: BotWorldState): string[] {
        return this.left(s).flatMap(o => (!o.kept && this.holds(o) ? [o.name] : []));
    }

    private holds(o: OwedPrayer): boolean {
        return this.held.some(name => prayerIndex(name) === prayerIndex(o.name));
    }

    /** Clicks on prayer `index` may still be landing: what the state shows of it is not to be acted on. */
    landing(index: number, s: BotWorldState): boolean {
        return this.left(s).some(o => prayerIndex(o.name) === index && since(o, s) < LAND_TICKS);
    }

    private due(s: BotWorldState): OwedPrayer[] {
        const left = this.left(s);
        if (boxOpen(s) || s.prayers.prayerPoints <= 0) return [];
        return left.filter(o => {
            if (o.kept || o.found || this.holds(o) || (o.shields && shields(o.name, s))) return false;
            // Never clicked off, it is on, whatever the state shows of a flick still landing.
            return o.offs === 0 || (isOn(o, s) && since(o, s) >= (o.offs < QUICK_OFFS ? LAND_TICKS : SLOW_TICKS));
        });
    }

    /** Clicks off what the runs before left on, beside whatever the run does. */
    readonly guard: TaskGuard = {
        name: PRAYER_OFF,
        policy: 'suspend',
        episode: () => ({}),
        when: s => this.due(s).length > 0,
        run: () => this.clickDue(),
    };

    private *clickDue(): Op<void> {
        const due = this.due(yield* ticks(0));
        for (const o of due) {
            if (o.offs > 0) yield* log(`${o.name} is still on: off again (click ${o.offs + 1})`);
            // Behind the first one other clicks may land: a flick's, or an off that was only late.
            o.mixed = true;
        }
        yield* this.click(due);
    }

    private *click(owed: readonly OwedPrayer[]): Op<void> {
        for (const o of owed) {
            const r = yield* send({
                type: 'togglePrayer',
                prayerIndex: prayerIndex(o.name)!,
                reason: `${o.name} off`,
            });
            if (!r.success) yield* log(`could not switch ${o.name} off: ${r.message}`);
            o.offs++;
            // Read behind the send: one the connection was lost in is answered on the first state after the outage.
            o.at = (yield* ticks(0)).tick;
        }
    }

    private put(o: OwedPrayer): void {
        this.owed = [...this.owed.filter(q => prayerIndex(q.name) !== prayerIndex(o.name)), o];
    }

    /**
     * A run's end: sends the off for those of `names` that are on, or will be once the flick of `key` (the run's params) has
     * landed, and waits for nothing. With a run to follow, a protection against what attacks the bot stays on instead.
     */
    *off(key: object, s: BotWorldState, names: readonly string[]): Op<void> {
        const mixed = ticksSinceFlick(key, s.tick) < LATE_TICKS && { mixed: true as const };
        const on: OwedPrayer[] = [];
        for (const name of names) {
            const lands = onOnceLanded(key, s, prayerIndex(name)!);
            if (lands === null || (lands && s.prayers.prayerPoints <= 0)) this.watch(s, [name]);
            else if (lands) {
                on.push({ name, at: s.tick, offs: 0, ...mixed, ...(this.goesOn && upAgainst(name, s)) });
            }
        }
        for (const o of on) this.put(o);
        yield* this.click(on.filter(o => !o.shields));
    }

    /** A run's end: clicks of its own on `names` may still be landing. One that a settled state shows on is switched off. */
    watch(s: BotWorldState, names: readonly string[]): void {
        for (const name of names) this.put({ name, at: s.tick, offs: 1, mixed: true });
    }

    /** A run's end: `names` stay on for the next run's fight. One that does not fight with them switches off those that shield it from nothing. */
    handOn(s: BotWorldState, names: readonly string[]): void {
        for (const name of names) this.put({ name, at: s.tick, offs: 0, mixed: true, ...upAgainst(name, s) });
    }

    /** A run's end: `names` stay on by the plan's choice, and are no longer to be switched off. */
    keep(s: BotWorldState, names: readonly string[]): void {
        for (const name of names) this.put({ name, at: s.tick, offs: 0, kept: true });
    }
}
