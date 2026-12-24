// The bank stops of a walk: for an obj a crossing needs (bankHop), or for the runes of a cast made there (fetchHop).
import type { BotWorldState } from '../../../sdk/types';
import { log, type Op } from '../../core/op';
import { BANK_STAND_RADIUS } from '../../lib/banks';
import { chebyshev } from '../../lib/connectors';
import { inFight } from '../../lib/interrupts';
import { configId } from '../../lib/packs';
import { countItemId, INVENTORY_SLOTS } from '../../lib/util';
import type { Hop } from '../../lib/walk-graph';
import {
    BANK_TRANSFER_WAIT_TICKS,
    CLOSE_BANK_WAIT_TICKS,
    OPEN_BANK_WAIT_TICKS,
    transfer,
    TRANSFER_ATTEMPTS,
    withBank,
    withdraw,
} from '../bank';
import type { ActionContext } from '../context';
import { CAST_CLICKS, TELEPORT_WAIT_TICKS, TELEPORTS } from '../teleport';
import { hopName, type Learned } from './learned';
import { posOf } from './legs';
import { runMemory, type Unspent } from './run-memory';
import { spellHop } from './spell-hop';
import { leavesKept, shunBank } from './spells';

/** A stop at a bank at its worst: the open, `waits` transfers waited for, the close. */
export const bankStopTicks = (waits: number): number =>
    OPEN_BANK_WAIT_TICKS + waits * BANK_TRANSFER_WAIT_TICKS + CLOSE_BANK_WAIT_TICKS;

/** A fetched cast's hop at its worst: the bank (its runes go in one transfer, sent again once) and the cast. */
export const FETCH_HOP_TICKS = bankStopTicks(TRANSFER_ATTEMPTS) + CAST_CLICKS + TELEPORT_WAIT_TICKS;

export type BankStop = Extract<Hop, { kind: 'bank' }>;
export type SpellCast = Extract<Hop, { kind: 'spell' }>;

/** The cast a bank stop takes the runes for (fetchWay), or undefined: a stop for what a crossing needs (planWay). */
export function castAfter(hops: readonly Hop[] | undefined, stop: Hop): SpellCast | undefined {
    const next = stop.kind === 'bank' ? hops?.[hops.indexOf(stop) + 1] : undefined;
    return next?.kind === 'spell' ? next : undefined;
}

/**
 * A bank detour's hop: opens the bank and withdraws what the way on needs. An obj the bank turns out not to hold (or a
 * bank that does not open) is noted absent, so the walk plans again without it: the stop counts as made either way.
 */
export function* bankHop(ctx: ActionContext, h: BankStop, rec: Learned): Op<true> {
    const name = hopName(h);
    const r = yield* withBank(
        ctx,
        (function* (): Op<void> {
            for (const w of h.withdraw) {
                const id = configId('obj', w.obj);
                const item = ctx.state().bank.items.find(i => i.id === id);
                if (!item) {
                    rec.absent.add(w.obj);
                    yield* log(`walk: ${name} holds no ${w.obj}; planning without it`);
                    continue;
                }
                const got = yield* withdraw(ctx, item, Math.min(w.count, item.count));
                if (got.ok) yield* log(`walk: withdrew ${got.amountWithdrawn} ${item.name} at ${name}`);
                else {
                    rec.absent.add(w.obj);
                    yield* log(`walk: withdrawing ${item.name} at ${name}: ${got.message}`);
                }
            }
        })(),
    );
    if (r.ok) return true;
    for (const w of h.withdraw) rec.absent.add(w.obj);
    yield* log(`walk: ${name} did not open (${r.message}); planning without it`);
    return true;
}

/** What of the fetched runes the pack still holds over what it held before them. */
const stillHeld = (s: BotWorldState, { runes }: Unspent) =>
    runes.map(r => ({ ...r, count: Math.min(r.count, countItemId(s, r.id) - r.before) })).filter(r => r.count > 0);

/**
 * Puts back what a fetched cast did not spend, so that the step after the walk finds the slots it had. Away from the bank,
 * or when it does not take them (transfer sends again once), the runes stay in the pack and the log says so (`runesLeft`): a later walk casts with them.
 */
export function* putBack(ctx: ActionContext, reserve: number): Op<void> {
    const run = runMemory(ctx);
    const owed = run.unspent;
    if (!owed) return;
    const me = ctx.state().player;
    const here = !!me && me.level === owed.stand.level && chebyshev(posOf(me), owed.stand) <= BANK_STAND_RADIUS;
    let left = stillHeld(ctx.state(), owed);
    const ticks = ctx.stepTicksLeft();
    const list = () => left.map(r => `${r.count} ${r.name}`).join(', ');
    if (left.length && here) {
        // no time in this step: the next one's walk does it
        if (ticks !== undefined && ticks - reserve < bankStopTicks(TRANSFER_ATTEMPTS)) return;
        const what = list();
        yield* withBank(
            ctx,
            (function* (): Op<void> {
                const { inventory } = ctx.state();
                const moves = left.flatMap(r => {
                    const deposit = inventory.find(i => i.id === r.id);
                    return deposit ? [{ deposit, amount: r.count }] : [];
                });
                yield* transfer(ctx, moves);
            })(),
        );
        left = stillHeld(ctx.state(), owed);
        if (!left.length) yield* log(`walk: put back ${what}`);
    }
    if (left.length) yield* log(`walk: ${list()} from the bank left in the pack`, { runesLeft: left.map(r => r.name) });
    run.unspent = undefined;
}

/**
 * The bank stop and the cast it is for (fetchWay), as one hop. The open bank is asked for the whole order, the later legs'
 * runes and the slots before anything is taken, and a fight that has begun by then, or before the cast, ends it. What was
 * taken and not spent goes back (putBack). Returns whether the bot was cast away; the walk goes for no other
 * runes after one that failed, but by a record that was wrong, which it corrects.
 */
export function* fetchHop(
    ctx: ActionContext,
    h: BankStop,
    cast: SpellCast,
    rec: Learned,
    reserve: number,
): Op<boolean> {
    const spell = TELEPORTS[cast.spell];
    const name = hopName(h);
    const keep = typeof rec.spells === 'object' && 'keep' in rec.spells ? rec.spells.keep : {};
    const FIGHT = 'in a fight';
    /** Takes the runes, all or (short of a transfer that fails) none; returns why not. */
    function* take(): Op<string | undefined> {
        const s = ctx.state();
        if (inFight(s)) return FIGHT;
        const rows = h.withdraw.map(w => ({ ...w, item: s.bank.items.find(i => i.id === configId('obj', w.obj)) }));
        const short = rows.filter(r => (r.item?.count ?? 0) < r.count).map(r => r.obj);
        if (short.length) {
            for (const obj of short) rec.absent.add(obj);
            rec.noFetch = false;
            return `it is short of ${short.join(', ')}`;
        }
        const banked = (rune: string) => s.bank.items.find(i => i.name === rune)?.count ?? 0;
        if (!leavesKept(s, spell, keep, banked)) return 'its runes are kept for a later leg';
        const order = rows.flatMap(({ item, count }) => (item ? [{ item, count }] : []));
        const slots = order.filter(o => !countItemId(s, o.item.id)).length;
        if (slots > INVENTORY_SLOTS - s.inventory.length) return 'the pack has no room';
        runMemory(ctx).unspent = {
            stand: h.stand,
            runes: order.map(({ item: { id, name: rune }, count }) => ({
                id,
                name: rune,
                count,
                before: countItemId(s, id),
            })),
        };
        const got = yield* transfer(
            ctx,
            order.map(({ item, count }) => ({ withdraw: item, amount: count })),
        );
        return got.find(g => !g.ok)?.message;
    }
    rec.noFetch = true;
    let why: string | undefined = inFight(ctx.state()) ? FIGHT : undefined;
    if (!why) {
        const r = yield* withBank(ctx, take());
        why = r.ok ? r.value : `it did not open (${r.message})`;
    }
    if (!why && inFight(ctx.state())) why = FIGHT;
    if (!why) {
        yield* log(`walk: withdrew ${h.withdraw.map(w => `${w.count} ${w.obj}`).join(', ')} at ${name}`);
        if (yield* spellHop(ctx, cast, rec)) {
            runMemory(ctx).unspent = undefined;
            return true;
        }
    } else {
        rec.failed = `${name}, for ${spell.name}: ${why}`;
        yield* log(`walk: ${rec.failed}; planning without it`);
    }
    // a record that was wrong is right now: the bank has been seen open
    if (rec.noFetch) shunBank(ctx, h.stand);
    yield* putBack(ctx, reserve);
    return false;
}
