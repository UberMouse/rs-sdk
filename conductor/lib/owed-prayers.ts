// The prayers a run leaves to be switched off. A prayer click takes a tick or two to show, a flick's clicks may straddle a
// tick, and an end that waits for them stands still in a fight, with nothing to eat or walk for it. So the run sends the
// click and ends at once: the click neither stops a walk nor holds an eat back (every `prayer:` script of the server runs
// `if_close` and `p_clearpendingaction`, which leave the walk's waypoints alone). The next runs see it through beside
// whatever they do (`OwedPrayers.guard`): still on once the click has had time to land, it is clicked again. A run with
// nothing after it sees it through itself, its guards on (engine/finish.ts `landOwed`). Plain data between the runs, so that a
// run's recording holds it (ExecuteOptions.owedPrayers).
//
// A protection prayer that works against what attacks the bot is not clicked off there: it stays up through whatever comes
// next (a dose, one more kill, the walk out), until nothing attacks or the next fight takes it over. Unflicked, as a
// flick's clicks drop what that run is about to use: it takes about a point every 5 ticks.
import type { BotWorldState } from '../../sdk/types';
import { prayerActive, prayerIndex, PRAYERS } from '../actions/prayer';
import { log, type Op, send, ticks } from '../core/op';
import { LATE_TICKS } from './hidden-drops';
import { PRAYER_LAND_TICKS as LAND_TICKS, protectionsAgainst, unstoppable } from './epilogue/styles';
import { isAttacked, type TaskGuard } from './interrupts';
import { FLICK_PRAYERS, onOnceLanded, ticksSinceFlick } from './prayer-flick';
import { wayPrayerAt } from './way';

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
    /** On when the plan started: its own to keep while it works against what attacks, until a fight with it takes it over. */
    found?: true;
    /** The last tick a `found` one was seen to work against an attacker. */
    attackedAt?: number;
}

/** Ticks with nothing attacking the bot after which a `found` one is nobody's. One that does not work against what attacks, or in the stretch, is so at once. */
const QUIET_TICKS = 10;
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

/** `owed` by the clock of a client that shows `tick`: one started again counts from 0, and a stamp ahead of that says nothing of now. */
export const onClock = (owed: readonly OwedPrayer[], tick: number): OwedPrayer[] =>
    owed.map(o => ({
        ...o,
        ...(o.at > tick && { at: tick - LATE_TICKS }),
        ...(o.attackedAt !== undefined && o.attackedAt > tick && { attackedAt: tick }),
    }));

/**
 * The prayers on as a plan starts, as a process that ended in a fight leaves them; none of their clicks is still landing. A boost
 * is nobody's by then. A protection may be what the plan was going on under (its phases ask whether it is on): a fight with it
 * switches it off at its end, any other run once nothing has attacked for QUIET_TICKS, or what attacks hits in another way.
 */
export const foundOn = (s: BotWorldState): OwedPrayer[] =>
    PRAYERS.filter((_, i) => prayerActive(s, i)).map(name => ({
        name,
        at: s.tick - LAND_TICKS,
        offs: 0,
        ...(isProtection(name) && { found: true as const, attackedAt: s.tick }),
    }));

/** The server closes an open box on a prayer click. */
const boxOpen = (s: BotWorldState) => s.dialog.isOpen || s.interface.isOpen || s.shop.isOpen || s.bank.isOpen;

export const isProtection = (name: string): boolean => FLICK_PRAYERS.some(p => prayerIndex(p) === prayerIndex(name));

/**
 * Protection prayer `name` works against one that attacks the bot in `s`, or may: an attacker out of view has no style to read.
 * One that no protection stops is not such a case. In a dangerous stretch its own prayer does before anything attacks too. The cover
 * brought into one stays while it stops an attacker: the stretch's prayer may not come (few points, clicks the server drops), and
 * once it does the server has the other off.
 */
function shields(name: string, s: BotWorldState): boolean {
    if (!isProtection(name)) return false;
    if (wayPrayerAt(s) === prayerIndex(name)) return true;
    if (!isAttacked(s)) return false;
    const against = protectionsAgainst(s);
    return against.length > 0 ? against.includes(prayerIndex(name)!) : !unstoppable(s);
}

/** Protection `name`, found on at a start, is the wrong one in `s`: in a dangerous stretch or under attack the style decides, not that it was on. */
export const wrongOn = (name: string, s: BotWorldState): boolean =>
    (wayPrayerAt(s) !== null || isAttacked(s)) && !shields(name, s);

/** Another protection than `name` shows on: the server switched `name` off with it, whatever clicks on it were landing. */
const replaced = (name: string, s: BotWorldState) =>
    isProtection(name) &&
    !prayerActive(s, prayerIndex(name)!) &&
    FLICK_PRAYERS.some(p => prayerActive(s, prayerIndex(p)!));

const upAgainst = (name: string, s: BotWorldState) => shields(name, s) && { shields: true as const };

export class OwedPrayers {
    private owed: OwedPrayer[];
    /** The prayers this run's task switches itself (TaskDef.holdsPrayers): not clicked here. */
    private held: readonly string[];
    /** Those something else of the run has on: not clicked here, and that one's to switch off. */
    private readonly others: (s: BotWorldState) => readonly string[];
    /** Another run follows this one. */
    private readonly goesOn: boolean;
    /** ExecuteOptions.unsafeEnd */
    private readonly unsafe: (s: BotWorldState) => boolean;
    /** A way's click on its protection is still landing (lib/way.ts): the server has the others off with it, and an off of ours behind it would undo it. */
    private readonly replacing: (s: BotWorldState) => boolean;

    /** `from` is what the runs before left. */
    constructor(
        from: readonly OwedPrayer[],
        {
            held = [],
            others = () => [],
            goesOn = false,
            unsafe = () => false,
            replacing = () => false,
        }: {
            held?: readonly string[];
            others?: (s: BotWorldState) => readonly string[];
            goesOn?: boolean;
            unsafe?: (s: BotWorldState) => boolean;
            replacing?: (s: BotWorldState) => boolean;
        } = {},
    ) {
        this.owed = from.map(o => ({ ...o }));
        for (const o of from) if (o.offs > 0 && !o.mixed) this.offs.set(prayerIndex(o.name)!, o.at);
        this.held = held;
        this.others = others;
        this.goesOn = goesOn;
        this.unsafe = unsafe;
        this.replacing = replacing;
    }

    /** Those still to be seen through in `s`; the task's own too, whatever the state shows between the off and the on of its flick. */
    left(s: BotWorldState): OwedPrayer[] {
        const others = this.others(s);
        this.owed = this.owed.filter(o =>
            // One of the others is that one's to switch off, but its last clicks here are told of until they have landed (`settling`).
            o.kept
                ? !over(o, s)
                : (this.holds(o) || !over(o, s)) && (!others.includes(o.name) || since(o, s) < LAND_TICKS),
        );
        return this.owed;
    }

    /** Protection `name` is not this run's to switch off as it ends: what looks after the bot from here has it. */
    private kept(name: string, s: BotWorldState): boolean {
        return isProtection(name) && this.unsafe(s);
    }

    /** `name` stays on as the run ends, for the run that follows or for the epilogue. */
    private staysUp(name: string, s: BotWorldState): boolean {
        return (this.goesOn && shields(name, s)) || this.kept(name, s);
    }

    /** The protections left on in `s` for the epilogue to switch off (TaskResult.prayersKept). */
    keptUp(s: BotWorldState): string[] {
        return this.left(s).flatMap(o => (!o.kept && !o.found && this.kept(o.name, s) ? [o.name] : []));
    }

    /** Nothing is left for a run to do that has none after it. */
    settled(s: BotWorldState): boolean {
        return this.left(s).every(o => o.kept || (!o.found && this.kept(o.name, s)));
    }

    /** What the next run is to be told in `s`, the end of this one. */
    handed(s: BotWorldState): OwedPrayer[] {
        this.taskOver();
        return this.left(s);
    }

    /** The task is over: none is its own to switch any more. */
    taskOver(): void {
        this.held = [];
    }

    /** Those of the runs before that are not this run's own: on against what attacks the bot, or on their way off. A `found` one that works is neither. */
    notHeld(s: BotWorldState, shielding: boolean): string[] {
        return this.left(s).flatMap(o =>
            o.kept || this.holds(o) || (o.found && shields(o.name, s)) || !!o.shields !== shielding ? [] : [o.name],
        );
    }

    /** Protection `index` is on for no one who chose it: a dangerous stretch's own prayer is clicked straight over it. */
    yields(index: number, s: BotWorldState): boolean {
        return this.left(s).some(o => prayerIndex(o.name) === index && !o.kept && !this.holds(o));
    }

    /** Prayer `index` shows off, but a click of the runs before may yet switch it on: one more would undo that. */
    settling(index: number, s: BotWorldState): boolean {
        return this.left(s).some(o => prayerIndex(o.name) === index && !isOn(o, s) && !over(o, s));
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

    /** Every prayer click this run sends, whoever sends it: the last of each prayer. */
    private readonly clicks = new Map<number, number>();
    /** The prayers whose last click is an off sent here, or by the run before with none of another kind near it. */
    private readonly offs = new Map<number, number>();
    sent(index: number, tick: number): void {
        this.clicks.set(index, tick);
        this.offs.delete(index);
    }

    /** The off of prayer `index` was the last click on it and may still be landing: one more would switch it on again. */
    private goingOff(index: number, s: BotWorldState): boolean {
        const age = s.tick - (this.offs.get(index) ?? -Infinity);
        return age >= 0 && age < LAND_TICKS;
    }

    /** Prayer `index` was clicked less than LAND_TICKS ago, in this run or, as far as it was told, before it. */
    clicked(index: number, s: BotWorldState): boolean {
        const age = s.tick - (this.clicks.get(index) ?? -Infinity);
        return (age >= 0 && age < LAND_TICKS) || this.landing(index, s);
    }

    private due(s: BotWorldState): OwedPrayer[] {
        const left = this.left(s);
        const quiet = !isAttacked(s);
        // Kept from each state the guard is asked about.
        for (const o of left) if (o.found && (shields(o.name, s) || o.attackedAt === undefined)) o.attackedAt = s.tick;
        if (boxOpen(s) || s.prayers.prayerPoints <= 0) return [];
        const others = this.others(s);
        const replacing = this.replacing(s);
        return left.filter(o => {
            if (o.kept || this.holds(o) || others.includes(o.name) || (replacing && isProtection(o.name))) return false;
            if ((o.shields || o.found) && shields(o.name, s)) return false;
            if (!o.found && this.kept(o.name, s)) return false;
            // In a dangerous stretch only its own prayer is worth the points, and that one may not come (too few points).
            if (o.found && quiet && wayPrayerAt(s) === null && s.tick - o.attackedAt! < QUIET_TICKS) return false;
            if (replaced(o.name, s)) return false;
            // Never clicked off, it is on, whatever the state shows of a flick still landing.
            return o.offs === 0 || (isOn(o, s) && since(o, s) >= (o.offs < QUICK_OFFS ? LAND_TICKS : SLOW_TICKS));
        });
    }

    /** Clicks off what the runs before left on, beside whatever the run does. */
    readonly guard: TaskGuard = {
        name: PRAYER_OFF,
        clicksPrayer: true,
        policy: 'suspend',
        episode: () => ({}),
        when: s => this.due(s).length > 0,
        run: () => this.clickDue(),
    };

    private *clickDue(): Op<void> {
        const s = yield* ticks(0);
        const due = this.due(s);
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
            if (r.success) this.offs.set(prayerIndex(o.name)!, o.at);
        }
    }

    private put(o: OwedPrayer): void {
        this.owed = [...this.owed.filter(q => prayerIndex(q.name) !== prayerIndex(o.name)), o];
    }

    /**
     * A run's end: sends the off for those of `names` that are on, or will be once the flick of `key` (the run's params) has
     * landed, and waits for nothing; one whose off is still landing gets no second. With a run to follow, a protection against what attacks the bot stays on instead;
     * with an epilogue to follow, any does where the bot is not safe.
     */
    *off(key: object, s: BotWorldState, names: readonly string[]): Op<void> {
        const mixed = ticksSinceFlick(key, s.tick) < LATE_TICKS && { mixed: true as const };
        const on: OwedPrayer[] = [];
        for (const name of names) {
            if (this.goingOff(prayerIndex(name)!, s)) continue;
            const lands = onOnceLanded(key, s, prayerIndex(name)!);
            if (lands === null || (lands && s.prayers.prayerPoints <= 0)) this.watch(s, [name]);
            else if (lands) {
                on.push({
                    name,
                    at: s.tick,
                    offs: 0,
                    ...mixed,
                    ...(this.staysUp(name, s) && { shields: true as const }),
                });
            } else if (mixed) this.watch(s, [name]);
        }
        for (const o of on) this.put(o);
        yield* this.click(on.filter(o => !o.shields));
    }

    /**
     * A run's end: clicks of its own on `names` may still be landing. One that a settled state shows on is switched off, but for
     * a protection against what attacks the bot with a run to follow, which stays on as in `off`.
     */
    watch(s: BotWorldState, names: readonly string[]): void {
        for (const name of names)
            this.put({
                name,
                at: s.tick,
                offs: 1,
                mixed: true,
                ...(this.staysUp(name, s) && { shields: true as const }),
            });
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
