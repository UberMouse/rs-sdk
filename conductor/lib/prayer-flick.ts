// Zero-drain prayer flicking. The server (skill_prayer/scripts/prayer.rs2) starts the `prayer_drain` timer, 5 ticks,
// when a prayer turns on with none running, and clears it when the last active prayer turns off; points only come off
// when the timer fires. A prayer switched off and on again within the same tick therefore restarts the timer and
// never drains, and the packets of one tick run before the NPCs' hits, so it is up at every hit (learnings/combat.md).
// It only holds while the flicked prayer is the only prayer on: the timer is cleared only when the last prayer turns off,
// and an activation only sets it when none runs, so with a second prayer on the timer keeps running and drains.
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

/** The tick each run's flick last fired on, keyed by the run's params object (the one `guardsFor` and the steps share). */
const lastFired = new WeakMap<object, number>();

/**
 * Every prayer click closes an open dialog (`if_close`), so a flick leaves a dialog or modal alone: the dialog guard
 * answers it, and a quest dialog `stopOnDialog` keeps stays open.
 */
const clear = (s: BotWorldState) => !s.dialog.isOpen && !s.interface.isOpen && !s.shop.isOpen && !s.bank.isOpen;

/**
 * A guard that, every FLICK_PERIOD_TICKS ticks while prayer `name` is on, sends an off and an on in the same tick.
 * It only keeps a prayer up: the task turns it on and off. A task adds it through `guardsFor`, passing the run's
 * params as `key` so its steps can ask `flickInFlight`.
 */
export function prayerFlickGuard(name: string, key: object): TaskGuard {
    const index = prayerIndex(name);
    if (index === undefined) throw new Error(`no prayer called ${name}`);
    lastFired.set(key, -Infinity);
    return {
        name: 'prayer-flick',
        policy: 'suspend',
        episode: () => ({}),
        // The guard is checked several times a tick (between steps and in waits): the period also stops a second fire in one tick.
        when: s =>
            s.tick - (lastFired.get(key) ?? -Infinity) >= FLICK_PERIOD_TICKS && prayerActive(s, index) && clear(s),
        *run(fired): Op<void> {
            lastFired.set(key, fired.tick);
            const off = yield* send({ type: 'togglePrayer', prayerIndex: index, reason: `${name} flick off` });
            const on = yield* send({ type: 'togglePrayer', prayerIndex: index, reason: `${name} flick on` });
            if (!off.success || !on.success)
                yield* log(`prayer flick: ${name} send failed: ${off.message} / ${on.message}`);
        },
    };
}

/**
 * Whether a state at `tick` may show the run's flicked prayer off only because the flick's on is still in flight: a
 * flick fired within FLICK_SETTLE_TICKS. A step that turns the prayer on again then would toggle it off (a toggle is
 * not an idempotent send), so it waits this window out; a prayer off with no flick fired is turned on at once.
 */
export const flickInFlight = (key: object, tick: number): boolean =>
    tick - (lastFired.get(key) ?? -Infinity) < FLICK_SETTLE_TICKS;
