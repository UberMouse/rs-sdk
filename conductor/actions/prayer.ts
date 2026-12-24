// Ported from sdk/actions.ts activatePrayer / deactivatePrayer @ 4c2069cc0
import { PRAYER_LEVELS, PRAYER_NAMES } from '../../sdk/types';
import { log, type Op, send, ticks, wait } from '../core/op';
import { TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';

/** bot.activatePrayer's 5s wait for the flag, in ticks. */
export const PRAYER_WAIT_TICKS = Math.ceil(5000 / TICK_MS);

const display = (id: string) => {
    const words = id.split('_');
    return words.map((w, i) => (i > 0 && ['of', 'from'].includes(w) ? w : w[0]!.toUpperCase() + w.slice(1))).join(' ');
};

/** The prayers in tab order (index 0-14), by display name: "Thick Skin", "Burst of Strength", "Protect from Melee", ... */
export const PRAYERS: readonly string[] = PRAYER_NAMES.map(display).map(n =>
    // The sdk id spells it protect_items; the game (prayers.dbrow) calls it "Protect Item".
    n === 'Protect Items' ? 'Protect Item' : n,
);

/** A prayer's index by display name, case and spacing ignored; undefined when there is no such prayer. */
export const prayerIndex = (name: string): number | undefined => {
    const wanted = name.trim().replace(/\s+/g, ' ').toLowerCase();
    // The sdk's spelling "Protect Items" is an alias of the game's "Protect Item".
    const i = PRAYERS.findIndex(p => p.toLowerCase() === (wanted === 'protect items' ? 'protect item' : wanted));
    return i < 0 ? undefined : i;
};

export type PrayerResult =
    | { ok: true; changed: boolean }
    | Failure<'unknown' | 'level' | 'no-points' | 'send-failed' | 'timeout'>;

/** Whether prayer `index` is on in this state. */
export const prayerActive = (s: { prayers: { activePrayers: boolean[] } }, index: number): boolean =>
    s.prayers.activePrayers[index] === true;

/** Turns the prayer named `name` on or off; `changed` is false when it already was as asked. */
export function* setPrayer(ctx: ActionContext, name: string, on: boolean): Op<PrayerResult> {
    const index = prayerIndex(name);
    if (index === undefined)
        return { ok: false, reason: 'unknown', message: `No prayer called ${name} (${PRAYERS.join(', ')})` };
    // A click is a toggle: behind one still landing it would undo it.
    if (ctx.prayerLanding?.(index))
        yield* wait(`last clicks on ${PRAYERS[index]}`, () => !ctx.prayerLanding!(index), PRAYER_WAIT_TICKS);
    const s = ctx.state();
    if (prayerActive(s, index) === on) return { ok: true, changed: false };
    if (on) {
        const required = PRAYER_LEVELS[index] ?? 1;
        if (s.prayers.prayerLevel < required)
            return {
                ok: false,
                reason: 'level',
                message: `${PRAYERS[index]} needs Prayer ${required}, the bot has ${s.prayers.prayerLevel}`,
            };
        if (s.prayers.prayerPoints <= 0)
            return { ok: false, reason: 'no-points', message: `No prayer points left for ${PRAYERS[index]}` };
    }
    const verb = on ? 'on' : 'off';
    const sent = yield* send({ type: 'togglePrayer', prayerIndex: index, reason: `${PRAYERS[index]} ${verb}` });
    if (!sent.success) return { ok: false, reason: 'send-failed', message: sent.message };
    const w = yield* wait(`${PRAYERS[index]} ${verb}`, st => prayerActive(st, index) === on, PRAYER_WAIT_TICKS);
    if (w.kind !== 'met') return { ok: false, reason: 'timeout', message: `${PRAYERS[index]} did not turn ${verb}` };
    return { ok: true, changed: true };
}

/** Clicks in a row that switched no protection prayer on that end a run beside what it protects from. */
export const PROTECT_TRIES = 2;
/** Clicks in a row the client refused to send that end it too: more, as the next tick's may well go out. */
export const PROTECT_REFUSALS = 10;
/** A miss this long ago is no longer in a row with the next. */
const PROTECT_MISS_TICKS = 30;

/** What a run's `protectOrLeave` missed in a row, and the tick of the last: clicks dropped by the server, and refused by the client. */
export interface PrayerMisses {
    dropped: { count: number; at: number };
    refused: { count: number; at: number };
}
export const noPrayerMisses = (): PrayerMisses => ({ dropped: { count: 0, at: 0 }, refused: { count: 0, at: 0 } });

/**
 * Switches a protection prayer on for a task's guard, or ends the run `no-prayer`, for the task to leave the place. At 0
 * points or below its level nothing is sent: the server only answers with a message, and it switches every prayer off as
 * the points run out. A click is dropped without a word while the player is held (a teleport, a script), so one that did
 * not show is sent once more. One the client refused to send says nothing about the prayer, so those have a count and a
 * higher limit of their own, which a click that went out starts again.
 */
export function* protectOrLeave(
    ctx: ActionContext,
    name: string,
    misses: PrayerMisses,
): Op<{ fail: string; code: 'no-prayer' } | undefined> {
    const r = yield* setPrayer(ctx, name, true);
    if (r.ok) {
        misses.dropped.count = 0;
        misses.refused.count = 0;
        return;
    }
    if (r.reason === 'level' || r.reason === 'no-points') return { fail: r.message, code: 'no-prayer' };
    yield* log(`could not switch ${name} on: ${r.message}`);
    const sent = r.reason === 'timeout';
    if (sent) misses.refused.count = 0;
    const row = sent ? misses.dropped : misses.refused;
    const now = ctx.state().tick;
    row.count = now - row.at > PROTECT_MISS_TICKS ? 1 : row.count + 1;
    row.at = now;
    if (row.count >= (sent ? PROTECT_TRIES : PROTECT_REFUSALS)) {
        const how = sent ? 'did not come on in' : 'could not be clicked in';
        return { fail: `${name} ${how} ${row.count} tries (last: ${r.message})`, code: 'no-prayer' };
    }
    yield* ticks(1);
}

/** Prayers that switch each other off (prayer_deactivate in the server's prayers.dbrow), by tab index. */
export const PRAYER_CONFLICTS: readonly (readonly number[])[] = [
    [0, 3, 9], // Thick, Rock, Steel Skin
    [1, 4, 10], // Burst of, Superhuman, Ultimate Strength
    [2, 5, 11], // Clarity of Thought, Improved, Incredible Reflexes
    [12, 13, 14], // Protect from Magic, Missiles, Melee
];

/** The protection against each style of attack. */
export const PROTECT_STYLE = {
    melee: 'Protect from Melee',
    ranged: 'Protect from Missiles',
    magic: 'Protect from Magic',
} as const;

/** The first group of `names` that switch each other off (turning one on turns the other off), as a message; undefined when none do. */
export const prayerConflict = (names: readonly string[]): string | undefined => {
    for (const group of PRAYER_CONFLICTS) {
        const held = names.filter(n => group.includes(prayerIndex(n) ?? -1));
        if (new Set(held.map(n => prayerIndex(n))).size > 1) return `prayers switch each other off: ${held.join(', ')}`;
    }
    return undefined;
};
