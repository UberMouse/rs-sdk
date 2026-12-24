import { z } from 'zod/v4';
import { shortestNameMatch } from '../../sdk/action-quantity';
import type { BankItem, BotAction, BotWorldState, InventoryItem } from '../../sdk/types';
import { workQueue } from '../actions/held-queue';
import {
    bankInView,
    bankShutOff,
    combineDeposits,
    BANK_TRANSFER_WAIT_TICKS,
    deposit,
    type DepositResult,
    type Move,
    type MoveResult,
    OPEN_BANK_WAIT_TICKS,
    onePerId,
    rowShares,
    transfer,
    withBank,
    withdraw,
    type WithdrawResult,
} from '../actions/bank';
import { EQUIP_WAIT_TICKS, equipAction } from '../actions/equip';
import { CLEANUP_CLOSE_WAIT_TICKS } from '../actions/modal';
import { walkTo } from '../actions/walk';
import { log, type Op, sendAll, wait } from '../core/op';
import { type Area, AreaSchema, refuseArea, WALK_TO_AREA_SILENT_TICKS, walkToArea } from '../lib/area';
import { accountOf } from '../lib/account';
import { BANK_STAND_RADIUS, type BankSite, bankArea, nearestBank, NO_BANK_REACHED } from '../lib/banks';
import {
    ableOf,
    describe as inWords,
    type Fill,
    type Intent,
    IntentSchema,
    isIntent,
    pattern as itemPattern,
    resolve,
    type Stock,
    tiers,
    toKeep,
    toTake,
    rivals,
    toFill,
    usable,
} from '../lib/intents';
import { heldCount, held as holds, isUnstrung, wornCount } from '../lib/items';
import { stacks } from '../lib/packs';
import { refuseOverdraw } from '../lib/preflight';
import { matcher, patternParam } from '../lib/spot';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { CastRuleSchema } from '../lib/cast-rule';
import { countItems, exactName, INVENTORY_SLOTS } from '../lib/util';
import { isInWilderness } from '../lib/wilderness';

/** Consecutive failed opens before the task fails. */
const OPEN_FAIL_LIMIT = 3;
/** How long the equips sent behind the last bank click get to show before they are sent again. */
export const WEAR_BEHIND_WAIT_TICKS = 2;
/** As far as `walkOut` may be: one client walk, which opens no doors. */
export const WALK_OUT_MAX_TILES = 40;
/** Walks to a far bank outlast the engine's default step timeout. */
const STEP_TIMEOUT_MS = 300_000;
/** One failed open changes nothing the watchdog sees: the open's wait, then withBank's close (a late-open wait and a second try). */
const OPEN_SILENT_TICKS = OPEN_BANK_WAIT_TICKS + 2 * CLEANUP_CLOSE_WAIT_TICKS + 1;
const OPEN_FAILS = failStreak({ name: 'openFails', limit: OPEN_FAIL_LIMIT, worstTicks: OPEN_SILENT_TICKS });
/** The walks to the area and the opens: the task's own reason must surface, not `stuck`. */
const SILENT = [WALK_TO_AREA_SILENT_TICKS, OPEN_FAILS];

const Params = z.object({
    area: AreaSchema.optional().describe(
        'Where to bank: the bot walks here first. Omit it to walk to the bank the fewest run ticks away by the world index (lib/banks.ts: any bank site the bot can reach, through the doors its levels open and the Al Kharid toll if it carries 10 coins; quest-gated banks are never picked, as the bot state shows no quests), or not at all with a bank booth, bank chest or banker already in view. Draynor is never picked (dark wizards): pass it as an explicit area.',
    ),
    deposit: z
        .array(
            z.object({
                item: z
                    .string()
                    .min(1)
                    .describe('The inventory item to deposit, by its exact name (whole name, case-insensitive).'),
                count: z
                    .number()
                    .int()
                    .positive()
                    .optional()
                    .describe('How many to deposit; omit to deposit all of that item.'),
            }),
        )
        .default([])
        .describe('Inventory items to deposit.'),
    depositAllExcept: z
        .array(z.union([z.string().min(1), IntentSchema]))
        .optional()
        .describe(
            'Names to keep, or an intent (`{ best: "axe" }`: the best one held stays, a worse one in the pack is banked): deposits every inventory item whose exact name (whole name, case-insensitive) is not listed, so tools stay. Worn gear is untouched.',
        ),
    toEat: z
        .boolean()
        .default(false)
        .describe(
            'What it withdraws is eaten beside the bank by the run after it: the low-HP guard does not eat from the first piece on, shutting the bank on the rest. For a bank the bot stands at.',
        ),
    toRead: z
        .boolean()
        .default(false)
        .describe(
            'The bank is opened to see what it holds: at low HP with no food the trip goes on, as it does for a withdrawal. For a bank in view: nothing flees on the way to a far one.',
        ),
    withdraw: z
        .array(
            z.union([
                IntentSchema.describe(
                    'One of the best the bank holds, when better than what is held or worn; a worse one in the pack is banked for it. None better, or no room: skipped.',
                ),
                z.object({
                    fill: IntentSchema.describe('What to take of, best first.'),
                    count: z.number().int().positive().describe('How many to hold in all, of every kind that serves.'),
                    leave: z
                        .array(
                            z.object({
                                item: z.string().min(1).describe('The exact name.'),
                                count: z.number().int().positive().describe('How many stay in the bank.'),
                            }),
                        )
                        .default([])
                        .describe('What stays banked for something later.'),
                }),
                z.object({
                    item: z
                        .string()
                        .min(1)
                        .describe('The bank item to withdraw, by its exact name (whole name, case-insensitive).'),
                    count: z
                        .number()
                        .int()
                        .positive()
                        .describe('How many to withdraw. Fails when the bank holds fewer, unless `upTo`.'),
                    ids: z
                        .array(z.number().int())
                        .min(1)
                        .optional()
                        .describe(
                            'Take only the items of that name with one of these obj ids, for names several items share (every unfinished potion is "Unfinished potion").',
                        ),
                    upTo: z
                        .boolean()
                        .default(false)
                        .describe(
                            'Take the lesser of `count`, what the open bank lists (a same-trip deposit of the item counts) and what the inventory can take (its free slots; a stackable item per the obj configs needs one free slot, or none if a stack is held). An item the bank holds none of, or that has no room, is skipped, not a failure; a short or skipped entry is named in the done reason.',
                        ),
                    fillTo: z
                        .object({
                            items: z
                                .array(z.string().min(1))
                                .min(1)
                                .describe('The kinds that make up the shared total.'),
                            count: z.number().int().positive().describe('The total to hold of them.'),
                        })
                        .optional()
                        .describe(
                            "Only the shortfall: take no more than `count` minus what the inventory holds of `items` (exact names, whole name, case-insensitive; this entry's item included), so entries for several kinds of one thing (fish) share one total, in order. Only with `upTo`; a full total skips the entry.",
                        ),
                }),
            ]),
        )
        .default([])
        .describe('Bank items to withdraw.'),
    asNotes: z
        .boolean()
        .default(false)
        .describe(
            'Take every `withdraw` entry as bank notes, one slot however many; what has no note (runes, coins) comes as itself. Not for `kit`, nor for an entry `wear` puts on.',
        ),
    kit: z
        .array(
            z.object({
                item: z
                    .union([patternParam('An item to end up holding, pack plus worn gear, by its name.'), IntentSchema])
                    .describe(
                        'An item to end up holding, pack plus worn gear: by its name, or the best an intent means.',
                    ),
                count: z.number().int().positive().default(1).describe('How many of it to hold.'),
                optional: z
                    .boolean()
                    .default(false)
                    .describe('Skip the entry, with a log line, when the bank holds no item of that name at all.'),
            }),
        )
        .default([])
        .describe(
            "Items to hold when done (a plan's tools): each one the bot holds fewer of is withdrawn from the bank, the banked item of that name with most in stock, as many as it lacks; of an intent the best one, when better than what is held, or with a `count` as many as it lacks, best first. When the pack has no room, deposits one other item at a time (never one that matches a kit or `keep` entry) until it has. Fails when the bank holds too few of a non-optional entry, or fewer than needed of an optional one it has some of. Runs last, after the deposits and withdrawals.",
        ),
    keep: z
        .array(patternParam('A pack item `kit` must not deposit to make room.'))
        .default([])
        .describe('Pack items `kit` may not deposit to make room, besides the kit items themselves.'),
    walkOut: z
        .object({
            x: z.number().int().describe('Tile x of the walk click.'),
            z: z.number().int().describe('Tile z of the walk click.'),
        })
        .optional()
        .describe(
            `A tile on the way of what comes next: its walk click goes out behind the last bank click, in the same tick, and shuts the bank. The task does not wait to arrive. At most ${WALK_OUT_MAX_TILES} tiles (one client walk, which opens no doors) from \`area\`, else refused; without \`area\`, from the bot, else not sent. Not sent either when the last operation is \`kit\` or the last ones have nothing to move; what comes next then walks as usual.`,
        ),
    wear: z
        .array(z.string().min(1))
        .default([])
        .describe(
            'Items to have on when done, by exact name (whole name, case-insensitive): ones already held are equipped behind the last bank click, ones this trip withdraws right after they arrive. One already worn by that name is left alone; a name neither worn, held nor matched by `withdraw` or `kit` is refused. A held one that `depositAllExcept` does not keep is banked, not worn.',
        ),
    spells: CastRuleSchema.default(false).describe(
        'Let the walk to the bank cast a spellbook teleport (Lumbridge, Varrock, ...) when it saves a long walk. The walk spends the runes held, including the reserve a plan keeps: set it when the caller owns the rune supply.',
    ),
});

type BankParams = z.infer<typeof Params>;
interface BankMemory {
    /** How many of the task's operations (see `operationsOf`) have gone through, in order. */
    opsMade: number;
    /**
     * The deposits and withdrawals under way, by operation index: how many of its item the inventory held before
     * the first send. An abort can land after the transfer did, so a resumed step counts what moved
     * since then and sends only the rest.
     *
     * The baseline is the inventory count, so it is approximate when a guard's eat consumes the very
     * item being banked between the abort and the resume: a deposit then looks that much further along
     * than it is and under-delivers by the eaten amount, and a withdrawal looks that much less along and
     * over-pulls by it (the inventory still ends at the requested count). Neither exceeds the op's
     * amount. Comparing against the bank-side count would not see the eat, but it is only published
     * while the bank is open and noted withdrawals change it by name, so the inventory count is kept.
     */
    inFlight: Record<number, number>;
    /** Without `area`: the bank picked at the first walk, kept so the choice cannot flip mid-walk. */
    chosen: BankSite | null;
    /** `upTo` entries that came up short or were skipped, for the done reason. Pushed when an entry ends, so an abort never records one twice. */
    upToShort: string[];
    /** Equips went behind the last bank click: they get a moment to show before any is sent again. */
    wornBehind: boolean;
}
type Ctx = TaskContext<BankParams, BankMemory>;
type Operation =
    | { kind: 'deposit'; item: string; count?: number }
    | { kind: 'depositAllExcept'; keep: (string | Intent)[] }
    | { kind: 'best'; intent: Intent }
    | ({ kind: 'fill' } & Fill)
    | {
          kind: 'withdraw';
          item: string;
          count: number;
          ids?: number[];
          upTo: boolean;
          fillTo?: { items: string[]; count: number };
      }
    | { kind: 'kit'; kit: { item: string | Intent; count: number; optional: boolean }[]; keep: string[] };

/** Deposits first, then withdrawals, so freed slots can be refilled in one trip. */
const operationsOf = (params: BankParams): Operation[] => [
    ...params.deposit.map(d => ({ kind: 'deposit' as const, ...d })),
    ...(params.depositAllExcept ? [{ kind: 'depositAllExcept' as const, keep: params.depositAllExcept }] : []),
    ...params.withdraw.map(w =>
        isIntent(w)
            ? { kind: 'best' as const, intent: w }
            : 'fill' in w
              ? { kind: 'fill' as const, ...w }
              : { kind: 'withdraw' as const, ...w },
    ),
    ...(params.kit.length ? [{ kind: 'kit' as const, kit: params.kit, keep: params.keep }] : []),
];

/** The next operation to make, or undefined when all are made. */
const nextOp = (ctx: Ctx): Operation | undefined => operationsOf(ctx.params)[ctx.memory.opsMade];

/** `i` is the entry's item: its whole name, and one of its `ids` when it lists them. */
const isItem = (op: { item: string; ids?: number[] }, i: { name: string; id: number }): boolean =>
    exactName(op.item).test(i.name) && (op.ids?.includes(i.id) ?? true);

/** Noted, a withdrawal arrives under the note's own id, so `ids` (the banked item's) tells nothing in the pack. */
const inPack = (ctx: Ctx, op: { kind: string; item: string; ids?: number[] }): { item: string; ids?: number[] } =>
    op.kind === 'withdraw' && ctx.params.asNotes ? { item: op.item } : op;

const heldOf = (inventory: readonly InventoryItem[], op: { item: string; ids?: number[] }): number =>
    inventory.reduce((n, i) => n + (isItem(op, i) ? i.count : 0), 0);

/**
 * How many of operation `index` an earlier, aborted run already moved (out of the inventory for a deposit, into it
 * for a withdrawal) since the baseline it recorded before its first send; undefined when it recorded none. Never
 * negative: an eat between the abort and the resume (the item is food) must not make the resumed step ask for more
 * than the operation.
 */
function movedBefore(ctx: Ctx, index: number, kind: 'deposit' | 'withdraw', held: number): number | undefined {
    const before = ctx.memory.inFlight[index];
    if (before === undefined) return undefined;
    return Math.max(0, kind === 'deposit' ? before - held : held - before);
}

/**
 * Records an `upTo` entry that came up short for the done reason: `<item> <got>/<count>`, or `<item> skipped (<why>)`
 * when none of it was got (`why` is read only then, so a caller that got some omits it).
 */
function noteUpToShort(ctx: Ctx, op: { item: string; count: number }, got: number, why?: string): void {
    ctx.memory.upToShort.push(got > 0 ? `${op.item} ${got}/${op.count}` : `${op.item} skipped (${why})`);
}

/** The pack and the bank as the moves of a round leave them: what the next operation of the round is worked out on. */
interface View {
    inventory: InventoryItem[];
    bank: readonly BankItem[];
}

/**
 * How many of an item the inventory can take: unlimited when it stacks and a stack is already held (no slot)
 * or a slot is free (one slot whatever the count); otherwise its free slots. Stackability is the obj config's,
 * read from the id of the banked or carried rows of that name. A note (`asNotes`) always stacks.
 */
function inventoryRoom(s: View, pattern: RegExp, asNotes = false): number {
    const free = Math.max(0, INVENTORY_SLOTS - s.inventory.length);
    if (asNotes) return free > 0 || s.inventory.some(i => pattern.test(i.name) && stacks(i.id)) ? Infinity : 0;
    const rows = [...s.inventory, ...s.bank].filter(i => pattern.test(i.name));
    if (!rows.some(i => stacks(i.id))) return free;
    const held = s.inventory.some(i => pattern.test(i.name) && stacks(i.id));
    return held || free > 0 ? Infinity : 0;
}

/** One operation worked out: the moves it sends (none for one already made or skipped) and what it makes of them. */
interface Planned {
    /** The item names (lower case) its moves change: a round names each once. */
    names: string[];
    moves: Move[];
    /** Logs the operation; a failure message, or null when it went through. */
    finish(results: MoveResult[]): Op<string | null>;
}

const nothingToSend = (message: string, after?: () => void): Planned => ({
    names: [],
    moves: [],
    *finish() {
        yield* log(message);
        after?.();
        return null;
    },
});

/** A deposit of all of each item id named `name`: one move an id. */
const allOfEach = (view: View, pattern: RegExp): InventoryItem[] =>
    onePerId(view.inventory.filter(i => pattern.test(i.name)));

function planDeposit(
    ctx: Ctx,
    index: number,
    op: Extract<Operation, { kind: 'deposit' }>,
    view: View,
): Planned | string {
    const moved = movedBefore(ctx, index, 'deposit', heldOf(ctx.state().inventory, op));
    // A resumed deposit-all is done once none is left; a counted one sends only the remainder.
    const amount = op.count === undefined ? 'all' : op.count - (moved ?? 0);
    const pattern = exactName(op.item);
    const left = countItems(view, pattern);
    if (moved !== undefined && (amount === 'all' ? left === 0 : amount <= 0))
        return nothingToSend(`deposit ${op.item}: ${moved} already deposited before the step was cut off`);
    const one = shortestNameMatch(view.inventory, pattern);
    const items = amount === 'all' ? allOfEach(view, pattern) : one ? [one] : [];
    if (items.length === 0)
        return `deposit ${op.item} failed (item-not-found): Item not found in inventory: ${pattern}`;
    return {
        names: [op.item.toLowerCase()],
        moves: items.map(i => ({ deposit: i, amount })),
        *finish(results) {
            const r = combineDeposits(items, results as DepositResult[]);
            yield* log(`deposit ${op.item}: ${r.message}`);
            return r.ok ? null : `deposit ${op.item} failed (${r.reason}): ${r.message}`;
        },
    };
}

/** What an intent may take: an unstrung bow has the strung one's name, and is no bow. */
const usableRows = (view: View): View => ({
    inventory: view.inventory,
    bank: view.bank.filter(i => !isUnstrung(i.id)),
});
/** What an intent is resolved against: the pack and the bank of `view`, and the worn gear. */
const stockOf = (ctx: Ctx, view: View): Stock => ({
    ...ableOf(ctx.state()),
    held: name =>
        countItems({ inventory: view.inventory.filter(i => !isUnstrung(i.id)) }, exactName(name)) +
        wornCount(ctx.state(), exactName(name)),
    bank: name => usableRows(view).bank.reduce((n, i) => n + (exactName(name).test(i.name) ? i.count : 0), 0),
});

/** The better one banked comes out and the worse ones in the pack go in. Resumes by itself: once it is held, nothing is better. */
function planBest(ctx: Ctx, { intent }: Extract<Operation, { kind: 'best' }>, view: View): Planned {
    const item = toTake(intent, stockOf(ctx, view));
    if (item === undefined) return nothingToSend(`withdraw best ${intent.best}: none better in the bank`);
    const worse = allOfEach(view, itemPattern(rivals(intent)));
    if (worse.length === 0 && inventoryRoom(view, exactName(item)) < 1)
        return nothingToSend(`withdraw best ${intent.best}: ${item} skipped, no free inventory slot`, () =>
            noteUpToShort(ctx, { item, count: 1 }, 0, 'no free inventory slot'),
        );
    return {
        names: [item, ...worse.map(i => i.name)].map(n => n.toLowerCase()),
        moves: [
            ...worse.map(i => ({ deposit: i, amount: 'all' as const })),
            ...withdrawalRows({ item }, usableRows(view), 1),
        ],
        *finish(results) {
            for (const r of results)
                if (!r.ok) return `withdraw best ${intent.best} (${item}) failed (${r.reason}): ${r.message}`;
            yield* log(`withdraw best ${intent.best}: ${item}${worse.map(i => `, ${i.name} banked`).join('')}`);
            return null;
        },
    };
}

/** Several kinds in turn until `count` are held in all. Resumes by itself: what is held counts. */
function planFill(ctx: Ctx, op: Extract<Operation, { kind: 'fill' }>, view: View): Planned {
    const said = `fill ${op.fill.best} x${op.count}`;
    const { asNotes } = ctx.params;
    const wanted = toFill(op, stockOf(ctx, view));
    const after: View = { ...view };
    const moves: Move[] = [];
    const taken = wanted.flatMap(({ item, count }) => {
        const amount = Math.min(count, inventoryRoom(after, exactName(item), asNotes));
        if (amount <= 0) return [];
        const rows = withdrawalRows({ item }, usableRows(after), amount);
        applyMoves(after, rows, asNotes);
        moves.push(...rows);
        return [{ item, amount }];
    });
    const held = view.inventory.reduce((n, i) => n + (itemPattern(op.fill).test(i.name) ? i.count : 0), 0);
    const got = held + taken.reduce((n, t) => n + t.amount, 0);
    const note = () => {
        const full = taken.length < wanted.length ? 'no free inventory slot' : 'bank held none';
        if (got < op.count) noteUpToShort(ctx, { item: op.fill.best, count: op.count }, got, full);
    };
    if (!moves.length) return nothingToSend(`${said}: ${held} held, none taken`, note);
    return {
        names: taken.map(t => t.item.toLowerCase()),
        moves,
        *finish(results) {
            const failed = results.find(r => !r.ok);
            if (failed) return `${said} failed (${failed.reason}): ${failed.message}`;
            yield* log(`${said}: ${taken.map(t => `${t.item} x${t.amount}`).join(', ')}`);
            note();
            return null;
        },
    };
}

/** Resumes by itself: a name already deposited is no longer in the inventory. */
function planDepositAllExcept(ctx: Ctx, op: Extract<Operation, { kind: 'depositAllExcept' }>, view: View): Planned {
    const stock = stockOf(ctx, view);
    const keep = op.keep.flatMap(k => (isIntent(k) ? (toKeep(k, stock) ?? []) : k));
    const names = [...new Set(view.inventory.map(i => i.name))].filter(
        name => !keep.some(k => exactName(k).test(name)),
    );
    const groups = names.map(name => ({ name, items: allOfEach(view, exactName(name)) }));
    return {
        names: names.map(n => n.toLowerCase()),
        moves: groups.flatMap(g => g.items.map(i => ({ deposit: i, amount: 'all' as const }))),
        *finish(results) {
            let at = 0;
            for (const { name, items } of groups) {
                const r = combineDeposits(items, results.slice(at, (at += items.length)) as DepositResult[]);
                yield* log(`deposit ${name}: ${r.message}`);
                if (!r.ok) return `deposit ${name} failed (${r.reason}): ${r.message}`;
            }
            return null;
        },
    };
}

/**
 * The bank rows a withdrawal of `amount` takes from, in order: with `ids` each listed row, else one row for each
 * item id that carries the name (every grimy herb is "Herb").
 */
function withdrawalRows(op: { item: string; ids?: number[] }, view: View, amount: number): Move[] {
    const banked = view.bank.filter(i => isItem(op, i));
    return rowShares(op.ids ? banked : onePerId(banked), amount);
}

function planWithdraw(
    ctx: Ctx,
    index: number,
    op: Extract<Operation, { kind: 'withdraw' }>,
    view: View,
): Planned | string {
    const moved = movedBefore(ctx, index, 'withdraw', heldOf(ctx.state().inventory, inPack(ctx, op))) ?? 0;
    const want = op.count - moved;
    if (want <= 0)
        return nothingToSend(
            `withdraw ${op.item} x${op.count}: ${moved} already withdrawn before the step was cut off`,
        );
    const pattern = exactName(op.item);
    const have = view.bank.reduce((n, i) => n + (isItem(op, i) ? i.count : 0), 0);
    if (op.upTo && have === 0) {
        return nothingToSend(
            moved > 0
                ? `withdraw ${op.item} x${op.count} (up to): ${moved} already withdrawn, the bank holds no more`
                : `withdraw ${op.item} x${want} (up to): skipped, the bank holds none`,
            () => noteUpToShort(ctx, op, moved, 'bank held none'),
        );
    }
    if (have < want && !op.upTo) return `bank holds ${have} ${op.item}, need ${want}`;
    const room = op.upTo ? inventoryRoom(view, pattern, ctx.params.asNotes) : Infinity;
    // A shared total (`fillTo`): what the inventory holds of the kinds counts, including this run's earlier entries.
    const short = op.fillTo
        ? op.fillTo.count - op.fillTo.items.reduce((n, k) => n + countItems(view, exactName(k)), 0)
        : Infinity;
    if (short <= 0)
        return nothingToSend(
            `withdraw ${op.item} x${want} (up to): skipped, the shared total of ${op.fillTo!.count} is held`,
            () => noteUpToShort(ctx, op, moved, 'total held'),
        );
    const amount = Math.min(want, have, room, short);
    if (amount === 0)
        return nothingToSend(`withdraw ${op.item} x${want} (up to): skipped, no free inventory slot`, () =>
            noteUpToShort(ctx, op, moved, 'no free inventory slot'),
        );
    const moves = withdrawalRows(op, view, amount);
    return {
        names: [op.item.toLowerCase()],
        moves,
        *finish(results) {
            const rows = results as WithdrawResult[];
            const got = rows.reduce((n, r) => n + r.amountWithdrawn, 0);
            const failed = rows.find(r => !r.ok);
            const message =
                rows.length === 1
                    ? rows[0]!.message
                    : `Withdrew ${op.item} x${got} across ${rows.length} bank slots${failed ? `; ${failed.message}` : ''}`;
            yield* log(`withdraw ${op.item} x${amount}: ${message}`);
            if (failed) return `withdraw ${op.item} x${amount} failed (${failed.reason}, got ${got}): ${message}`;
            if (moved + amount < op.count) noteUpToShort(ctx, op, moved + amount);
            return null;
        },
    };
}

/** The view once `moves` have gone through. */
function applyMoves(view: View, moves: readonly Move[], asNotes = false): void {
    for (const m of moves) {
        if ('deposit' in m) {
            const { id } = m.deposit;
            let left = m.amount === 'all' ? Infinity : m.amount;
            view.inventory = view.inventory.flatMap(i => {
                if (i.id !== id || left <= 0) return [i];
                const taken = Math.min(left, i.count);
                left -= taken;
                return taken < i.count ? [{ ...i, count: i.count - taken }] : [];
            });
            continue;
        }
        const { id, name, count } = m.withdraw;
        const amount = m.amount === 'all' ? count : m.amount;
        const held = view.inventory.find(i => i.id === id);
        const added = (n: number, at: number): InventoryItem => ({
            id,
            name,
            count: n,
            slot: at,
            optionsWithIndex: [],
        });
        if (!asNotes && !stacks(id)) {
            for (let n = 0; n < amount; n++) view.inventory = [...view.inventory, added(1, view.inventory.length)];
        } else if (held) view.inventory = view.inventory.map(i => (i === held ? { ...i, count: i.count + amount } : i));
        else view.inventory = [...view.inventory, added(amount, view.inventory.length)];
    }
}

/**
 * The operations whose moves can go in one send, from the next one on: up to the kit, one that would fail, or one
 * that changes an item an earlier one of the round does (its count could not be told apart). `failure` is the next
 * operation's own, with nothing before it left to send.
 */
function planRound(ctx: Ctx): { round: Planned[]; failure?: string } {
    const ops = operationsOf(ctx.params);
    const s = ctx.state();
    const view: View = { inventory: [...s.inventory], bank: s.bank.items };
    const touched = new Set<string>();
    const round: Planned[] = [];
    const first = ctx.memory.opsMade;
    for (let index = first; index < ops.length; index++) {
        const op = ops[index]!;
        if (op.kind === 'kit') break;
        // Before it is planned: what an earlier one deposits is not listed in the bank yet, so it would be skipped.
        const reads =
            op.kind === 'best'
                ? tiers(rivals(op.intent))
                : op.kind === 'fill'
                  ? tiers(op.fill)
                  : op.kind === 'depositAllExcept'
                    ? []
                    : [op.item];
        if (reads.some(n => touched.has(n.toLowerCase()))) break;
        const planned =
            op.kind === 'deposit'
                ? planDeposit(ctx, index, op, view)
                : op.kind === 'depositAllExcept'
                  ? planDepositAllExcept(ctx, op, view)
                  : op.kind === 'best'
                    ? planBest(ctx, op, view)
                    : op.kind === 'fill'
                      ? planFill(ctx, op, view)
                      : planWithdraw(ctx, index, op, view);
        if (typeof planned === 'string') return index === first ? { round, failure: planned } : { round };
        if (planned.names.some(n => touched.has(n))) break;
        for (const n of planned.names) touched.add(n);
        applyMoves(view, planned.moves, ctx.params.asNotes);
        round.push(planned);
    }
    return { round };
}

/** What a kit entry held short takes from the bank, and `why` when the bank holds none (`none`) or too few of it. */
function kitShort(ctx: Ctx, { item, count }: BankParams['kit'][number], view: View) {
    if (isIntent(item)) {
        const stock = stockOf(ctx, view);
        if (count > 1) {
            const takes = toFill({ fill: item, count }, stock);
            const held = usable(item, stock).reduce((n, i) => n + stock.held(i), 0);
            const got = held + takes.reduce((n, t) => n + t.count, 0);
            const why = `kit: ${got} ${inWords(item)} held and banked, need ${count}`;
            return { takes, ...(got < count && { why, none: takes.length === 0 }) };
        }
        const best = toTake(item, stock);
        const c = resolve(item, stock);
        if (c.from === 'none') return { takes: [], why: `kit: bank holds ${c.reason}`, none: true };
        return { takes: best === undefined ? [] : [{ item: best, count: 1 }] };
    }
    const re = matcher(item);
    const held = heldCount(ctx.state(), re);
    const [row] = view.bank.filter(i => re.test(i.name)).toSorted((x, y) => y.count - x.count);
    const lacks = count - held;
    if (lacks <= 0) return { takes: [] };
    if (row && row.count >= lacks) return { takes: [{ item: row.name, count: lacks }] };
    const why = `kit: bank holds ${row?.count ?? 0} ${item}, need ${lacks} more (held ${held})`;
    return { takes: [], why, none: !row };
}

/**
 * The kit: each entry held short is withdrawn, an intent's best (lib/intents.ts) or the banked row with the most in
 * stock, making room by depositing one non-kit item at a time. Stateless, so an aborted step that runs it again finds what already landed in the
 * state and sends only what is still missing.
 */
function* performKit(ctx: Ctx, op: Extract<Operation, { kind: 'kit' }>): Op<string | null> {
    const kept = [...op.kit.map(k => k.item), ...op.keep].map(k => (isIntent(k) ? itemPattern(k) : matcher(k)));
    for (const entry of op.kit) {
        const { inventory, bank } = ctx.state();
        const { takes, why, none } = kitShort(ctx, entry, { inventory, bank: bank.items });
        if (why && !(none && entry.optional)) return why;
        if (why) yield* log(`${why}: optional, skipped`);
        for (const take of takes) {
            const failed = yield* takeForKit(ctx, take, kept);
            if (failed) return failed;
        }
    }
    return null;
}
/** Withdraws it, one other item at a time deposited until there is room for all of it; the failure, or null. */
function* takeForKit(
    ctx: Ctx,
    { item, count }: { item: string; count: number },
    kept: readonly RegExp[],
): Op<string | null> {
    const exact = exactName(item);
    let lastMessage = 'nothing deposited';
    for (
        let made = 0;
        inventoryRoom({ inventory: ctx.state().inventory, bank: ctx.state().bank.items }, exact) < count;
        made++
    ) {
        if (made >= INVENTORY_SLOTS)
            return `kit: no room for ${item} x${count} after ${made} deposits (last: ${lastMessage})`;
        const extra = ctx.state().inventory.findLast(i => !kept.some(p => p.test(i.name)));
        if (!extra) return `kit: no room for ${item} x${count} and nothing to deposit`;
        const r = yield* deposit(ctx, exactName(extra.name));
        lastMessage = r.message;
        yield* log(`kit: deposit ${extra.name} for room: ${r.message}`);
        if (!r.ok) return `deposit ${extra.name} failed (${r.reason}): ${r.message}`;
    }
    const r = yield* withdraw(ctx, exact, count);
    yield* log(`kit: withdraw ${item} x${count}: ${r.message}`);
    return r.ok ? null : `withdraw ${item} x${count} failed (${r.reason}, got ${r.amountWithdrawn}): ${r.message}`;
}

/** The `wear` names not worn. */
const unworn = (ctx: Ctx, s: BotWorldState): string[] =>
    ctx.params.wear.filter(name => !s.equipment.some(i => exactName(name).test(i.name)));

/**
 * The `wear` items `s` holds and does not wear, each with the click that equips it, leaving out the obj ids in
 * `leaving`.
 */
function wearable(ctx: Ctx, s: BotWorldState, leaving: ReadonlySet<number> = new Set()) {
    return unworn(ctx, s).flatMap(name => {
        const [first] = s.inventory.flatMap(item => {
            if (!exactName(name).test(item.name) || leaving.has(item.id)) return [];
            const action = equipAction(item);
            return action ? [{ item, action }] : [];
        });
        return first ? [first] : [];
    });
}

/**
 * What goes behind the last click of the trip: the walk out, then the equips of held `wear` items. An equip changes
 * the pack count of its item and of what it replaces, which would misread a move of either, so an item the send
 * moves is left to the `wear` step, and so is everything when a worn id is moved: the state does not tell which worn
 * item an equip replaces.
 */
function behindBank(
    ctx: Ctx,
    moves: readonly Move[],
    walkOut: BankParams['walkOut'],
): (s: BotWorldState) => BotAction[] {
    const moving = new Set(moves.map(m => ('deposit' in m ? m.deposit.id : m.withdraw.id)));
    return s => {
        // A close shuts the bank only at the end of the tick, and the server refuses an equip under an open one:
        // with no walk to shut it at once, the `wear` step equips.
        if (!walkOut) return [];
        const swaps = s.equipment.some(e => moving.has(e.id));
        const equips = swaps ? [] : wearable(ctx, s, moving).map(w => w.action);
        return [{ type: 'walkTo', ...walkOut, running: true, reason: 'walk out of the bank' }, ...equips];
    };
}

/**
 * The operations still to make, in order, with the bank open; the first failure message ends them. Each round
 * sends every move it can at once (actions/bank.ts `transfer`), and the last one shuts the bank behind them, with the
 * walk out and the equips when asked for (`behindBank`).
 */
function* performRemaining(ctx: Ctx): Op<string | null> {
    const total = operationsOf(ctx.params).length;
    for (let op = nextOp(ctx); op; op = nextOp(ctx)) {
        if (op.kind === 'kit') {
            const failure = yield* performKit(ctx, op);
            if (failure) return failure;
            ctx.memory.opsMade++;
            continue;
        }
        const { round, failure } = planRound(ctx);
        if (failure) return failure;
        // The baselines are kept before the sends: an abort can land after they did.
        const first = ctx.memory.opsMade;
        const ops = operationsOf(ctx.params);
        for (const [n, planned] of round.entries()) {
            const made = ops[first + n]!;
            if (planned.moves.length > 0 && (made.kind === 'deposit' || made.kind === 'withdraw'))
                ctx.memory.inFlight[first + n] ??= heldOf(ctx.state().inventory, inPack(ctx, made));
        }
        const moves = round.flatMap(p => p.moves);
        const close = first + round.length === total;
        let { walkOut } = ctx.params;
        // With `area` preflight bounds it.
        if (close && walkOut && !ctx.params.area && ctx.distanceTo(walkOut.x, walkOut.z) > WALK_OUT_MAX_TILES) {
            yield* log(`walkOut (${walkOut.x},${walkOut.z}) is over ${WALK_OUT_MAX_TILES} tiles away: not sent`);
            walkOut = undefined;
        }
        const results = moves.length
            ? yield* transfer(ctx, moves, {
                  close,
                  asNote: ctx.params.asNotes,
                  behind: close ? behindBank(ctx, moves, walkOut) : undefined,
                  sentBehind: sent => {
                      if (sent.some(a => a.type === 'useInventoryItem')) ctx.memory.wornBehind = true;
                  },
                  walkBack: from =>
                      walkTo(ctx, from.x, from.z, 1, {
                          level: from.level,
                          reserveTicks: OPEN_BANK_WAIT_TICKS + BANK_TRANSFER_WAIT_TICKS,
                      }),
              })
            : [];
        let at = 0;
        for (const planned of round) {
            const failed = yield* planned.finish(results.slice(at, (at += planned.moves.length)));
            if (failed) return failed;
            delete ctx.memory.inFlight[ctx.memory.opsMade];
            ctx.memory.opsMade++;
        }
    }
    return null;
}

/** The bank to walk to without an `area`: the one already chosen (until a walk to it fails), else the nearest to the bot; undefined (no walk) with a bank in view and in reach, or no player. Off the surface it is the nearest by the world index's graph, which climbs out by the nearest known stairs, ladder or exit. */
function chosenSiteOf(ctx: Ctx): BankSite | undefined {
    if (ctx.memory.chosen) return ctx.memory.chosen;
    if (bankInView(ctx.state())) return undefined;
    const p = ctx.state().player;
    return p ? nearestBank({ level: p.level, x: p.worldX, z: p.worldZ }, accountOf(ctx.state())) : undefined;
}

/** Within the nearest bank's stand radius but shut off from the bank, by its wall or a closed door. */
const shutOffBeside = (ctx: Ctx, near: Area) =>
    !ctx.params.area && ctx.distanceTo(near.x, near.z) <= BANK_STAND_RADIUS && bankShutOff(ctx.state());

/**
 * Where to bank: the `area` param, else the nearest bank (see `chosenSiteOf`). Shut off beside it only the stand tile
 * itself will do: radius 1 has `walkToArea` walk to that very tile.
 */
function bankAreaOf(ctx: Ctx): Area | undefined {
    const { area } = ctx.params;
    if (area) return area;
    const site = chosenSiteOf(ctx);
    if (!site) return undefined;
    const near = bankArea(site);
    return shutOffBeside(ctx, near) ? { ...near, radius: 1 } : near;
}

export default defineTask({
    name: 'bank',
    description:
        'Walks to a bank, opens it, deposits, withdraws and closes it; done when every operation is made. ' +
        'Deposits run first (`deposit`, then `depositAllExcept`), then withdrawals, then `kit`, so freed slots can be refilled in one trip. ' +
        'It can leave walking (`walkOut`) with gear on (`wear`). ' +
        "A plan phase's carried item actions still to do are finished standing before the bank opens. " +
        `An \`upTo\` entry can share one total with others through \`fillTo\` (several kinds of fish up to N in all; it needs \`upTo\`). Never sells or drops. Fails (no looping) if the walk cannot get there, if the bank holds fewer of an item than asked (unless \`upTo\`), or after ${OPEN_FAIL_LIMIT} failed opens.`,
    outcomes: {
        'no-bank':
            'The bank would not open (with or without `area`), or, without `area`, the walk to the nearest bank failed.',
    },
    rules: [
        'Needs at least one of `deposit`, `depositAllExcept`, `withdraw` and `kit`.',
        'Every `deposit` item must be in the inventory, and its counts together (an entry without `count` means all) must not exceed what is held: an item listed twice needs a `count` on each entry.',
        'Without `area` it walks out of a dungeon or off another floor by the nearest known exit to the nearest bank, and refuses where no walk reaches a bank (no known exit, an agility course).',
        'With any `withdraw` or `kit` list and no food held, the low-HP guard stands down, in combat too (a bank trip has no flee, so an attacked bot carries on instead of failing for no food); it still eats held food, and a deposit-only trip keeps the guard.',
        'Without `area` the walk can be long, and NPCs attack unarmed low-level bots on the walks out of Lumbridge (learnings/hazards.md): wield a weapon first.',
    ],
    spots: [
        'Varrock West: `area` {x:3185,z:3436,radius:6}.',
        'Draynor bank: `area` {x:3092,z:3243,radius:3}.',
        'Without `area` from Lumbridge: Varrock West, ~120 run ticks, without coins; Al Kharid, ~56, with them.',
        'No bank in Lumbridge castle or anywhere in Lumbridge on this server: its map data has no booth or banker on any floor (learnings/banking.md).',
    ],
    params: Params,
    memory: (): BankMemory => ({ opsMade: 0, inFlight: {}, chosen: null, upToShort: [], wornBehind: false }),
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,
    // A withdrawal or kit may be the food the bot lacks, so resting at low HP with none held would strand it short of the bank.
    // The cost: with any withdrawal or kit (food or not) and no food held the guard stands down in combat as well as out of it;
    // the bank has no flee, so an attacked trip carries on rather than failing 'no food'. Deposit-only trips keep the guard.
    // `toRead` stands it down the same way, or a restart beside a bank at low HP would rest out the whole regeneration
    // first; a route sets it only with the bank in view, so at most the last few tiles are walked.
    keepGoingWithoutFood: params => params.toRead || params.withdraw.length > 0 || params.kit.length > 0,

    allowGuards: p => (p.toEat ? ['low-hp'] : []),

    preflight(ctx) {
        const { deposit: deposits, depositAllExcept, withdraw: withdrawals, kit, area } = ctx.params;
        if (deposits.length === 0 && !depositAllExcept && withdrawals.length === 0 && kit.length === 0)
            return 'nothing to deposit or withdraw';
        const refused = refuseArea(area);
        if (refused) return refused;
        const { walkOut } = ctx.params;
        if (walkOut && isInWilderness(0, walkOut.x, walkOut.z)) return '`walkOut` is in the Wilderness';
        if (
            walkOut &&
            area &&
            Math.max(Math.abs(walkOut.x - area.x), Math.abs(walkOut.z - area.z)) > WALK_OUT_MAX_TILES
        )
            return `\`walkOut\` is more than ${WALK_OUT_MAX_TILES} tiles from \`area\``;
        if (withdrawals.some(w => 'fillTo' in w && w.fillTo && !w.upTo))
            return '`fillTo` needs `upTo` on the same entry';
        const s = ctx.state();
        const unobtainable = ctx.params.wear.find(
            name =>
                !holds(s, name) &&
                !withdrawals.some(w => itemPattern(isIntent(w) ? w : 'fill' in w ? w.fill : w.item).test(name)) &&
                !kit.some(k => (isIntent(k.item) ? itemPattern(k.item) : matcher(k.item)).test(name)),
        );
        if (unobtainable) return `\`wear\` ${unobtainable} is not worn, not held and not withdrawn`;
        // A walk the world index sees no way out of (an agility course entered by a jump), or a point no bot stands on.
        if (!area && s.player && !bankInView(s) && !chosenSiteOf(ctx)) return NO_BANK_REACHED;
        return refuseOverdraw(deposits, s, 'deposit');
    },

    steps: [
        {
            // openBank accepts any open bank; the run walks only while it is closed and the bank (area, or the nearest one) is far.
            name: 'walk-to-bank',
            when: ctx => {
                const area = bankAreaOf(ctx);
                const player = ctx.state().player;
                if (!area || !player || ctx.state().bank.isOpen || !nextOp(ctx)) return false;
                // Another floor counts as away, however close the stand tile is in x and z; so does the tile beside the
                // stand when shut off, which may be the wall's other side.
                return (
                    ctx.distanceTo(area.x, area.z) > (shutOffBeside(ctx, area) ? 0 : area.radius) ||
                    (area.level !== undefined && player.level !== area.level)
                );
            },
            *run(ctx) {
                const area = bankAreaOf(ctx);
                // Narrowing only: when() guarantees it.
                if (!area) return;
                if (!ctx.params.area && !ctx.memory.chosen) {
                    const site = chosenSiteOf(ctx);
                    if (site) {
                        ctx.memory.chosen = site;
                        yield* log(`no area given: walking to the nearest bank, ${site.name} (${area.x},${area.z})`);
                    }
                }
                // The pick depends on the account (the Al Kharid toll needs the coins carried): a walk to it that
                // fails re-picks on the next attempt, with the account as it is then. walkToArea's one failure
                // count still bounds the attempts across picks.
                const failure = yield* walkToArea(
                    ctx,
                    area,
                    () => {
                        if (ctx.params.area) return;
                        // Re-pick next attempt, but never drop the target for none: with no pick the walk step
                        // would be skipped and `operate` would report a bank that cannot open, hiding this failure.
                        const previous = ctx.memory.chosen;
                        ctx.memory.chosen = null;
                        if (!chosenSiteOf(ctx)) ctx.memory.chosen = previous;
                    },
                    { spells: ctx.params.spells },
                );
                if (failure)
                    return ctx.params.area
                        ? { fail: failure }
                        : { fail: `no reachable bank: ${failure}`, code: 'no-bank' };
            },
        },
        {
            // What the walk was too short for, before the deposits would bank it half made. Only before the first
            // operation: what this run withdraws is the next phase's.
            name: 'finish-carried',
            when: ctx =>
                !ctx.state().bank.isOpen &&
                ctx.memory.opsMade === 0 &&
                Object.keys(ctx.memory.inFlight).length === 0 &&
                !!ctx.carry?.hasWork(ctx.state()),
            *run(ctx) {
                if (ctx.carry) yield* workQueue(ctx, ctx.carry);
            },
        },
        {
            // Open, every remaining operation and the close are one step, so whatever cancels it (a
            // guard, a stop, the step budget) closes the bank on the way out: an open bank hides the
            // inventory the low-HP guard would eat from. An aborted step resumes at the first operation
            // not yet made, less what of it already landed (`inFlight`). Named `operate` so its failure
            // reasons keep the prefix runners know.
            name: 'operate',
            when: ctx => !!nextOp(ctx),
            *run(ctx) {
                const trip = yield* withBank(ctx, performRemaining(ctx));
                if (!trip.ok) {
                    yield* log(`open bank failed (${trip.reason}): ${trip.message}`);
                    if (!trip.closed.ok) yield* log(`a bank may be left open after it: ${trip.closed.message}`);
                    const failed = OPEN_FAILS.missWith(ctx, `cannot open bank (${trip.reason}): ${trip.message}`);
                    return failed && { ...failed, code: 'no-bank' };
                }
                OPEN_FAILS.clear(ctx);
                if (trip.value) return { fail: trip.value };
                // The bank modal hides the inventory, so a bank that stays open is a failure.
                if (!trip.closed.ok) return { fail: `operations done but cannot close bank: ${trip.closed.message}` };
            },
        },
        {
            // What did not go behind the last bank click (withdrawn this trip) or did not take. Stateless but for
            // the one wait, so a resumed step sends only what is still not on.
            name: 'wear',
            when: ctx => !nextOp(ctx) && unworn(ctx, ctx.state()).length > 0,
            *run(ctx) {
                const on = (s: BotWorldState) => unworn(ctx, s).length === 0;
                if (ctx.memory.wornBehind) {
                    ctx.memory.wornBehind = false;
                    const w = yield* wait('wear', on, WEAR_BEHIND_WAIT_TICKS);
                    if (w.kind === 'met') return;
                }
                const equips = wearable(ctx, ctx.state());
                if (equips.length > 0) {
                    yield* sendAll(equips.map(w => w.action));
                    // Each has left its slot: what a swap puts there is another item.
                    const gone = (s: BotWorldState) =>
                        equips.every(({ item }) => !s.inventory.some(i => i.slot === item.slot && i.id === item.id));
                    yield* wait('wear', gone, EQUIP_WAIT_TICKS);
                }
                const off = unworn(ctx, ctx.state());
                if (off.length > 0)
                    return { fail: `bank operations made but not wearing ${off.join(', ')} (not held, or refused)` };
            },
        },
        {
            name: 'finish',
            when: ctx => !nextOp(ctx),
            run: ctx => {
                const short = ctx.memory.upToShort;
                const made = `all ${operationsOf(ctx.params).length} bank operations made`;
                return { done: short.length > 0 ? `${made}; up to: ${short.join(', ')}` : made };
            },
        },
    ],
});
