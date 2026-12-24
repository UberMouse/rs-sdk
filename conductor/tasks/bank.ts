import type { BotWorldState } from '../../sdk/types';
import { bankBeside, bankInView, bankShutOff, OPEN_BANK_WAIT_TICKS, withBank } from '../actions/bank';
import { EQUIP_WAIT_TICKS } from '../actions/equip';
import { workQueue } from '../actions/held-queue';
import { CLEANUP_CLOSE_WAIT_TICKS } from '../actions/modal';
import { log, sendAll, wait } from '../core/op';
import { accountOf } from '../lib/account';
import { type Area, refuseArea, WALK_TO_AREA_SILENT_TICKS, walkToArea } from '../lib/area';
import { BANK_STAND_RADIUS, type BankSite, bankArea, nearestBank, NO_BANK_REACHED } from '../lib/banks';
import { isIntent, pattern as itemPattern } from '../lib/intents';
import { held as holds } from '../lib/items';
import { refuseOverdraw } from '../lib/preflight';
import { matcher } from '../lib/spot';
import { failStreak } from '../lib/streak';
import { defineTask } from '../lib/task';
import { isInWilderness } from '../lib/wilderness';
import { type BankMemory, type Ctx, nextOp, performRemaining } from './bank/moves';
import { operationsOf, Params, WALK_OUT_MAX_TILES } from './bank/params';
import { unworn, wearable } from './bank/plan';

/** Consecutive failed opens before the task fails. */
const OPEN_FAIL_LIMIT = 3;
/** How long the equips sent behind the last bank click get to show before they are sent again. */
const WEAR_BEHIND_WAIT_TICKS = 2;
/** Walks to a far bank outlast the engine's default step timeout. */
const STEP_TIMEOUT_MS = 300_000;
/** One failed open changes nothing the watchdog sees: the open's wait, then withBank's close (a late-open wait and a second try). */
const OPEN_SILENT_TICKS = OPEN_BANK_WAIT_TICKS + 2 * CLEANUP_CLOSE_WAIT_TICKS + 1;
const OPEN_FAILS = failStreak({ name: 'openFails', limit: OPEN_FAIL_LIMIT, worstTicks: OPEN_SILENT_TICKS });
/** The walks to the area and the opens: the task's own reason must surface, not `stuck`. */
const SILENT = [WALK_TO_AREA_SILENT_TICKS, OPEN_FAILS];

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

    healsItself: (s, p) => p.toEat && (s.bank.isOpen || bankBeside(s, BANK_STAND_RADIUS)),

    preflight(ctx) {
        const { deposit: deposits, depositAllExcept, withdraw: withdrawals, kit, area } = ctx.params;
        if (deposits.length === 0 && !depositAllExcept && withdrawals.length === 0 && kit.length === 0)
            return 'nothing to deposit or withdraw';
        if (ctx.params.toEat && operationsOf(ctx.params).some(op => op.kind !== 'withdraw'))
            return '`toEat` is for withdrawals by name alone';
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
        if (withdrawals.some(w => 'leave' in w && typeof w.leave === 'number' && !w.upTo))
            return '`leave` needs `upTo` on the same entry';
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
            when: ctx => !nextOp(ctx) && unworn(ctx.params.wear, ctx.state()).length > 0,
            *run(ctx) {
                const on = (s: BotWorldState) => unworn(ctx.params.wear, s).length === 0;
                if (ctx.memory.wornBehind) {
                    ctx.memory.wornBehind = false;
                    const w = yield* wait('wear', on, WEAR_BEHIND_WAIT_TICKS);
                    if (w.kind === 'met') return;
                }
                const equips = wearable(ctx.params.wear, ctx.state());
                if (equips.length > 0) {
                    yield* sendAll(equips.map(w => w.action));
                    // Each has left its slot: what a swap puts there is another item.
                    const gone = (s: BotWorldState) =>
                        equips.every(({ item }) => !s.inventory.some(i => i.slot === item.slot && i.id === item.id));
                    yield* wait('wear', gone, EQUIP_WAIT_TICKS);
                }
                const off = unworn(ctx.params.wear, ctx.state());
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
