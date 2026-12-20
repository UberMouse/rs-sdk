// Checks and steps several tasks share word for word: the preflight refusals for a skill level and for taking more
// of an item than the inventory holds, opening a conversation with an NPC, and stopping on a full inventory.
import type { BotWorldState, NearbyNpc } from '../../sdk/types';
import type { ActionContext } from '../actions/context';
import { startTalk } from '../actions/talk';
import { log, type Op, ticks } from '../core/op';
import { MISSING_WAIT_TICKS, type ReasonStreak } from './streak';
import type { Step, TaskContext } from './task';
import { countItems, exactName, findSkill } from './util';

/**
 * Why the bot's base `skill` level is below `need` for `what` ("<what> needs <skill> <need>, bot has <level>"),
 * or that the state has no such skill; null when it is high enough. `verb` reads "need" after a plural `what`.
 */
export function refuseSkillLevel(
    s: BotWorldState,
    skill: string,
    need: number,
    what: string,
    verb = 'needs',
): string | null {
    const k = findSkill(s, skill);
    if (!k) return `no ${skill} skill in state`;
    if (k.baseLevel < need) return `${what} ${verb} ${skill.toLowerCase()} ${need}, bot has ${k.baseLevel}`;
    return null;
}

/**
 * Why the entries ask to `verb` (deposit, sell) an item the inventory lacks, or more of it than it holds summed over
 * its entries, or list it again beside an entry with no count (all); null when the inventory covers them.
 */
export function refuseOverdraw(
    entries: readonly { item: string; count?: number }[],
    s: BotWorldState,
    verb: string,
): string | null {
    const requested = new Map<string, { entries: number; all: boolean; total: number }>();
    for (const t of entries) {
        const have = countItems(s, exactName(t.item));
        if (have === 0) return `cannot ${verb} ${t.item}: not in inventory`;
        const key = t.item.toLowerCase();
        const acc = requested.get(key) ?? { entries: 0, all: false, total: 0 };
        acc.entries++;
        acc.all ||= !t.count;
        acc.total += t.count ?? 0;
        requested.set(key, acc);
        if (acc.entries > 1 && acc.all)
            return `cannot ${verb} ${t.item}: listed more than once and an entry has no count (all)`;
        if (acc.total > have) return `cannot ${verb} ${acc.total} ${t.item}: only ${have} in inventory`;
    }
    return null;
}

/**
 * Starts a conversation with `npc` through its `option`: true once the dialog is open, else what the step returns.
 * No NPC counts a miss on `noNpc` (failing with `missing()` at its limit) and waits MISSING_WAIT_TICKS; a talk that
 * fails is logged and counted on `talkFails`.
 */
export function* openConversation(
    ctx: ActionContext & Parameters<ReasonStreak['missWith']>[0],
    npc: NearbyNpc | undefined,
    option: RegExp,
    o: { noNpc: ReasonStreak; talkFails: ReasonStreak; missing: () => { text: string; code?: string } },
): Op<true | { fail: string; code?: string } | undefined> {
    if (!npc) {
        const { text, code } = o.missing();
        const failed = o.noNpc.missWith(ctx, text);
        if (failed) return code ? { ...failed, code } : failed;
        yield* ticks(MISSING_WAIT_TICKS);
        return undefined;
    }
    o.noNpc.clear(ctx);
    const started = yield* startTalk(ctx, npc, option);
    if (!started.ok) {
        yield* log(`talking to ${npc.name} failed: ${started.message}`);
        return o.talkFails.missWith(
            ctx,
            `${o.talkFails.limit} tries to talk to ${npc.name} failed (last: ${started.message})`,
        );
    }
    o.talkFails.clear(ctx);
    return true;
}

/**
 * The step that ends the run when `onFull` is "stop" and the inventory is full: done with "inventory full: <held>
 * <noun>", or `emptyFail` when it holds none of what the task gathers.
 */
export function stopWhenFullStep<P extends { onFull: string }, M extends object>(
    noun: string,
    held: (ctx: TaskContext<P, M>) => number,
    emptyFail: (ctx: TaskContext<P, M>) => { fail: string },
): Step<P, M> {
    return {
        name: 'stop-full',
        when: ctx => ctx.params.onFull === 'stop' && ctx.inventoryFull(),
        run(ctx) {
            const n = held(ctx);
            return n === 0 ? emptyFail(ctx) : { done: `inventory full: ${n} ${noun}` };
        },
    };
}
