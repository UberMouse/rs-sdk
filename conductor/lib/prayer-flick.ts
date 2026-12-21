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
import { type Op, send, log } from '../core/op';
import { prayerActive, prayerIndex } from '../actions/prayer';
import type { BotWorldState } from '../../sdk/types';
import type { TaskGuard } from './interrupts';

/** The protection prayers: the ones worth flicking against a hit type. */
export const FLICK_PRAYERS = ['Protect from Melee', 'Protect from Missiles', 'Protect from Magic'] as const;

/** Ticks between two flicks. The timer is 5 ticks; 3 leaves room for a state tick the client missed. */
export const FLICK_PERIOD_TICKS = 3;

/** Ticks after a flick fired during which its off and on may still be landing (the packets can straddle a game tick). */
export const FLICK_SETTLE_TICKS = 2;

/** Passes of a flicking task's cleanup that turn off whatever of the set a late flick on switched back on. */
export const FLICK_END_PASSES = 3;

/** The tick each run's flick last fired on, keyed by the run's params object (the one `guardsFor` and the steps share). */
const lastFired = new WeakMap<object, number>();

/**
 * Every prayer click closes an open dialog (`if_close`), so a flick leaves a dialog or modal alone: the dialog guard
 * answers it, and a quest dialog `stopOnDialog` keeps stays open.
 */
const clear = (s: BotWorldState) => !s.dialog.isOpen && !s.interface.isOpen && !s.shop.isOpen && !s.bank.isOpen;

/**
 * A guard that, every FLICK_PERIOD_TICKS ticks while any prayer of `names` is on, sends an off for each of those on and
 * then an on for each, in the same tick. It only keeps prayers up: the task turns them on and off. Name every prayer
 * the run holds, or the timer keeps running. A task adds it through `guardsFor`, passing the run's params as `key` so
 * its steps can ask `flickInFlight`.
 */
export function prayerFlickGuard(names: string | readonly string[], key: object, first?: string): TaskGuard {
    // `first` (the protection) leads the click budget whatever order the caller listed the set in; the rest keep theirs.
    const listed = typeof names === 'string' ? [names] : names;
    const ordered =
        first === undefined ? listed : [...listed.filter(n => n === first), ...listed.filter(n => n !== first)];
    const flicked = ordered.map(name => {
        const index = prayerIndex(name);
        if (index === undefined) throw new Error(`no prayer called ${name}`);
        return { name, index };
    });
    lastFired.set(key, -Infinity);
    return {
        name: 'prayer-flick',
        policy: 'suspend',
        episode: () => ({}),
        // The guard is checked several times a tick (between steps and in waits): the period also stops a second fire in one tick.
        when: s =>
            s.tick - (lastFired.get(key) ?? -Infinity) >= FLICK_PERIOD_TICKS &&
            flicked.some(f => prayerActive(s, f.index)) &&
            clear(s),
        *run(fired): Op<void> {
            lastFired.set(key, fired.tick);
            // Only the prayers on now: a toggle of one that is off would turn it on.
            const held = flicked.filter(f => prayerActive(fired, f.index));
            for (const verb of ['off', 'on']) {
                for (const f of held) {
                    const r = yield* send({
                        type: 'togglePrayer',
                        prayerIndex: f.index,
                        reason: `${f.name} flick ${verb}`,
                    });
                    if (!r.success) yield* log(`prayer flick: ${f.name} ${verb} send failed: ${r.message}`);
                }
            }
        },
    };
}

/**
 * Whether a state at `tick` may show a run's flicked prayer off only because the flick's on is still in flight: a
 * flick fired within FLICK_SETTLE_TICKS. A step that turns the prayer on again then would toggle it off (a toggle is
 * not an idempotent send), so it waits this window out; a prayer off with no flick fired is turned on at once.
 */
export const flickInFlight = (key: object, tick: number): boolean =>
    tick - (lastFired.get(key) ?? -Infinity) < FLICK_SETTLE_TICKS;
