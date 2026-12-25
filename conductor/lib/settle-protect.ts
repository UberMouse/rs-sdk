// What keeps the bot alive while the engine waits out a fight a `done` run ended in (engine/finish.ts `settle`): the protection
// prayer against what hits it, flicked so that it takes no points (lib/prayer-flick.ts), and the end of the wait when
// there is nothing left to protect it with.
import type { BotWorldState } from '../../sdk/types';
import type { ActionContext } from '../actions/context';
import { prayerActive, prayerIndex, PRAYERS, setPrayer } from '../actions/prayer';
import { log, type Op, send, ticks } from '../core/op';
import { npcMaxHit } from './combat-data';
import { PRAYER_LAND_TICKS, protectionAgainst, threats } from './epilogue/styles';
import { findFood, isAttacked, lowForAttackers, type TaskGuard } from './interrupts';
import type { OwedPrayers } from './owed-prayers';
import { wayPrayerAt } from './way';
import { fightTarget, FLICK_PRAYERS, flickInFlight, prayerFlickGuard } from './prayer-flick';

/** An attacker that cannot hit this hard is not worth the ticks a prayer's switching off costs. */
export const PROTECT_FROM_HIT = 5;

/** Clicks in a row that switched nothing on before it stops clicking: each drops the bot's own attack. */
export const MAX_UNSEEN_CLICKS = 3;

const prayersOn = (s: BotWorldState) => PRAYERS.filter((_, i) => prayerActive(s, i));

/** Something that can hurt is on the bot: any attacker whose hardest hit is unknown (it hits in ranged or magic) counts. */
export const hitsHard = (s: BotWorldState) => threats(s).some(n => (npcMaxHit(n.name) ?? Infinity) >= PROTECT_FROM_HIT);

/** The server closes an open box on a prayer click. */
const boxOpen = (s: BotWorldState) => s.dialog.isOpen || s.interface.isOpen || s.shop.isOpen || s.bank.isOpen;

/** Attacked with no Prayer points left: every tick more of the wait is paid for in food. */
export const defenceless = (s: BotWorldState): boolean => isAttacked(s) && s.prayers.prayerPoints <= 0;

/**
 * The wait after a run that ends here `done` would be prayed through: what hits hard is met by a protection the bot can
 * have on, and no other prayer keeps this file's hands off.
 */
export const praysThrough = (s: BotWorldState): boolean => {
    const index = isAttacked(s) && hitsHard(s) ? protectionAgainst(s) : null;
    return index !== null && (prayerActive(s, index) || prayersOn(s).length === 0);
};

/** The attack op after a flick would hold a due eat back a tick. */
const reattack = (s: BotWorldState) => !(lowForAttackers(s) && findFood(s));

export interface SettleProtection {
    /** Run beside the wait's own guards, after them. */
    guards: readonly TaskGuard[];
    /** Switches off what the guards switched on. A held dialog (`keepDialog`) is not closed for it. */
    off(ctx: ActionContext, keepDialog: boolean): Op<void>;
    /** Hands what it has on, or is switching on, to the run that takes the fight in `s`; `ways` are the plan's ways' own. */
    handOn(prayers: OwedPrayers, s: BotWorldState, ways: readonly string[]): Op<void>;
    /** Those it switched on that are on in `s`. */
    left(s: BotWorldState): string[];
}

/**
 * The protection of one wait that starts in `start`. None when any prayer is on there: it belongs to the task or its
 * plan, and a flick of ours beside another prayer would drain. A run that flicks its own (`flicks`) with none on (it ended
 * on the way to its fight) is protected like any other; a click of its own may still be landing then.
 * `held` are the prayers the plan's ways, or a fight before this run, have on (null: neither): flicked as its own, and left on in
 * their stretch, where the plan's next walk needs them. `owed` are on their way off (lib/owed-prayers.ts): nobody's any more.
 * `settling` says that one of those shows off with a click that may yet switch it on.
 */
export function settleProtection(
    start: BotWorldState,
    flicks: boolean,
    held: readonly string[] | null = null,
    owed: readonly string[] = [],
    settling: (index: number, s: BotWorldState) => boolean = () => false,
): SettleProtection {
    const key = {};
    const ours = new Set<number>((held ?? []).map(name => prayerIndex(name)!));
    let sentAt = flicks ? start.tick : -Infinity;
    let unseen = 0;
    const left = (s: BotWorldState) => [...ours].filter(i => prayerActive(s, i)).map(i => PRAYERS[i]!);
    function* handOn(prayers: OwedPrayers, s: BotWorldState, ways: readonly string[]): Op<void> {
        const names = [...ours].map(i => PRAYERS[i]!).filter(name => !ways.includes(name));
        // The one just clicked may show yet.
        if (s.tick - sentAt < PRAYER_LAND_TICKS)
            prayers.watch(
                s,
                names.filter(name => !prayerActive(s, prayerIndex(name)!)),
            );
        yield* prayers.off(
            key,
            s,
            names.filter(name => prayerActive(s, prayerIndex(name)!) || flickInFlight(key, s.tick, prayerIndex(name))),
        );
    }
    if (prayersOn(start).some(name => !held?.includes(name) && !owed.includes(name)))
        return { guards: [], *off() {}, handOn, left };

    const due = (s: BotWorldState): number | null => {
        if (left(s).length > 0) unseen = 0;
        if (unseen >= MAX_UNSEEN_CLICKS || !isAttacked(s) || boxOpen(s) || !hitsHard(s)) return null;
        const index = protectionAgainst(s);
        if (index === null || prayerActive(s, index) || settling(index, s)) return null;
        // A click is a toggle: not while the last one, or a flick's on this prayer, may still be landing. One of another prayer
        // is read before it, and would hold it back for good where every flick's clicks fall in two ticks.
        return s.tick - sentAt < PRAYER_LAND_TICKS || flickInFlight(key, s.tick, index) ? null : index;
    };
    const protect: TaskGuard = {
        name: 'settle-protect',
        clicksPrayer: true,
        policy: 'suspend',
        episode: () => ({}),
        when: s => due(s) !== null,
        *run(): Op<void> {
            const s = yield* ticks(0);
            const index = due(s);
            if (index === null) return;
            sentAt = s.tick;
            unseen++;
            if (!ours.has(index)) yield* log(`fight not over: praying ${PRAYERS[index]}`);
            ours.add(index);
            yield* send({ type: 'togglePrayer', prayerIndex: index, reason: `${PRAYERS[index]} on` });
            // The click drops the bot's own target, as a flick's does.
            const retarget = reattack(s) ? fightTarget(s) : undefined;
            if (retarget) yield* send({ type: 'interactNpc', ...retarget });
        },
    };
    const flick = prayerFlickGuard(FLICK_PRAYERS, key, undefined, { reattack });
    const flickAfter: TaskGuard = {
        ...flick,
        // A flick on a state that does not show a change of prayer yet would click the old one on, and so the new one off.
        when: (s, ctx) => s.tick - sentAt >= PRAYER_LAND_TICKS && flick.when(s, ctx),
    };
    return {
        guards: [protect, flickAfter],
        left,
        handOn,
        *off(ctx, keepDialog) {
            if (ours.size === 0) return;
            for (let n = 0; n < PRAYER_LAND_TICKS; n++) {
                const { tick } = ctx.state();
                if (tick - sentAt >= PRAYER_LAND_TICKS && !flickInFlight(key, tick)) break;
                yield* ticks(1);
            }
            for (const name of left(ctx.state())) {
                if (held && prayerIndex(name) === wayPrayerAt(ctx.state())) continue;
                if (keepDialog && ctx.state().dialog.isOpen) {
                    yield* log(`dialog open, leaving ${name} on`);
                    return;
                }
                const r = yield* setPrayer(ctx, name, false);
                if (!r.ok) yield* log(`could not turn ${name} off: ${r.message}`);
            }
        },
    };
}
