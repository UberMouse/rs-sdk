// The plan of a visit: which moves each operation comes to, worked out from the pack, the worn gear and the bank of one
// state. Nothing is sent and nothing is remembered here.
import { shortestNameMatch } from '../../../sdk/action-quantity';
import type { BankItem, BotWorldState, InventoryItem } from '../../../sdk/types';
import {
    combineDeposits,
    type DepositResult,
    type Move,
    type MoveResult,
    onePerId,
    rowShares,
    type WithdrawResult,
} from '../../actions/bank';
import { equipAction } from '../../actions/equip';
import {
    ableOf,
    describe as inWords,
    isIntent,
    pattern as itemPattern,
    resolve,
    rivals,
    type Stock,
    tiers,
    toFill,
    toKeep,
    toTake,
    usable,
} from '../../lib/intents';
import { heldCount, isUnstrung, wornCount } from '../../lib/items';
import { stacks } from '../../lib/packs';
import { matcher } from '../../lib/spot';
import { countItems, exactName, INVENTORY_SLOTS } from '../../lib/util';
import type { BankParams, Operation } from './params';

/** The visit as it stands: the state, what is asked for, and how far it has come. */
export interface Visit {
    state: BotWorldState;
    ops: readonly Operation[];
    asNotes: boolean;
    /** How many of `ops` have gone through. */
    made: number;
    /** By operation index: how many of its item the inventory held before its first send. */
    inFlight: Readonly<Record<number, number>>;
}

/** `i` is the entry's item: its whole name, and one of its `ids` when it lists them. */
const isItem = (op: { item: string; ids?: number[] }, i: { name: string; id: number }): boolean =>
    exactName(op.item).test(i.name) && (op.ids?.includes(i.id) ?? true);

/** Noted, a withdrawal arrives under the note's own id, so `ids` (the banked item's) tells nothing in the pack. */
const inPack = (visit: Visit, op: { kind: string; item: string; ids?: number[] }): { item: string; ids?: number[] } =>
    op.kind === 'withdraw' && visit.asNotes ? { item: op.item } : op;

/** How many of the operation's item the inventory holds. */
export const packCount = (visit: Visit, op: Extract<Operation, { item: string }>): number => {
    const item = inPack(visit, op);
    return visit.state.inventory.reduce((n, i) => n + (isItem(item, i) ? i.count : 0), 0);
};

/**
 * How many of operation `index` an earlier, aborted run already moved (out of the inventory for a deposit, into it
 * for a withdrawal) since the baseline it recorded before its first send; undefined when it recorded none. Never
 * negative: an eat between the abort and the resume (the item is food) must not make the resumed step ask for more
 * than the operation.
 */
function movedBefore(visit: Visit, index: number, op: Extract<Operation, { item: string }>): number | undefined {
    const before = visit.inFlight[index];
    if (before === undefined) return undefined;
    const held = packCount(visit, op);
    return Math.max(0, op.kind === 'deposit' ? before - held : held - before);
}

/**
 * An `upTo` entry that came up short, for the done reason: `<item> <got>/<count>`, or `<item> skipped (<why>)` when
 * none of it was got (`why` is read only then, so a caller that got some omits it).
 */
const shortNote = (op: { item: string; count: number }, got: number, why?: string): string =>
    got > 0 ? `${op.item} ${got}/${op.count}` : `${op.item} skipped (${why})`;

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
export function inventoryRoom(s: View, pattern: RegExp, asNotes = false): number {
    const free = Math.max(0, INVENTORY_SLOTS - s.inventory.length);
    if (asNotes) return free > 0 || s.inventory.some(i => pattern.test(i.name) && stacks(i.id)) ? Infinity : 0;
    const rows = [...s.inventory, ...s.bank].filter(i => pattern.test(i.name));
    if (!rows.some(i => stacks(i.id))) return free;
    const held = s.inventory.some(i => pattern.test(i.name) && stacks(i.id));
    return held || free > 0 ? Infinity : 0;
}

/** What an operation came to: the lines it logs, the note of one that came up short, and the failure that ends the run. */
interface Outcome {
    said: string[];
    short?: string;
    failure?: string;
}
/** One operation worked out: the moves it sends (none for one already made or skipped) and what it makes of them. */
interface Planned {
    /** The item names (lower case) its moves change: a round names each once. */
    names: readonly string[];
    moves: Move[];
    outcome(results: MoveResult[]): Outcome;
}

const nothingToSend = (message: string, short?: string): Planned => ({
    names: [],
    moves: [],
    outcome: () => ({ said: [message], short }),
});

/** A deposit of all of each item id named `name`: one move an id. */
const allOfEach = (view: View, pattern: RegExp): InventoryItem[] =>
    onePerId(view.inventory.filter(i => pattern.test(i.name)));

function planDeposit(
    visit: Visit,
    index: number,
    op: Extract<Operation, { kind: 'deposit' }>,
    view: View,
): Planned | string {
    const moved = movedBefore(visit, index, op);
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
        outcome(results) {
            const r = combineDeposits(items, results as DepositResult[]);
            const said = [`deposit ${op.item}: ${r.message}`];
            return r.ok ? { said } : { said, failure: `deposit ${op.item} failed (${r.reason}): ${r.message}` };
        },
    };
}

/** What an intent may take: an unstrung bow has the strung one's name, and is no bow. */
const usableRows = (view: View): View => ({
    inventory: view.inventory,
    bank: view.bank.filter(i => !isUnstrung(i.id)),
});
/** What an intent is resolved against: the pack and the bank of `view`, and the worn gear. */
const stockOf = ({ state }: Visit, view: View): Stock => ({
    ...ableOf(state),
    held: name =>
        countItems({ inventory: view.inventory.filter(i => !isUnstrung(i.id)) }, exactName(name)) +
        wornCount(state, exactName(name)),
    bank: name => usableRows(view).bank.reduce((n, i) => n + (exactName(name).test(i.name) ? i.count : 0), 0),
});

/** The better one banked comes out and the worse ones in the pack go in. Resumes by itself: once it is held, nothing is better. */
function planBest(visit: Visit, { intent }: Extract<Operation, { kind: 'best' }>, view: View): Planned {
    const item = toTake(intent, stockOf(visit, view));
    if (item === undefined) return nothingToSend(`withdraw best ${intent.best}: none better in the bank`);
    const worse = allOfEach(view, itemPattern(rivals(intent)));
    if (worse.length === 0 && inventoryRoom(view, exactName(item)) < 1)
        return nothingToSend(
            `withdraw best ${intent.best}: ${item} skipped, no free inventory slot`,
            shortNote({ item, count: 1 }, 0, 'no free inventory slot'),
        );
    return {
        names: [item, ...worse.map(i => i.name)].map(n => n.toLowerCase()),
        moves: [
            ...worse.map(i => ({ deposit: i, amount: 'all' as const })),
            ...withdrawalRows({ item }, usableRows(view), 1),
        ],
        outcome(results) {
            const failed = results.find(r => !r.ok);
            if (failed)
                return {
                    said: [],
                    failure: `withdraw best ${intent.best} (${item}) failed (${failed.reason}): ${failed.message}`,
                };
            return { said: [`withdraw best ${intent.best}: ${item}${worse.map(i => `, ${i.name} banked`).join('')}`] };
        },
    };
}

/** Several kinds in turn until `count` are held in all. Resumes by itself: what is held counts. */
function planFill(visit: Visit, op: Extract<Operation, { kind: 'fill' }>, view: View): Planned {
    const what = `fill ${op.fill.best} x${op.count}`;
    const { asNotes } = visit;
    const wanted = toFill(op, stockOf(visit, view));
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
    const why = taken.length < wanted.length ? 'no free inventory slot' : 'bank held none';
    const short = got < op.count ? shortNote({ item: op.fill.best, count: op.count }, got, why) : undefined;
    if (!moves.length) return nothingToSend(`${what}: ${held} held, none taken`, short);
    return {
        names: taken.map(t => t.item.toLowerCase()),
        moves,
        outcome(results) {
            const failed = results.find(r => !r.ok);
            if (failed) return { said: [], failure: `${what} failed (${failed.reason}): ${failed.message}` };
            return { said: [`${what}: ${taken.map(t => `${t.item} x${t.amount}`).join(', ')}`], short };
        },
    };
}

/** Resumes by itself: a name already deposited is no longer in the inventory. */
function planDepositAllExcept(visit: Visit, op: Extract<Operation, { kind: 'depositAllExcept' }>, view: View): Planned {
    const stock = stockOf(visit, view);
    const keep = op.keep.flatMap(k => (isIntent(k) ? (toKeep(k, stock) ?? []) : k));
    const names = [...new Set(view.inventory.map(i => i.name))].filter(
        name => !keep.some(k => exactName(k).test(name)),
    );
    const groups = names.map(name => ({ name, items: allOfEach(view, exactName(name)) }));
    return {
        names: names.map(n => n.toLowerCase()),
        moves: groups.flatMap(g => g.items.map(i => ({ deposit: i, amount: 'all' as const }))),
        outcome(results) {
            const said: string[] = [];
            let at = 0;
            for (const { name, items } of groups) {
                const r = combineDeposits(items, results.slice(at, (at += items.length)) as DepositResult[]);
                said.push(`deposit ${name}: ${r.message}`);
                if (!r.ok) return { said, failure: `deposit ${name} failed (${r.reason}): ${r.message}` };
            }
            return { said };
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
    visit: Visit,
    index: number,
    op: Extract<Operation, { kind: 'withdraw' }>,
    view: View,
): Planned | string {
    const moved = movedBefore(visit, index, op) ?? 0;
    const want = op.count - moved;
    if (want <= 0)
        return nothingToSend(
            `withdraw ${op.item} x${op.count}: ${moved} already withdrawn before the step was cut off`,
        );
    const pattern = exactName(op.item);
    const banked = view.bank.reduce((n, i) => n + (isItem(op, i) ? i.count : 0), 0);
    const have = Math.max(0, banked - (op.leave ?? 0));
    if (op.upTo && have === 0) {
        return nothingToSend(
            moved > 0
                ? `withdraw ${op.item} x${op.count} (up to): ${moved} already withdrawn, the bank holds no more`
                : `withdraw ${op.item} x${want} (up to): skipped, the bank holds none`,
            shortNote(op, moved, 'bank held none'),
        );
    }
    if (have < want && !op.upTo) return `bank holds ${have} ${op.item}, need ${want}`;
    const room = op.upTo ? inventoryRoom(view, pattern, visit.asNotes) : Infinity;
    // A shared total (`fillTo`): what the inventory holds of the kinds counts, including this run's earlier entries.
    const short = op.fillTo
        ? op.fillTo.count - op.fillTo.items.reduce((n, k) => n + countItems(view, exactName(k)), 0)
        : Infinity;
    if (short <= 0)
        return nothingToSend(
            `withdraw ${op.item} x${want} (up to): skipped, the shared total of ${op.fillTo!.count} is held`,
            shortNote(op, moved, 'total held'),
        );
    const amount = Math.min(want, have, room, short);
    if (amount === 0)
        return nothingToSend(
            `withdraw ${op.item} x${want} (up to): skipped, no free inventory slot`,
            shortNote(op, moved, 'no free inventory slot'),
        );
    const moves = withdrawalRows(op, view, amount);
    return {
        names: [op.item.toLowerCase()],
        moves,
        outcome(results) {
            const rows = results as WithdrawResult[];
            const got = rows.reduce((n, r) => n + r.amountWithdrawn, 0);
            const failed = rows.find(r => !r.ok);
            const message =
                rows.length === 1
                    ? rows[0]!.message
                    : `Withdrew ${op.item} x${got} across ${rows.length} bank slots${failed ? `; ${failed.message}` : ''}`;
            const said = [`withdraw ${op.item} x${amount}: ${message}`];
            if (failed)
                return {
                    said,
                    failure: `withdraw ${op.item} x${amount} failed (${failed.reason}, got ${got}): ${message}`,
                };
            return { said, short: moved + amount < op.count ? shortNote(op, moved + amount) : undefined };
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

/** The names (tier by tier for an intent) an operation is worked out from. */
const readNames = (op: Exclude<Operation, { kind: 'kit' }>): readonly string[] =>
    op.kind === 'best'
        ? tiers(rivals(op.intent))
        : op.kind === 'fill'
          ? tiers(op.fill)
          : op.kind === 'depositAllExcept'
            ? []
            : [op.item];

function planOf(visit: Visit, index: number, view: View): Planned | string {
    const op = visit.ops[index]!;
    switch (op.kind) {
        case 'deposit':
            return planDeposit(visit, index, op, view);
        case 'depositAllExcept':
            return planDepositAllExcept(visit, op, view);
        case 'best':
            return planBest(visit, op, view);
        case 'fill':
            return planFill(visit, op, view);
        case 'withdraw':
            return planWithdraw(visit, index, op, view);
        case 'kit':
            throw new Error('the kit is not planned: it goes one move at a time');
    }
}

/**
 * The operations whose moves can go in one send, from the next one on: up to the kit, one that would fail, or one
 * that changes an item an earlier one of the round does (its count could not be told apart). `failure` is the next
 * operation's own, with nothing before it left to send.
 */
export function planRound(visit: Visit): { round: Planned[]; failure?: string } {
    const { state, ops, made } = visit;
    const view: View = { inventory: [...state.inventory], bank: state.bank.items };
    const touched = new Set<string>();
    const round: Planned[] = [];
    for (let index = made; index < ops.length; index++) {
        const op = ops[index]!;
        if (op.kind === 'kit') break;
        // Before it is planned: what an earlier one deposits is not listed in the bank yet, so it would be skipped.
        if (readNames(op).some(n => touched.has(n.toLowerCase()))) break;
        const planned = planOf(visit, index, view);
        if (typeof planned === 'string') return index === made ? { round, failure: planned } : { round };
        if (planned.names.some(n => touched.has(n))) break;
        for (const n of planned.names) touched.add(n);
        applyMoves(view, planned.moves, visit.asNotes);
        round.push(planned);
    }
    return { round };
}

/** What a kit entry held short takes from the bank, and `why` when the bank holds none (`none`) or too few of it. */
export function kitShort(visit: Visit, { item, count, least = count }: BankParams['kit'][number]) {
    const { state } = visit;
    const view: View = { inventory: state.inventory, bank: state.bank.items };
    if (isIntent(item)) {
        const stock = stockOf(visit, view);
        if (count > 1) {
            const takes = toFill({ fill: item, count }, stock);
            const held = usable(item, stock).reduce((n, i) => n + stock.held(i), 0);
            const got = held + takes.reduce((n, t) => n + t.count, 0);
            const why = `kit: ${got} ${inWords(item)} held and banked, need ${least}`;
            return { takes, ...(got < least && { why, none: takes.length === 0 }) };
        }
        const best = toTake(item, stock);
        const c = resolve(item, stock);
        if (c.from === 'none') return { takes: [], why: `kit: bank holds ${c.reason}`, none: true };
        return { takes: best === undefined ? [] : [{ item: best, count: 1 }] };
    }
    const re = matcher(item);
    const held = heldCount(state, re);
    const [row] = view.bank.filter(i => re.test(i.name)).toSorted((x, y) => y.count - x.count);
    const lacks = count - held;
    if (lacks <= 0) return { takes: [] };
    if (row && row.count >= lacks) return { takes: [{ item: row.name, count: lacks }] };
    if (held + (row?.count ?? 0) >= least) return { takes: row ? [{ item: row.name, count: row.count }] : [] };
    const why = `kit: bank holds ${row?.count ?? 0} ${item}, need ${least - held} more (held ${held})`;
    // a stack taken out to the last keeps its row, at 0
    return { takes: [], why, none: !row?.count };
}

/** The `wear` names not worn. */
export const unworn = (wear: readonly string[], s: BotWorldState): string[] =>
    wear.filter(name => !s.equipment.some(i => exactName(name).test(i.name)));

/**
 * The `wear` items `s` holds and does not wear, each with the click that equips it, leaving out the obj ids in
 * `leaving`.
 */
export function wearable(wear: readonly string[], s: BotWorldState, leaving: ReadonlySet<number> = new Set()) {
    return unworn(wear, s).flatMap(name => {
        const [first] = s.inventory.flatMap(item => {
            if (!exactName(name).test(item.name) || leaving.has(item.id)) return [];
            const action = equipAction(item);
            return action ? [{ item, action }] : [];
        });
        return first ? [first] : [];
    });
}
