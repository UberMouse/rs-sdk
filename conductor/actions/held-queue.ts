// Not ported: sdk/actions.ts has no held-item queue method; closest upstream is useItemOnLoc @ d898a7f39.
// Item actions the server does in the tick it handles the click, with no delay and no menu (identifying a herb, emptying a
// potion, a herb into water, a secondary into an unfinished potion, a string on a bow, feathers on shafts), sent together instead of
// one op waiting for each: a whole pack at once standing still, a few a round on a walk. A HeldQueue is worked in two places: while the bot runs
// (walk/doors.ts `awaitLeg` steps the run's `ActionContext.carry` on every tick of a leg, where they cost no
// ticks: learnings/walking.md) and standing still (`workQueue`).
//
// What to do next is read from the inventory each time, never from a list of what is left, so a missed send is only
// sent again, and a guard's eat or a level-up between two sends changes nothing. A use-item recipe (`on`, or clean and
// identify) loses nothing to a stale send: the server checks the slots before it runs the script, and a use that no
// longer fits its slots does nothing. `drop` and `cast` recipes destroy every held item of obj id `use` (a drop
// discards it, a cast consumes it), so give them only ids whose every copy is meant to go.
//
// Three kinds of recipe go further than a use on one tick:
// - `cast`, a spell on an item (High Alchemy), keeps the walk but holds the player for its delay. It is sent only on a
//   walk with further to go than the delay lasts (a walk click in it is refused), only once the bot runs (a cast in the
//   tick of the walk's click leaves the bot standing), and not where the bot would enter a map square in the delay. It is never sent standing: a task can cast standing just as well, and what a walk leaves
//   goes on the next one.
// - `make` (glassblowing) opens a make menu, which the queue answers; the make then runs as a weak queue while the bot
//   walks.
// - `drop` is instant like a use, but waits while a make has work, which it would end.
//
// The server drops the bot's pending loc or NPC interaction on every one of these sends (OpHeldUHandler's
// clearPendingAction) but keeps its walk, so a queue is stepped only on a walk's own legs, never while a door, a bank
// booth or an NPC is being reached, and never under an open dialog or modal, which the send would close or be refused by.
// The same call, and every walk click, empties the player's weak queue: while a make runs nothing else is sent, a
// walk's new click restarts it (`walked`).
import { resolveSkillDialogProduct } from '../../sdk/action-quantity';
import type { BotAction, BotWorldState, InventoryItem } from '../../sdk/types';
import { log, type Op, PACKETS_A_TICK, send, sendAll, wait } from '../core/op';
import { findSkill } from '../lib/util';
import type { ActionContext } from './context';
import { isSkillMenu } from './dismiss';

/**
 * One kind of action on `use`: with `cast`, a spell on it; with `drop`, a drop of it; else `use` on `on` (a make menu
 * with `make`), or with no `on` its first Clean or Identify option (`empty`: its Empty option). Plain data, by obj id
 * (a strung and an unstrung bow share a name, as all grimy herbs do), so a run's recording holds it.
 */
export interface HeldRecipe {
    /** What it makes, for the logs. */
    label: string;
    use: number;
    on?: number;
    skill: string;
    /** The level (as boosted or drained now, which is what the scripts read) it needs; below it the recipe waits. */
    level: number;
    /** How many of each input one use takes from a stack (15 feathers and shafts); default 1. */
    per?: number;
    /** `use` is a tool the action does not consume (a pestle and mortar): one serves every use of a round. */
    tool?: boolean;
    /** A spell cast on `use`: its component id, the ticks it holds the player, and the obj ids (runes) it needs held. */
    cast?: { spell: number; hold: number; needs: readonly number[] };
    /**
     * `use` on `on` opens a make menu, answered with the product's Make 10. `option` names the product as words or part
     * of its label (sdk/action-quantity.ts resolveSkillDialogProduct), not a regex.
     */
    make?: { option: string };
    /** Drop every `use`. Never while a make has work, which the drop would end. */
    drop?: boolean;
    /** Pour every `use` out (a potion's Empty option, skill_herblore/scripts/emptying/empty_vial.rs2): the Vial stays in its slot. */
    empty?: boolean;
}

/**
 * Uses sent a round walking, all on one tick. The next round waits for the inventory to change: 2 ticks after the sends
 * where the state is a tick late (lib/state-lag.ts), so about one use a tick (200 ms ticks; 400 ms untested),
 * and by the same count two a tick where it is not (unmeasured). The server itself took two a tick for every kind
 * measured; five is its cap on a player's packets a tick, which the walk's own sends share (learnings/walking.md).
 */
export const HELD_PER_ROUND = 2;
/**
 * Uses sent a round standing still out of combat: all the pack allows, together. No walk click shares the server's
 * five a tick, so it reads five a tick in order and the rest wait their turn: 14 potions in three ticks. In combat a
 * round is PACKETS_A_TICK, so a guard's eat, prayer or walk waits at most a tick behind it.
 */
export const HELD_STANDING_PER_ROUND = 28;
/**
 * Ticks the inventory gets to show the last sends before they count as missed: the server handles them on its next
 * tick, and the state shows that then or a tick later (lib/state-lag.ts).
 */
export const HELD_LAND_TICKS = 3;
/** Rounds of sends in a row that changed nothing after which the queue stops: the game is refusing them. */
export const HELD_MISS_LIMIT = 3;
/**
 * Ticks `workQueue` stands with the inventory unchanged (a screen that stays open) before it stops the queue. Not a
 * cap on the whole work: a stack of thousands of arrow parts takes hundreds of ticks. Under every user's watchdog window.
 */
export const HELD_STALL_TICKS = 100;
/**
 * Ticks of the caller's step budget `workQueue` leaves unused: it returns with the queue still going, and the caller's
 * step runs again with a fresh budget rather than ending the run `stuck`.
 */
export const HELD_BUDGET_RESERVE_TICKS = 10;
/** Ticks after a walk's click before a cast: read in the tick of the click, the cast would leave the bot standing. */
export const CAST_AFTER_CLICK_TICKS = 2;
/** Side of a map square. Entering one queues its music script (`[mapzone,...]` in the content's music/scripts/move.rs2). */
const MAP_SQUARE = 64;
const RUN_TILES = 2;
const square = (n: number) => Math.floor(n / MAP_SQUARE);

/**
 * Whether a cast now could stop the bot at a map square's edge. A held player with a script queued does not move
 * (engine Player.updateMovement), and entering a square queues one, so a cast whose hold covers the entry stands the
 * bot there until the hold ends. True when a tile the hold may cover, from the last one run (its script may still be
 * queued) to the tiles run before the hold's last tick, toward `to` on either axis, is in another square than `at`.
 */
export function castMeetsEdge(from: Tile, at: Tile, to: Tile, hold: number): boolean {
    const reach = RUN_TILES * (hold - 1);
    const ahead = (a: number, b: number) => a + Math.max(-reach, Math.min(reach, b - a));
    return (['x', 'z'] as const).some(
        k => square(from[k]) !== square(at[k]) || square(ahead(at[k], to[k])) !== square(at[k]),
    );
}
type Tile = { x: number; z: number };

/** The walk's leg a step is on. */
export interface HeldLeg {
    /** The tile clicked, where the bot is and where it was a tick ago. */
    to: Tile;
    at: Tile;
    from: Tile;
    /** Tiles still to go to `to`: the walk clicks again some tiles short of it, but never in a hold (`HeldQueue.busy`). */
    tiles: number;
    /** Ticks since the leg's click. */
    since: number;
}
/** Ticks a make menu gets to open, and the ticks with no input used after its click that mean it was cancelled. */
export const MAKE_MENU_TICKS = 5;
export const MAKE_STALL_TICKS = 6;

const CLEAN_OPTION = /^(clean|identify)$/i;
const EMPTY_OPTION = /^empty$/i;

const signature = (s: BotWorldState) => s.inventory.map(i => `${i.slot}:${i.id}:${i.count}`).join(',');
/** Something open that the send would close, or that hides the inventory so the server refuses it. */
const covered = (s: BotWorldState) => s.dialog.isOpen || s.interface.isOpen || s.bank.isOpen || s.shop.isOpen;

/**
 * Up to `max` uses the pack allows now, in recipe order. Each takes the lowest slots still unused by the ones before
 * it: the brewing and stringing scripts delete the first item of the kind, not the one clicked (identify rewrites the
 * clicked slot), so any other order would leave a later send of the same tick pointing at a slot already emptied. What
 * a use makes is not used until the inventory shows it.
 */
export function nextUses(s: BotWorldState, recipes: readonly HeldRecipe[], max: number): BotAction[] {
    const left = s.inventory.map(item => ({ item, count: item.count })).sort((a, b) => a.item.slot - b.item.slot);
    const first = (id: number) => left.find(l => l.item.id === id && l.count > 0);
    const out: BotAction[] = [];
    for (const r of recipes) {
        if (r.cast || r.make || !levelFor(s, r)) continue;
        while (out.length < max) {
            const use = first(r.use);
            const on = r.on === undefined ? undefined : first(r.on);
            if (!use || (r.on !== undefined && !on)) break;
            const action = on
                ? useOn(use.item, on.item)
                : r.drop
                  ? dropOf(use.item)
                  : optionOf(use.item, r.empty ? EMPTY_OPTION : CLEAN_OPTION);
            if (!action) break;
            out.push(action);
            for (const l of [r.tool ? undefined : use, on]) if (l) l.count -= r.per ?? 1;
        }
    }
    return out;
}

const levelFor = (s: BotWorldState, r: HeldRecipe) => (findSkill(s, r.skill)?.level ?? 0) >= r.level;
const held = (s: BotWorldState, id: number) => s.inventory.find(i => i.id === id);
const countOf = (s: BotWorldState, id: number) => s.inventory.reduce((n, i) => n + (i.id === id ? i.count : 0), 0);
/** The first recipe with `key` whose inputs (and runes) the pack holds at the level. */
const ready = (s: BotWorldState, recipes: readonly HeldRecipe[], key: 'cast' | 'make') =>
    recipes.find(
        r =>
            r[key] &&
            levelFor(s, r) &&
            held(s, r.use) &&
            (r.on === undefined || held(s, r.on)) &&
            (r.cast?.needs.every(id => held(s, id)) ?? true),
    );

/** The held item the first of these casts can go on now, with its spell: the level is there and the runes are held. */
export function readyCast(
    s: BotWorldState,
    recipes: readonly HeldRecipe[],
): { item: InventoryItem; label: string; spell: number; hold: number } | undefined {
    const recipe = ready(s, recipes, 'cast');
    const item = recipe && held(s, recipe.use);
    return item && { item, label: recipe.label, spell: recipe.cast!.spell, hold: recipe.cast!.hold };
}

/** The send of a `readyCast`. */
export const castOf = (cast: { item: InventoryItem; label: string; spell: number }): BotAction => ({
    type: 'spellOnItem',
    slot: cast.item.slot,
    spellComponent: cast.spell,
    reason: `${cast.label}: cast on ${cast.item.name}`,
});

const dropOf = (item: InventoryItem): BotAction => ({ type: 'dropItem', slot: item.slot, reason: `drop ${item.name}` });

const useOn = (item: InventoryItem, target: InventoryItem): BotAction => ({
    type: 'useItemOnItem',
    sourceSlot: item.slot,
    targetSlot: target.slot,
    reason: `use ${item.name} on ${target.name}`,
});

function optionOf(item: InventoryItem, wanted: RegExp): BotAction | undefined {
    const option = item.optionsWithIndex.find(o => wanted.test(o.text));
    return (
        option && {
            type: 'useInventoryItem',
            slot: item.slot,
            optionIndex: option.opIndex,
            reason: `${option.text} ${item.name}`,
        }
    );
}

/** The recipes one run works, and whether the game still takes them. */
export class HeldQueue {
    /**
     * The last sends not yet seen to change the inventory, or (standing, a round read over several ticks) still
     * changing it: `last` follows the changes.
     */
    private sent: { tick: number; signature: string; last: string } | null = null;
    private misses = 0;
    /** The last send the client refused since the inventory last changed, for the stop log. */
    private refused: string | null = null;
    private stopped = false;
    /** The tick the last cast's delay ends: the server takes no held item packet and no walk click before it. */
    private busyUntil = 0;
    /** The runes held at the last `castNow`, until the next one has judged it. */
    private runesAtCast: number | null = null;
    /** The make under way: its menu awaited, or running with `left` inputs last seen to fall at `tick`. */
    private making: { recipe: HeldRecipe; stage: 'menu' | 'run'; tick: number; left: number } | null = null;
    private makeMisses = 0;

    constructor(readonly recipes: readonly HeldRecipe[]) {}

    /** The pack holds something to do standing still (not a cast), and the queue has not stopped. */
    hasWork(s: BotWorldState): boolean {
        return !this.stopped && (this.canMake(s) || nextUses(s, this.recipes, 1).length > 0);
    }

    /**
     * A cast still holds the player: the server refuses a walk click, and a standstill is the hold's (a script queued
     * under it), after which the bot runs on along the path it has.
     */
    holds(s: BotWorldState): boolean {
        return s.tick <= this.busyUntil;
    }

    /** The server would refuse a click sent on `s`: the last cast still holds the player. */
    busy(s: BotWorldState): boolean {
        return s.tick < this.busyUntil;
    }

    /** A walk has clicked a new leg, which empties the server's weak queue: the make starts over. */
    walked(): void {
        this.making = null;
    }

    /** The cast of at most `maxHold` ticks that could be sent now: one is ready, none still holds the player, and nothing a cast would not close hides the pack. */
    castReady(s: BotWorldState, maxHold: number): { hold: number } | undefined {
        if (this.stopped || this.making || s.interface.isOpen || s.bank.isOpen || s.shop.isOpen) return undefined;
        return this.busy(s) ? undefined : readyCast(s, this.within(maxHold));
    }

    private within(maxHold: number): HeldRecipe[] {
        return this.recipes.filter(r => r.cast && r.cast.hold <= maxHold);
    }

    /**
     * Sends the ready cast now, for a task that casts between its own clicks (mining, between two rocks): the caller has
     * seen the bot run and waits the returned hold out. Null when none is ready. The rune spent shows that the last one
     * landed, as the pack changes for other reasons here; HELD_MISS_LIMIT in a row that spent none stop the queue.
     */
    *castNow(ctx: ActionContext, maxHold: number): Op<{ hold: number } | null> {
        const s = ctx.state();
        if (!this.castReady(s, maxHold)) return null;
        const usable = this.within(maxHold);
        const runes = countOf(s, ready(s, usable, 'cast')!.cast!.needs[0]!);
        if (this.runesAtCast !== null) {
            this.misses = runes < this.runesAtCast ? 0 : this.misses + 1;
            this.runesAtCast = null;
            if (this.misses >= HELD_MISS_LIMIT) {
                yield* this.stop(s, 'the last casts spent no rune');
                return null;
            }
        }
        const cast = readyCast(s, usable)!;
        this.busyUntil = s.tick + cast.hold;
        this.runesAtCast = runes;
        const r = yield* send(castOf(cast));
        if (!r.success) this.refused = r.message;
        return { hold: cast.hold };
    }

    private canMake(s: BotWorldState): boolean {
        return this.makeMisses < HELD_MISS_LIMIT && !!ready(s, this.recipes, 'make');
    }

    /**
     * Sends the next round and returns without waiting, so the caller's own wait lets it land. Sends nothing
     * while the last sends are still to show, or under anything open but its own make menu. `leg` is the walk the step
     * is on: casts are sent only on one, where the bot is running, its next click comes after the hold and no map
     * square's edge does before it (`castMeetsEdge`).
     * After HELD_MISS_LIMIT rounds that changed nothing the queue stops for good, with a log line: whoever has the items
     * next deals with them.
     */
    *step(ctx: ActionContext, leg?: HeldLeg): Op<void> {
        const s = ctx.state();
        if (this.stopped) return;
        if (this.making?.stage === 'menu' && isSkillMenu(s.dialog)) return yield* this.answer(s);
        // A menu a walk or an arrival left unanswered, or one still up after its click (the server had dropped it, as when
        // a level-up box closes late), hides everything: close it, and the make opens its own.
        const lost = this.making?.stage === 'run' && s.tick - this.making.tick >= MAKE_MENU_TICKS;
        if ((!this.making || lost) && isSkillMenu(s.dialog) && this.canMake(s)) {
            if (lost) yield* this.missMake(s, this.making!.recipe);
            this.making = null;
            yield* send({ type: 'closeModal', reason: 'close a stale make menu' });
            return;
        }
        if (covered(s) || this.busy(s)) return;
        if (this.making && (yield* this.stepMaking(s))) return;
        const now = signature(s);
        if (this.sent) {
            // A standing round takes the server several ticks: it has landed once the inventory stands a tick.
            if (now !== this.sent.last) {
                this.sent.last = now;
                if (!leg) return;
            }
            // Any change counts as the round landed (on a walk at once, standing once it stands a tick). A state can
            // show only part of the round: the rest is then sent again, and the client or the server refuses it (each
            // slot is checked by obj id). Harmless: no item moves.
            if (now !== this.sent.signature) {
                this.misses = 0;
                this.refused = null;
            } else if (s.tick - this.sent.tick < HELD_LAND_TICKS) return;
            else if (++this.misses >= HELD_MISS_LIMIT)
                return yield* this.stop(s, 'the game took none of the last uses');
            this.sent = null;
        }
        const make = this.canMake(s) ? ready(s, this.recipes, 'make') : undefined;
        // A drop would end a make: it waits for the make to be done.
        const usable = make ? this.recipes.filter(r => !r.drop) : this.recipes;
        const standing = s.player?.combat.inCombat ? PACKETS_A_TICK : HELD_STANDING_PER_ROUND;
        const uses = nextUses(s, usable, leg ? HELD_PER_ROUND : standing);
        // Noted before the sends, so a run cancelled between them does not send the same uses again at once.
        if (uses.length > 0) {
            this.sent = { tick: s.tick, signature: now, last: now };
            for (const r of yield* sendAll(uses)) if (!r.success) this.refused = r.message;
            return;
        }
        if (make) {
            this.making = { recipe: make, stage: 'menu', tick: s.tick, left: countOf(s, make.on!) };
            yield* send(useOn(held(s, make.use)!, held(s, make.on!)!));
            return;
        }
        const running =
            leg && leg.since >= CAST_AFTER_CLICK_TICKS && (leg.at.x !== leg.from.x || leg.at.z !== leg.from.z);
        const cast = running ? readyCast(s, this.recipes) : undefined;
        if (!cast || leg!.tiles < RUN_TILES * cast.hold || castMeetsEdge(leg!.from, leg!.at, leg!.to, cast.hold))
            return;
        this.busyUntil = s.tick + cast.hold;
        this.sent = { tick: s.tick, signature: now, last: now };
        yield* send(castOf(cast));
    }

    /** Whether the make under way still holds the queue: false once it is done or was cancelled. */
    private *stepMaking(s: BotWorldState): Op<boolean> {
        const m = this.making!;
        const left = countOf(s, m.recipe.on!);
        if (left === 0) this.making = null;
        else if (m.stage === 'menu') {
            if (s.tick - m.tick < MAKE_MENU_TICKS) return true;
            this.making = null;
            yield* this.missMake(s, m.recipe);
        } else {
            if (left < m.left) {
                m.left = left;
                m.tick = s.tick;
                this.makeMisses = 0;
            } else if (s.tick - m.tick >= MAKE_STALL_TICKS) this.making = null;
        }
        return this.making !== null;
    }

    /** A make try that came to nothing; the HELD_MISS_LIMIT-th in a row ends the make for the run, with a log line. */
    private *missMake(s: BotWorldState, recipe: HeldRecipe): Op<void> {
        if (++this.makeMisses !== HELD_MISS_LIMIT) return;
        const said = s.gameMessages.at(-1)?.text ?? 'none';
        yield* log(
            `held items: gave up on "${recipe.label}" after ${HELD_MISS_LIMIT} tries came to nothing; last game message: ${said}`,
        );
    }

    private *answer(s: BotWorldState): Op<void> {
        const m = this.making!;
        const options = s.dialog.options;
        const product = resolveSkillDialogProduct(options, m.recipe.make!.option);
        const at = product ? options.indexOf(product) : -1;
        const button = options.slice(Math.max(0, at - 3), Math.max(0, at)).find(o => /make 10/i.test(o.text));
        const pick = button ?? product;
        if (!pick) {
            this.makeMisses = HELD_MISS_LIMIT;
            this.making = null;
            yield* send({ type: 'closeModal', reason: 'close make menu' });
            return yield* log(`held items: no "${m.recipe.make!.option}" in the make menu`);
        }
        m.stage = 'run';
        m.tick = s.tick;
        yield* send({ type: 'clickDialogOption', optionIndex: pick.index, reason: m.recipe.label });
    }

    /** Stops the queue for the rest of the run: `hasWork` is false from here on. */
    *stop(s: BotWorldState, why: string): Op<void> {
        this.stopped = true;
        const said = s.gameMessages.at(-1)?.text ?? 'none';
        const refused = this.refused === null ? '' : `; last send refused: ${this.refused}`;
        yield* log(`held items: stopped (${why})${refused}; last game message: ${said}`);
    }
}

/**
 * Works `queue` standing still until the pack holds nothing for it, or it stops (at the latest after HELD_STALL_TICKS
 * without a change to the inventory). Returns early, the queue still going, when the step's budget runs low.
 */
export function* workQueue(ctx: ActionContext, queue: HeldQueue): Op<void> {
    let seen = signature(ctx.state());
    let changedAt = ctx.state().tick;
    while (queue.hasWork(ctx.state())) {
        const s = ctx.state();
        const now = signature(s);
        if (now !== seen) {
            seen = now;
            changedAt = s.tick;
        } else if (s.tick - changedAt >= HELD_STALL_TICKS) {
            return yield* queue.stop(s, `the inventory did not change in ${HELD_STALL_TICKS} ticks`);
        }
        if ((ctx.stepTicksLeft() ?? Infinity) <= HELD_BUDGET_RESERVE_TICKS) return;
        yield* queue.step(ctx);
        yield* wait('held items', () => false, 1);
    }
}
