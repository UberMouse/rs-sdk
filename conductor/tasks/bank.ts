import { z } from 'zod/v4';
import type { BankItem } from '../../sdk/types';
import { workQueue } from '../actions/held-queue';
import { deposit, OPEN_BANK_WAIT_TICKS, withBank, withdraw, type WithdrawResult } from '../actions/bank';
import { CLEANUP_CLOSE_WAIT_TICKS } from '../actions/modal';
import { log, type Op } from '../core/op';
import { type Area, AreaSchema, refuseArea, WALK_TO_AREA_SILENT_TICKS, walkToArea } from '../lib/area';
import { accountOf } from '../lib/account';
import { type BankSite, bankArea, nearestBank, NO_BANK_REACHED } from '../lib/banks';
import { configName, objInfo } from '../lib/packs';
import { heldCount } from '../lib/items';
import { refuseOverdraw } from '../lib/preflight';
import { matcher, patternParam } from '../lib/spot';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { countItems, exactName, INVENTORY_SLOTS } from '../lib/util';

/** Consecutive failed opens before the task fails. */
const OPEN_FAIL_LIMIT = 3;
/** Walks to a far bank outlast the engine's default step timeout. */
const STEP_TIMEOUT_MS = 300_000;
/** One failed open changes nothing the watchdog sees: the open's wait, then withBank's close (a late-open wait and a second try). */
const OPEN_SILENT_TICKS = OPEN_BANK_WAIT_TICKS + 2 * CLEANUP_CLOSE_WAIT_TICKS + 1;
const OPEN_FAILS = failStreak({ name: 'openFails', limit: OPEN_FAIL_LIMIT, worstTicks: OPEN_SILENT_TICKS });
/** The walks to the area and the opens: the task's own reason must surface, not `stuck`. */
const SILENT = [WALK_TO_AREA_SILENT_TICKS, OPEN_FAILS];

const Params = z.object({
    area: AreaSchema.optional().describe(
        'Where to bank: the bot walks here first. Omit it to walk to the bank the fewest run ticks away by the world index (lib/banks.ts: any bank site the bot can reach, through the doors its levels open and the Al Kharid toll if it carries 10 coins; quest-gated banks are never picked, as the bot state shows no quests), or not at all with a bank booth or banker already in view. Draynor is never picked (dark wizards): pass it as an explicit area.',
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
        .array(z.string().min(1))
        .optional()
        .describe(
            'Names to keep: deposits every inventory item whose exact name (whole name, case-insensitive) is not listed, so tools stay. Worn gear is untouched.',
        ),
    withdraw: z
        .array(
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
                        items: z.array(z.string().min(1)).min(1).describe('The kinds that make up the shared total.'),
                        count: z.number().int().positive().describe('The total to hold of them.'),
                    })
                    .optional()
                    .describe(
                        "Only the shortfall: take no more than `count` minus what the inventory holds of `items` (exact names, whole name, case-insensitive; this entry's item included), so entries for several kinds of one thing (fish) share one total, in order. Only with `upTo`; a full total skips the entry.",
                    ),
            }),
        )
        .default([])
        .describe('Bank items to withdraw.'),
    kit: z
        .array(
            z.object({
                item: patternParam('An item to end up holding, pack plus worn gear, by its name.'),
                count: z.number().int().positive().default(1).describe('How many of it to hold.'),
                optional: z
                    .boolean()
                    .default(false)
                    .describe('Skip the entry, with a log line, when the bank holds no item of that name at all.'),
            }),
        )
        .default([])
        .describe(
            "Items to hold when done (a plan's tools): each one the bot holds fewer of is withdrawn from the bank, the banked item of that name with most in stock, as many as it lacks. When the pack has no room, deposits one other item at a time (never one that matches a kit or `keep` entry) until it has. Fails when the bank holds too few of a non-optional entry, or fewer than needed of an optional one it has some of. Runs last, after the deposits and withdrawals.",
        ),
    keep: z
        .array(patternParam('A pack item `kit` must not deposit to make room.'))
        .default([])
        .describe('Pack items `kit` may not deposit to make room, besides the kit items themselves.'),
    spells: z
        .boolean()
        .default(false)
        .describe(
            'Let the walk to the bank cast a spellbook teleport (Lumbridge, Varrock, ...) when it saves a long walk. The walk spends the runes held, including the reserve a plan keeps: set it when the caller owns the rune supply.',
        ),
});

type BankParams = z.infer<typeof Params>;
interface BankMemory {
    /** How many of the task's operations (see `operationsOf`) have gone through, in order. */
    opsMade: number;
    /**
     * The deposit or withdrawal under way: its index and how many of its item the inventory held before
     * its first send. An abort can land after the transfer did, so a resumed step counts what moved
     * since then and sends only the rest.
     *
     * The baseline is the inventory count, so it is approximate when a guard's eat consumes the very
     * item being banked between the abort and the resume: a deposit then looks that much further along
     * than it is and under-delivers by the eaten amount, and a withdrawal looks that much less along and
     * over-pulls by it (the inventory still ends at the requested count). Neither exceeds the op's
     * amount. Comparing against the bank-side count would not see the eat, but it is only published
     * while the bank is open and noted withdrawals change it by name, so the inventory count is kept.
     */
    inFlight: { opIndex: number; heldBefore: number } | null;
    /** Without `area`: the bank picked at the first walk, kept so the choice cannot flip mid-walk. */
    chosen: BankSite | null;
    /** `upTo` entries that came up short or were skipped, for the done reason. Pushed when an entry ends, so an abort never records one twice. */
    upToShort: string[];
}
type Ctx = TaskContext<BankParams, BankMemory>;
type Operation =
    | { kind: 'deposit'; item: string; count?: number }
    | { kind: 'depositAllExcept'; keep: string[] }
    | {
          kind: 'withdraw';
          item: string;
          count: number;
          ids?: number[];
          upTo: boolean;
          fillTo?: { items: string[]; count: number };
      }
    | { kind: 'kit'; kit: { item: string; count: number; optional: boolean }[]; keep: string[] };

/** Deposits first, then withdrawals, so freed slots can be refilled in one trip. */
const operationsOf = (params: BankParams): Operation[] => [
    ...params.deposit.map(d => ({ kind: 'deposit' as const, ...d })),
    ...(params.depositAllExcept ? [{ kind: 'depositAllExcept' as const, keep: params.depositAllExcept }] : []),
    ...params.withdraw.map(w => ({ kind: 'withdraw' as const, ...w })),
    ...(params.kit.length ? [{ kind: 'kit' as const, kit: params.kit, keep: params.keep }] : []),
];

/** The next operation to make, or undefined when all are made. */
const nextOp = (ctx: Ctx): Operation | undefined => operationsOf(ctx.params)[ctx.memory.opsMade];

/** `i` is the entry's item: its whole name, and one of its `ids` when it lists them. */
const isItem = (op: { item: string; ids?: number[] }, i: { name: string; id: number }): boolean =>
    exactName(op.item).test(i.name) && (op.ids?.includes(i.id) ?? true);

/**
 * Records the inventory count of `item` as the current operation's baseline on its first run (returning
 * null), and on a later run returns how many an earlier, aborted run already moved (out of the
 * inventory for a deposit, into it for a withdrawal). Never negative: an eat between the abort
 * and the resume (the item is food) must not make the resumed step ask for more than the operation.
 */
function recordOrMoved(ctx: Ctx, op: { kind: 'deposit' | 'withdraw'; item: string; ids?: number[] }): number | null {
    const held = ctx.state().inventory.reduce((n, i) => n + (isItem(op, i) ? i.count : 0), 0);
    const { inFlight, opsMade } = ctx.memory;
    if (inFlight?.opIndex !== opsMade) {
        ctx.memory.inFlight = { opIndex: opsMade, heldBefore: held };
        return null;
    }
    return Math.max(0, op.kind === 'deposit' ? inFlight.heldBefore - held : held - inFlight.heldBefore);
}

/**
 * Records an `upTo` entry that came up short for the done reason: `<item> <got>/<count>`, or `<item> skipped (<why>)`
 * when none of it was got (`why` is read only then, so a caller that got some omits it).
 */
function noteUpToShort(ctx: Ctx, op: { item: string; count: number }, got: number, why?: string): void {
    ctx.memory.upToShort.push(got > 0 ? `${op.item} ${got}/${op.count}` : `${op.item} skipped (${why})`);
}

/** Whether the obj configs say an item stacks (one slot whatever the count); false for an id they do not list. */
function stacks(id: number): boolean {
    const obj = configName('obj', id);
    return obj !== undefined && objInfo(obj)?.stackable === true;
}

/**
 * How many of an item the inventory can take: unlimited when it stacks and a stack is already held (no slot)
 * or a slot is free (one slot whatever the count); otherwise its free slots. Stackability is the obj config's,
 * read from the id of the banked or carried rows of that name.
 */
function inventoryRoom(ctx: Ctx, pattern: RegExp): number {
    const s = ctx.state();
    const free = Math.max(0, INVENTORY_SLOTS - s.inventory.length);
    const rows = [...s.inventory, ...s.bank.items].filter(i => pattern.test(i.name));
    if (!rows.some(i => stacks(i.id))) return free;
    const held = s.inventory.some(i => pattern.test(i.name) && stacks(i.id));
    return held || free > 0 ? Infinity : 0;
}

/** `amount` of the listed bank rows, in order, each by its own id. */
function* withdrawRows(ctx: Ctx, rows: BankItem[], amount: number): Op<WithdrawResult> {
    let got = 0;
    for (const row of rows) {
        const r = yield* withdraw(ctx, row, Math.min(amount - got, row.count));
        got += r.amountWithdrawn;
        if (!r.ok || got >= amount) {
            return { ...r, amountWithdrawn: got, message: `Withdrew ${got} of ${amount} (last row: ${r.message})` };
        }
    }
    return { ok: false, reason: 'partial-fill', amountWithdrawn: got, message: `Withdrew ${got} of ${amount}` };
}

/** Returns a failure message, or null when the operation went through. */
function* perform(ctx: Ctx, op: Operation): Op<string | null> {
    if (op.kind === 'deposit') {
        const moved = recordOrMoved(ctx, op);
        // A resumed deposit-all is done once none is left; a counted one sends only the remainder.
        const amount = op.count === undefined ? 'all' : op.count - (moved ?? 0);
        const left = countItems(ctx.state(), exactName(op.item));
        if (moved !== null && (amount === 'all' ? left === 0 : amount <= 0)) {
            yield* log(`deposit ${op.item}: ${moved} already deposited before the step was cut off`);
            return null;
        }
        const r = yield* deposit(ctx, exactName(op.item), amount);
        yield* log(`deposit ${op.item}: ${r.message}`);
        return r.ok ? null : `deposit ${op.item} failed (${r.reason}): ${r.message}`;
    }
    if (op.kind === 'depositAllExcept') {
        // Resumes by itself: a name already deposited is no longer in the inventory.
        const names = new Set<string>();
        for (const i of ctx.state().inventory) {
            if (!op.keep.some(k => exactName(k).test(i.name))) names.add(i.name);
        }
        for (const name of names) {
            const r = yield* deposit(ctx, exactName(name));
            yield* log(`deposit ${name}: ${r.message}`);
            if (!r.ok) return `deposit ${name} failed (${r.reason}): ${r.message}`;
        }
        return null;
    }
    if (op.kind === 'kit') return yield* performKit(ctx, op);
    const moved = recordOrMoved(ctx, op) ?? 0;
    const want = op.count - moved;
    if (want <= 0) {
        yield* log(`withdraw ${op.item} x${op.count}: ${moved} already withdrawn before the step was cut off`);
        return null;
    }
    const pattern = exactName(op.item);
    const banked = ctx.state().bank.items.filter(i => isItem(op, i));
    const have = banked.reduce((n, i) => n + i.count, 0);
    if (op.upTo && have === 0) {
        yield* log(
            moved > 0
                ? `withdraw ${op.item} x${op.count} (up to): ${moved} already withdrawn, the bank holds no more`
                : `withdraw ${op.item} x${want} (up to): skipped, the bank holds none`,
        );
        noteUpToShort(ctx, op, moved, 'bank held none');
        return null;
    }
    if (have < want && !op.upTo) return `bank holds ${have} ${op.item}, need ${want}`;
    const room = op.upTo ? inventoryRoom(ctx, pattern) : Infinity;
    // A shared total (`fillTo`): what the inventory holds of the kinds counts, including this run's earlier entries.
    const short = op.fillTo
        ? op.fillTo.count - op.fillTo.items.reduce((n, k) => n + countItems(ctx.state(), exactName(k)), 0)
        : Infinity;
    if (short <= 0) {
        yield* log(`withdraw ${op.item} x${want} (up to): skipped, the shared total of ${op.fillTo!.count} is held`);
        noteUpToShort(ctx, op, moved, 'total held');
        return null;
    }
    const amount = Math.min(want, have, room, short);
    if (amount === 0) {
        yield* log(`withdraw ${op.item} x${want} (up to): skipped, no free inventory slot`);
        noteUpToShort(ctx, op, moved, 'no free inventory slot');
        return null;
    }
    const r = op.ids ? yield* withdrawRows(ctx, banked, amount) : yield* withdraw(ctx, pattern, amount);
    yield* log(`withdraw ${op.item} x${amount}: ${r.message}`);
    if (r.ok) {
        if (moved + amount < op.count) noteUpToShort(ctx, op, moved + amount);
        return null;
    }
    return `withdraw ${op.item} x${amount} failed (${r.reason}, got ${r.amountWithdrawn}): ${r.message}`;
}

/**
 * The kit: each entry held short is withdrawn, the banked row with the most in stock, making room by depositing
 * one non-kit item at a time. Stateless, so an aborted step that runs it again finds what already landed in the
 * state and sends only what is still missing.
 */
function* performKit(ctx: Ctx, op: Extract<Operation, { kind: 'kit' }>): Op<string | null> {
    const protectedBy = [...op.kit.map(k => k.item), ...op.keep].map(matcher);
    for (const entry of op.kit) {
        const re = matcher(entry.item);
        const lacks = entry.count - heldCount(ctx.state(), re);
        if (lacks <= 0) continue;
        const rows = ctx.state().bank.items.filter(i => re.test(i.name));
        const row = rows.reduce<(typeof rows)[number] | undefined>(
            (a, b) => (a && a.count >= b.count ? a : b),
            undefined,
        );
        if (!row && entry.optional) {
            yield* log(`kit: optional ${entry.item} not in the bank, skipped`);
            continue;
        }
        if (!row || row.count < lacks)
            return `kit: bank holds ${row?.count ?? 0} ${entry.item}, need ${lacks} more (held ${entry.count - lacks})`;
        const exact = exactName(row.name);
        let lastMessage = 'nothing deposited';
        for (let made = 0; inventoryRoom(ctx, exact) < 1; made++) {
            if (made >= INVENTORY_SLOTS)
                return `kit: no free inventory slot for ${row.name} after ${made} deposits (last: ${lastMessage})`;
            const extra = ctx.state().inventory.findLast(i => !protectedBy.some(p => p.test(i.name)));
            if (!extra) return `kit: no free inventory slot for ${row.name} and nothing to deposit`;
            const r = yield* deposit(ctx, exactName(extra.name));
            lastMessage = r.message;
            yield* log(`kit: deposit ${extra.name} for room: ${r.message}`);
            if (!r.ok) return `deposit ${extra.name} failed (${r.reason}): ${r.message}`;
        }
        const r = yield* withdraw(ctx, exact, lacks);
        yield* log(`kit: withdraw ${row.name} x${lacks}: ${r.message}`);
        if (!r.ok) return `withdraw ${row.name} x${lacks} failed (${r.reason}, got ${r.amountWithdrawn}): ${r.message}`;
    }
    return null;
}

/** The operations still to make, in order, with the bank open; the first failure message ends them. */
function* performRemaining(ctx: Ctx): Op<string | null> {
    for (let op = nextOp(ctx); op; op = nextOp(ctx)) {
        const failure = yield* perform(ctx, op);
        if (failure) return failure;
        ctx.memory.opsMade++;
        ctx.memory.inFlight = null;
    }
    return null;
}

/** A booth or banker already in view: openBank uses it, no walk. */
const bankInView = (ctx: Ctx): boolean => {
    const s = ctx.state();
    return s.nearbyLocs.some(l => /^bank booth$/i.test(l.name)) || s.nearbyNpcs.some(n => /banker/i.test(n.name));
};

/** The bank to walk to without an `area`: the one already chosen (until a walk to it fails), else the nearest to the bot; undefined (no walk) with a bank in view or no player. Off the surface it is the nearest by the world index's graph, which climbs out by the nearest known stairs, ladder or exit. */
function chosenSiteOf(ctx: Ctx): BankSite | undefined {
    if (ctx.memory.chosen) return ctx.memory.chosen;
    if (bankInView(ctx)) return undefined;
    const p = ctx.state().player;
    return p ? nearestBank({ level: p.level, x: p.worldX, z: p.worldZ }, accountOf(ctx.state())) : undefined;
}

/** Where to bank: the `area` param, else the nearest bank (see `chosenSiteOf`). */
function bankAreaOf(ctx: Ctx): Area | undefined {
    const { area } = ctx.params;
    if (area) return area;
    const site = chosenSiteOf(ctx);
    return site && bankArea(site);
}

export default defineTask({
    name: 'bank',
    description:
        'Walks to a bank, opens it, deposits, withdraws and closes it; done when every operation is made. ' +
        'Deposits run first (`deposit`, then `depositAllExcept`), then withdrawals, then `kit`, so freed slots can be refilled in one trip. ' +
        "A plan phase's carried item actions still to do are finished standing before the bank opens. " +
        `An \`upTo\` entry can share one total with others through \`fillTo\` (several kinds of fish up to N in all; it needs \`upTo\`). Never sells or drops. Fails (no looping) if the walk cannot get there, if the bank holds fewer of an item than asked (unless \`upTo\`), or after ${OPEN_FAIL_LIMIT} failed opens.`,
    outcomes: {
        'no-bank': 'No `area` was given and the walk to the nearest bank failed, or the bank would not open.',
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
    memory: (): BankMemory => ({ opsMade: 0, inFlight: null, chosen: null, upToShort: [] }),
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,
    // A withdrawal or kit may be the food the bot lacks, so resting at low HP with none held would strand it short of the bank.
    // The cost: with any withdrawal or kit (food or not) and no food held the guard stands down in combat as well as out of it;
    // the bank has no flee, so an attacked trip carries on rather than failing 'no food'. Deposit-only trips keep the guard.
    keepGoingWithoutFood: params => params.withdraw.length > 0 || params.kit.length > 0,

    preflight(ctx) {
        const { deposit: deposits, depositAllExcept, withdraw: withdrawals, kit, area } = ctx.params;
        if (deposits.length === 0 && !depositAllExcept && withdrawals.length === 0 && kit.length === 0)
            return 'nothing to deposit or withdraw';
        const refused = refuseArea(area);
        if (refused) return refused;
        if (withdrawals.some(w => w.fillTo && !w.upTo)) return '`fillTo` needs `upTo` on the same entry';
        const s = ctx.state();
        // A walk the world index sees no way out of (an agility course entered by a jump), or a point no bot stands on.
        if (!area && s.player && !bankInView(ctx) && !chosenSiteOf(ctx)) return NO_BANK_REACHED;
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
                // Another floor counts as away, however close the stand tile is in x and z.
                return (
                    ctx.distanceTo(area.x, area.z) > area.radius ||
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
                !ctx.memory.inFlight &&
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
