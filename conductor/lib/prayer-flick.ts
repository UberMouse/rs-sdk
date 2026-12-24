// Zero-drain prayer flicking. The server (skill_prayer/scripts/prayer.rs2) starts the `prayer_drain` timer, 5 ticks,
// when a prayer turns on with none running, and clears it when the last active prayer turns off; points only come off
// when the timer fires. A prayer switched off and on again within the same tick therefore restarts the timer and
// never drains, and the packets of one tick run before the NPCs' hits, so it is up at every hit (learnings/combat.md).
// The timer is cleared only when the LAST active prayer turns off, and an activation only sets it when none runs, so a
// flick holds only when it turns off every prayer on (the whole set) and then on again in that tick; one prayer of
// several off and on leaves the timer running and it drains. The bonus of an offensive prayer is read from the combat
// stats recalculated on each toggle, so with the final on of the tick every swing of the tick sees it. This revision
// has no ranged or magic prayers (player_combat_stat.rs2: "no magic prayers", "no ranged prayers").
// The server decodes 5 button clicks per tick (ClientGameProtCategory USER_EVENT), so a flick of n prayers is 2n clicks
// and with 3 or more the last on lands a tick late: that prayer is off for one tick in FLICK_PERIOD_TICKS. The
// guard clicks the protection first and the rest in their order, so a third prayer is the one that is late. The drain stays zero.
// Three prayers are therefore flicked behind the bot's own swing (`swingFlickTicks`): the swing of tick T shows its splat at T+1,
// the clicks land at T+2 (three off, protection and second back on) and the third and the attack at T+3, before the next
// swing at T+4 (the Dragon dagger) or T+5 (the longsword). The protection is up at every hit, as with two.
// Every prayer click runs `p_clearpendingaction` (the if_button scripts, skill_prayer/scripts/prayers/*.rs2), which clears the
// player's interaction, so a flick drops the combat target. The swing time is kept (`%action_delay` is a clock, and
// player_melee.rs2 re-arms the op while it runs), but the bot saw the target gone a tick later and re-clicked a tick after
// that: a swing falling due in that gap slipped a tick, which made the 5-tick Dragon longsword swing every 6 (the target
// was cleared on 81% of flick ticks; 17.6% of fight ticks, docs/slayer-anatomy.md section 2.2). The flick therefore ends
// with the attack op on the NPC it was fighting, in the same tick: the packets of a tick run in order, the clicks and then
// the attack that sets the target again. Two prayers are four clicks plus that op, the five packets the server takes a tick
// (the lite client sends no move packet with an op on an NPC already in reach; a client that does, or a target out of
// reach, puts the op in the next tick). With 3 or more prayers (6 clicks + the op) it lands a tick late and the swing is not
// saved. A ground-item take is an interaction too: the clicks leave its walk running and drop the take, so the bot ends
// on the tile without the item. A step taking one runs it in `withRetake`: the take leaves behind a flick, or soon after
// one, and the next flick is held until it is done. Only a longer one is flicked over, and then the flick sends the take
// again instead of the attack. A take is two packets when the item is not underfoot, so behind the four clicks of two
// prayers it lands a tick later.
// The attack replaces whatever the bot was doing, so it is held back while a step walks (`withoutReattack`) and when the
// task says so (`reattack`, such as an eat that is due: the eat would be the sixth packet).
// A prayer script needs `p_finduid`, which fails while the player is delayed: the click does nothing. `bury_bone.rs2`
// does `p_delay(0)` when the server reads the bury (tick T), and the delay ends only after the packets of T+1 are read,
// so a click the server reads after the bury on T, or on T+1, does nothing, and the timer (set F, fires F+5) takes points. A step about to bury therefore
// calls `flickAhead` first: clicks and bury leave in one tick, the clicks run first, and the next scheduled flick is
// read at T+3 at the earliest.
import { type Op, send, log, ticks, uninterruptible } from '../core/op';
import { prayerActive, prayerIndex } from '../actions/prayer';
import type { BotWorldState, GroundItem } from '../../sdk/types';
import { ATTACK_OPTION } from '../actions/attack';
import { takeRefusal } from './ground-owner';
import { LATE_TICKS } from './hidden-drops';
import { DEFAULT_ATTACK_RATE, itemData } from './combat-data';
import { ownFight, type TaskGuard } from './interrupts';

/** The protection prayers: the ones worth flicking against a hit type. */
export const FLICK_PRAYERS = ['Protect from Melee', 'Protect from Missiles', 'Protect from Magic'] as const;

/** The attack prayers a fight without a protection flicks, the stronger effect first. */
export const ATTACK_FLICKS = ['Ultimate Strength', 'Incredible Reflexes'] as const;

/** The guard's name. */
export const PRAYER_FLICK = 'prayer-flick';

/** Ticks between two flicks. The timer is 5 ticks; 3 leaves room for a state tick the client missed. */
export const FLICK_PERIOD_TICKS = 3;

/**
 * Ticks a flick is held back while a take is on: a click drops the take, and the drain timer (5 ticks) still has one
 * to run.
 */
export const FLICK_HOLD_TICKS = 4;

/** The worn slot of the weapon (sdk equipment). */
const WEAPON_SLOT = 3;

/** The `prayer_drain` timer. The packets of a tick are read before its timers run, so a flick read 5 ticks after the last still costs nothing. */
const DRAIN_TICKS = 5;

/**
 * The longest a set of three or more goes without a flick when no swing of the bot shows (it eats, or walks to the next target, or
 * the swing met the tick without a target): the weapon's own period, as far as the timer lets it. A shorter one drifts into the
 * swings: with a Dragon longsword (5 ticks) flicked every 4, a swing took 5.4 ticks (Hellhounds, 2026-12-24).
 */
export const swingFlickTicks = (s: BotWorldState) => {
    const weapon = s.equipment.find(i => i.slot === WEAPON_SLOT);
    return Math.min(DRAIN_TICKS, (weapon && itemData(weapon.name)?.attackRate) ?? DEFAULT_ATTACK_RATE);
};

/**
 * The tick the bot's last hit or miss showed on. One that shows while a flick has the bot without a target the client lays to another
 * player: it counts by the NPC the bot fought last. Unseen, each flick would go out a period behind the last, on the tick before the
 * swing, and the third prayer be off at every one (Hellhounds, 2026-12-24).
 */
function swingWatch() {
    let foe = -1;
    let last = -Infinity;
    return (s: BotWorldState): number => {
        const c = s.player?.combat;
        if (c?.targetType === 'npc' && c.targetIndex >= 0) foe = c.targetIndex;
        const own = (e: BotWorldState['combatEvents'][number]) =>
            e.type === 'damage_dealt' ||
            (e.sourceType === 'other_player' && e.targetType === 'npc' && e.targetIndex === foe);
        if (s.combatEvents.some(e => e.tick === s.tick && own(e))) last = s.tick;
        return last;
    };
}

/**
 * The drain timer firing while three or more prayers are flicked. Flicked at the timer's own 5 ticks (a Dragon longsword) that costs
 * 3 points each time the server reads a flick a tick later behind the last than it was sent: never on a server that answers within the
 * tick, on the public one perhaps every fourth. DRAIN_FIRINGS of them within DRAIN_WINDOW ticks are a bar in some 3,000: the altar trips
 * take what the third prayer brings.
 */
const DRAIN_FIRINGS = 4;
const DRAIN_WINDOW = 400;
interface Drain {
    points: number;
    firings: number[];
    over: boolean;
}
/** By account, for as long as the process runs: the connection is the same for the next fight. */
const drains = new Map<string, Drain>();
/** Three prayers cost this account points as they are flicked: two do not, every FLICK_PERIOD_TICKS leaves room for a late click. */
export const thirdDrains = (s: BotWorldState): boolean => drains.get(s.player?.name ?? '')?.over === true;
function noteDrain(s: BotWorldState, three: boolean): void {
    const name = s.player?.name ?? '';
    const points = s.prayers.prayerPoints;
    const d = drains.get(name) ?? { points, firings: [], over: false };
    if (three && points < d.points)
        d.firings = [...d.firings.filter(t => s.tick - t < DRAIN_WINDOW && t < s.tick), s.tick];
    d.points = points;
    d.over ||= d.firings.length >= DRAIN_FIRINGS;
    drains.set(name, d);
}

/** Weapons whose special delays the player (`p_delay(0)` between its two hits, pvm_dragon_dagger.rs2). */
const DELAYING_SPECIAL = /^dragon dagger/i;
/** The special's own click holds the guards back until its effect shows: the energy it is compared with can be this old. */
const SPECIAL_SEEN_TICKS = 3;

/**
 * Whether the state shows the dagger's special just swung: the prayer clicks sent on it are read in the delay between its
 * two hits, where they do nothing, and the timer takes points. One tick later is still inside the timer.
 */
function specialDelayWatch() {
    let now = { tick: -Infinity, energy: 0 };
    let before = now;
    return (s: BotWorldState): boolean => {
        const energy = s.specialEnergy ?? 0;
        if (s.tick !== now.tick) before = now;
        now = { tick: s.tick, energy };
        const fresh = now.tick - before.tick <= SPECIAL_SEEN_TICKS;
        return (
            fresh &&
            energy < before.energy &&
            s.equipment.some(i => i.slot === WEAPON_SLOT && DELAYING_SPECIAL.test(i.name))
        );
    };
}

/** Tiles a running bot covers in a tick. */
const RUN_TILES_PER_TICK = 2;

/** Ticks a take of an item `distance` tiles off needs: the send, then the run there. */
const takeTicks = (distance: number) => 1 + Math.ceil(distance / RUN_TILES_PER_TICK);

/** Ticks after a flick's last click during which its off and on may still be landing: on the public server a click shows after 1 or 2, some after 3. */
export const FLICK_SETTLE_TICKS = 3;

/** The least ticks between two flicks of three or more prayers, where a swing of the bot has shown since the last. */
const SWING_GAP_TICKS = 2;

/** Passes of a flicking task's cleanup that turn off whatever of the set a late flick on switched back on. */
export const FLICK_END_PASSES = 3;

/** The tick each run's flick last fired on, keyed by the run's params object (the one `guardsFor` and the steps share). */
const lastFired = new WeakMap<object, number>();

/** Whether a flick of `key` fired on `tick`: its clicks and the attack after them fill the tick's packets. */
export const flickedOn = (key: object, tick: number): boolean => lastFired.get(key) === tick;

/** Ticks since the last flick of `key` fired: Infinity with none. */
export const ticksSinceFlick = (key: object, tick: number): number => tick - (lastFired.get(key) ?? -Infinity);

/** The tick a flick of each run last clicked a prayer (its index) on: later than `lastFired` when the clicks straddled a tick. */
const lastClicked = new WeakMap<object, Map<number, number>>();

/**
 * A flick the connection was lost in: which of its clicks took effect is not known, so the prayers it held may be off, and
 * none on starts no flick. `at` is the tick of the state it was cut on; once states of two newer ticks have come, what was
 * sent before shows, and those of `held` that are off are switched on, by what the state says (`mend`).
 */
interface Cut {
    held: readonly { name: string; index: number }[];
    at: number;
    /** The first newer tick. */
    seen: number | null;
    /** The tick they were last switched on. */
    sent: number | null;
    tries: number;
}
/** Each run's cut flick, keyed as `lastFired`. */
const cuts = new WeakMap<object, Cut>();
/** Clicks for one cut flick; after them the prayers are the task's to switch on, which says so when they do not come on. */
const MEND_TRIES = 3;

const offOf = (c: Cut, s: BotWorldState) => c.held.filter(f => !prayerActive(s, f.index));
/** The tick of the state now, when it is another than `s`: a lost send is answered after the outage, on its first good state. */
function* newer(s: BotWorldState): Op<number | null> {
    const now = (yield* ticks(0)).tick;
    return now === s.tick ? null : now;
}
/** `c` can be put right on `s`: nothing sent for it can still be landing. */
function mendDue(c: Cut, s: BotWorldState): boolean {
    if (c.sent !== null) {
        const since = s.tick - c.sent;
        return offOf(c, s).length === 0 ? since !== 0 : since < 0 || since > LATE_TICKS;
    }
    if (c.seen === null && s.tick !== c.at) c.seen = s.tick;
    return c.seen !== null && s.tick !== c.seen;
}

/** The runs with a walk on (`withoutReattack`), keyed as `lastFired`. */
const walking = new WeakSet<object>();

/**
 * Runs `op` with the re-attack of `key`'s flick held back: a walk made in a fight, which the attack op would replace.
 * The prayer clicks go on; they leave the walk's waypoints alone.
 */
export function* withoutReattack<T>(key: object, op: Op<T>): Op<T> {
    walking.add(key);
    try {
        return yield* op;
    } finally {
        walking.delete(key);
    }
}

/** The runs with an op sent and pending (`withoutFlick`), keyed as `lastFired`. */
const pending = new WeakSet<object>();

/**
 * Runs `op`, one interaction, flicking just before it and not while it is on: a prayer click drops a pending op. The
 * drain timer gives it 5 ticks free; a longer one (a walk to the target) costs a point or so.
 */
export function* withoutFlick<T>(key: object, s: BotWorldState, op: Op<T>): Op<T> {
    yield* flickAhead(key, s);
    pending.add(key);
    try {
        return yield* op;
    } finally {
        pending.delete(key);
    }
}

/** The ground item each run is taking (`withRetake`), keyed as `lastFired`. */
const taking = new WeakMap<object, GroundItem>();

/**
 * Runs `op`, a take of `item` sent at once on the state `s`, so that the flick of `key` does not cut it: its clicks drop
 * a pending take (see the header). Where the take would not be done within FLICK_HOLD_TICKS of the last flick, the flick
 * fires first, in the same tick. While the take is on the flick then waits that long, and after it sends the take again
 * in place of the re-attack.
 */
export function* withRetake<T>(key: object, item: GroundItem, s: BotWorldState, op: Op<T>): Op<T> {
    if (s.tick - (lastFired.get(key) ?? -Infinity) + takeTicks(item.distance) > FLICK_HOLD_TICKS)
        yield* flickAhead(key, s);
    taking.set(key, item);
    try {
        return yield* op;
    } finally {
        taking.delete(key);
    }
}

/** Each run's flick, made by its guard: what `flickAhead` sends. */
const flickers = new WeakMap<object, (s: BotWorldState) => Op<void>>();

/**
 * Flicks `key`'s prayers now, ahead of an action that delays the player (see the header), unless one already fired on
 * this tick. Nothing for a run with no flick, none of its prayers on, or a dialog or interface open.
 */
export function* flickAhead(key: object, s: BotWorldState): Op<void> {
    const flick = flickers.get(key);
    // Uninterruptible: a guard that cut in between an off and its on would leave the prayer off.
    if (flick && lastFired.get(key) !== s.tick && clear(s)) yield* uninterruptible(flick(s));
}

/**
 * Every prayer click closes an open dialog (`if_close`), so a flick leaves a dialog or modal alone: the dialog guard
 * answers it, and a quest dialog `stopOnDialog` keeps stays open.
 */
const clear = (s: BotWorldState) => !s.dialog.isOpen && !s.interface.isOpen && !s.shop.isOpen && !s.bank.isOpen;

/** The attack op on the NPC the bot is fighting in `s` (`ownFight`: in combat, alive, attackable), or undefined. */
export function fightTarget(s: BotWorldState) {
    if (!ownFight(s)) return undefined;
    const npc = s.nearbyNpcs.find(n => n.index === s.player?.combat.targetIndex);
    const option = npc?.optionsWithIndex.find(o => ATTACK_OPTION.test(o.text));
    if (!npc || !option) return undefined;
    return { npcIndex: npc.index, optionIndex: option.opIndex, reason: `${option.text} ${npc.name} (retarget)` };
}

/**
 * A guard that, every FLICK_PERIOD_TICKS ticks (three or more prayers: behind each swing) while any prayer of `names` is on, sends an off for each of those on and
 * then an on for each, in the same tick, then the attack op on the NPC being fought (the clicks clear the player's
 * interaction, see the header). The task turns the prayers on and off; name every prayer the run holds, or the timer
 * keeps running. A task adds it through `guardsFor`, passing the run's params as `key` so its steps can ask
 * `flickInFlight`, wrap a walk in `withoutReattack` and a ground-item take in `withRetake`. Where `reattack` is false of
 * the state the guard sends no attack: a task that attacks by another means (a manual Magic cast, which the attack op would replace), or one about to eat.
 */
export function prayerFlickGuard(
    names: string | readonly string[],
    key: object,
    first?: string,
    { reattack = () => true }: { reattack?: (s: BotWorldState) => boolean } = {},
): TaskGuard {
    // `first` (the protection) leads the click budget whatever order the caller listed the set in; the rest keep theirs.
    const listed = typeof names === 'string' ? [names] : names;
    const ordered =
        first === undefined ? listed : [...listed.filter(n => n === first), ...listed.filter(n => n !== first)];
    const flicked = ordered.map(name => {
        const index = prayerIndex(name);
        if (index === undefined) throw new Error(`no prayer called ${name}`);
        return { name, index };
    });
    const specialDelays = specialDelayWatch();
    const swings = swingWatch();
    const anyOn = (s: BotWorldState) => flicked.some(f => prayerActive(s, f.index));
    /** Off then on for each of the set that is on in `s`: a toggle of one that is off would turn it on. */
    function* click(s: BotWorldState): Op<void> {
        if (cuts.has(key)) return;
        const held = flicked.filter(f => prayerActive(s, f.index));
        if (held.length === 0) return;
        lastFired.set(key, s.tick);
        const clicked = lastClicked.get(key) ?? new Map<number, number>();
        lastClicked.set(key, clicked);
        for (const f of held) clicked.set(f.index, s.tick);
        for (const verb of ['off', 'on']) {
            for (const f of held) {
                const r = yield* send({
                    type: 'togglePrayer',
                    prayerIndex: f.index,
                    reason: `${f.name} flick ${verb}`,
                });
                if (!r.success) yield* log(`prayer flick: ${f.name} ${verb} send failed: ${r.message}`);
                // The clicks are toggles, so the rest is wrong without this one.
                if (r.reason === 'disconnected') {
                    lastFired.set(key, -Infinity);
                    cuts.set(key, { held, at: s.tick, seen: yield* newer(s), sent: null, tries: 0 });
                    return;
                }
            }
        }
        const now = (yield* ticks(0)).tick;
        for (const f of held) clicked.set(f.index, now);
    }
    /** Switches on what `c` left off in `s`; with nothing off, or no points or tries left, `c` is over. */
    function* mend(c: Cut, s: BotWorldState): Op<void> {
        const off = offOf(c, s);
        if (off.length === 0 || s.prayers.prayerPoints <= 0 || c.tries >= MEND_TRIES) {
            cuts.delete(key);
            return;
        }
        c.tries++;
        c.sent = s.tick;
        for (const f of off) {
            const r = yield* send({ type: 'togglePrayer', prayerIndex: f.index, reason: `${f.name} on again` });
            if (r.success) continue;
            yield* log(`prayer flick: ${f.name} on again send failed: ${r.message}`);
            if (r.reason === 'disconnected') {
                Object.assign(c, { at: s.tick, seen: yield* newer(s), sent: null });
                return;
            }
        }
    }
    lastFired.set(key, -Infinity);
    lastClicked.delete(key);
    cuts.delete(key);
    flickers.set(key, click);
    return {
        name: PRAYER_FLICK,
        policy: 'suspend',
        episode: () => ({}),
        // The guard is checked several times a tick (between steps and in waits): the period also stops a second fire in one tick.
        when: s => {
            const since = s.tick - (lastFired.get(key) ?? -Infinity);
            const swung = swings(s);
            // Both watches are asked on every state, whatever else holds the flick back: this one compares the energy with the last one's.
            // With a round trip on the wire the clicks sent the tick before land in the delay: they go out again at once,
            // behind it. Without one those took effect and these do nothing.
            const three = flicked.filter(f => prayerActive(s, f.index)).length >= 3;
            noteDrain(s, three);
            const period = taking.has(key)
                ? FLICK_HOLD_TICKS
                : !three
                  ? FLICK_PERIOD_TICKS
                  : swung > (lastFired.get(key) ?? -Infinity)
                    ? SWING_GAP_TICKS
                    : swingFlickTicks(s);
            const due = specialDelays(s) ? since === 1 : since >= period;
            // Not held back by a pending op, which the clicks may drop: without its protection the bot may die.
            const cut = cuts.get(key);
            if (cut) return mendDue(cut, s) && clear(s);
            return due && !pending.has(key) && anyOn(s) && clear(s);
        },
        *run(): Op<void> {
            // The state it fired on may be ticks old (a guard found during a slow send runs once that settles). Stamped
            // with that tick, the next flick would follow this one at once, while some prayers still read off in flight,
            // and a flick of part of the set drains.
            const s = yield* ticks(0);
            if (!clear(s)) return;
            // As flickAhead's: the low-HP guard fires inside this one, and must not cut an off from its on.
            const cut = cuts.get(key);
            if (cut && !mendDue(cut, s)) return;
            yield* uninterruptible(cut ? mend(cut, s) : click(s));
            // Nothing was off: the flick itself fires next.
            if (cut && !cuts.has(key)) return;
            // The clicks cleared a pending take or the combat target: set it again in this tick, after them.
            const item = taking.get(key);
            if (item) {
                if (!s.groundItems.some(g => g.x === item.x && g.z === item.z && g.id === item.id)) return;
                // another player's may have come to lie there since the take was sent
                const why = takeRefusal(s, item);
                if (why) {
                    yield* log(`prayer flick: the take is not sent again: ${why}`);
                    return;
                }
                const r = yield* send({
                    type: 'pickupItem',
                    x: item.x,
                    z: item.z,
                    itemId: item.id,
                    reason: `take ${item.name} (retake)`,
                });
                if (!r.success) yield* log(`prayer flick: re-take send failed: ${r.message}`);
                return;
            }
            const retarget = !walking.has(key) && reattack(s) ? fightTarget(s) : undefined;
            if (retarget) {
                const r = yield* send({ type: 'interactNpc', ...retarget });
                if (!r.success) yield* log(`prayer flick: re-attack send failed: ${r.message}`);
            }
        },
    };
}

/**
 * Whether a state at `tick` may show a run's flicked prayer off only because the flick's on is still in flight: a
 * flick fired, or its last click sent, within FLICK_SETTLE_TICKS. A step that turns the prayer on again then would
 * toggle it off (a toggle is not an idempotent send), so it waits this window out; a prayer off with no flick fired is
 * turned on at once, and so is `index` where no flick clicked it that lately: with others flicked every FLICK_PERIOD_TICKS one
 * is always in flight. One that a cut flick left off is the flick's to switch on again (`Cut`), so that it is not done twice.
 */
export const flickInFlight = (key: object, tick: number, index?: number): boolean =>
    cuts.has(key) || tick - clickedAt(key, index) < FLICK_SETTLE_TICKS;

/** The tick of the last flick click of `key`, on prayer `index` when given; the flick itself where its clicks are not known (`flickedBefore`). */
function clickedAt(key: object, index?: number): number {
    const clicked = lastClicked.get(key);
    if (index !== undefined && clicked) return clicked.get(index) ?? -Infinity;
    return Math.max(lastFired.get(key) ?? -Infinity, ...(clicked?.values() ?? []));
}

/** Prayer clicks of an earlier run were sent as late as `tick`: the flick of `key` starts its period there, as behind one of its own. */
export function flickedBefore(key: object, tick: number): void {
    lastFired.set(key, tick);
}

/** Whether prayer `index` is on once the flick of `key` in flight at `s` has landed; null when that can't be told (`Cut`). */
export function onOnceLanded(key: object, s: BotWorldState, index: number): boolean | null {
    if (cuts.has(key)) return null;
    return prayerActive(s, index) || (!!lastClicked.get(key)?.has(index) && flickInFlight(key, s.tick, index));
}
