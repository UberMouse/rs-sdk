// How a scripted world answers the bot's sends (TimelineOptions.react): the timeline says what the
// world does by itself, these what the bot does to it.
import type { BotAction, BotWorldState } from '../../sdk/types';
import { ITEM_COMPONENT, NOTE_COMPONENT } from '../actions/bank';
import { SMITHING_INTERFACE } from '../actions/dismiss';
import { SMELT_OPTION } from '../actions/smith';
import type { Effect } from '../core/drivers/timeline';
import { type BankContents, type ShopContents, stackable, world } from './world';

/**
 * One fewer of item `id`, taken from `slot` when it holds it; other slots keep their places, as in the
 * game. Once the scripted inventory holds no such item it returns the state unchanged, which retires the
 * effect (see Effect): an item the script adds later is not the one that was eaten or dropped.
 */
export const takeOne =
    (id: number, slot: number): Effect =>
    s => {
        const item = s.inventory.find(i => i.slot === slot && i.id === id) ?? s.inventory.find(i => i.id === id);
        if (!item) return s;
        const inventory =
            item.count > 1
                ? s.inventory.map(i => (i === item ? { ...i, count: i.count - 1 } : i))
                : s.inventory.filter(i => i !== item);
        return { ...s, inventory };
    };

/**
 * The default world reaction: an item eaten or drunk, or dropped, leaves the inventory on the next
 * tick. Everything else changes only as the timeline says.
 */
export function consume(action: BotAction, state: BotWorldState): Effect | undefined {
    if (action.type !== 'useInventoryItem' && action.type !== 'dropItem') return undefined;
    const item = state.inventory.find(i => i.slot === action.slot);
    if (!item) return undefined;
    if (action.type === 'useInventoryItem') {
        const option = item.optionsWithIndex.find(o => o.opIndex === action.optionIndex);
        if (!option || !/^(eat|drink)$/i.test(option.text)) return undefined;
    }
    return takeOne(item.id, item.slot);
}

type Tile = { x: number; z: number };
export type React = (action: BotAction, state: BotWorldState) => Effect | undefined;

/** `consume`, and what is eaten gives `heals` Hitpoints back, up to the bot's full ones. */
export const eating =
    (heals: number): React =>
    (action, state) => {
        const eaten = consume(action, state);
        if (!eaten || action.type !== 'useInventoryItem') return eaten;
        return s => {
            const next = eaten(s);
            if (next === s || !next.player) return next;
            const { hp, maxHp } = next.player;
            return { ...next, player: { ...next.player, hp: Math.min(maxHp, hp + heals) } };
        };
    };

/** The first of the overhead prayers in the prayer book: Protect from Magic, Missiles and Melee. */
const OVERHEAD = 12;
/**
 * A click turns round what the prayer is when it lands, and an overhead one that goes on turns the other two off. What it
 * turned to is worked out on that tick alone and held until the script shows it: not at the send, as the two clicks of a
 * flick are sent on one tick and the second turns round what the first made.
 */
export const prayerClicks: React = action => {
    if (action.type !== 'togglePrayer') return undefined;
    const { prayerIndex: clicked } = action;
    let on: boolean | undefined;
    return s => {
        const { activePrayers } = s.prayers;
        on ??= !activePrayers[clicked];
        const after = activePrayers.map((was, i) =>
            i === clicked ? on! : was && !(on && i >= OVERHEAD && clicked >= OVERHEAD),
        );
        if (after.every((now, i) => now === activePrayers[i])) return s;
        return { ...s, prayers: { ...s.prayers, activePrayers: after } };
    };
};

/** Tiles the bot runs a tick, as the server moves a running player. */
const RUN_TILES = 2;

/**
 * The bot walks as the server runs it: from where it stood at the send, RUN_TILES a tick (a diagonal
 * step while both axes differ) to a walk's destination, and stays there; a newer walk takes over from
 * where the bot then stands. `blocked(from, to, state)` refuses a step (a wall, a shut door), which
 * ends that tick's movement. `turns` gives the tiles the way there from `at` bends at (the client finds its own path); straight
 * without it. Everything else falls back to `fallback` (default `consume`).
 */
export function walking(
    fallback: React = consume,
    blocked: (from: Tile, to: Tile, state: BotWorldState) => boolean = () => false,
    turns: (to: Tile, at: Tile) => Tile[] = () => [],
): React {
    let latest = 0;
    return (action, state) => {
        if (action.type !== 'walkTo') return fallback(action, state);
        const p = state.player;
        if (!p) return undefined;
        const walk = ++latest;
        let at: Tile = { x: p.worldX, z: p.worldZ };
        const way = [...turns(action, at), { x: action.x, z: action.z }];
        return s => {
            // A newer walk replaced this one: retire.
            if (walk !== latest) return s;
            for (let i = 0; i < RUN_TILES; i++) {
                while (way.length > 1 && way[0]!.x === at.x && way[0]!.z === at.z) way.shift();
                const to = way[0]!;
                const next = { x: at.x + Math.sign(to.x - at.x), z: at.z + Math.sign(to.z - at.z) };
                if ((next.x === at.x && next.z === at.z) || blocked(at, next, s)) break;
                at = next;
            }
            return world(s).player({ at }).build();
        };
    };
}

/**
 * A bank scripted world: a close leaves the bank closed, deposits and withdrawals move items between
 * the inventory and the bank (a stack by its size, the rest a slot each), and the note toggle flips
 * `noteMode`. Like `consume` it applies on top of every scripted state until the script no longer
 * holds what it moves. Falls back to `consume`, so food still leaves the inventory.
 */
export function bankWorld(action: BotAction, state: BotWorldState): Effect | undefined {
    switch (action.type) {
        case 'closeModal':
            return s => (s.bank.isOpen || s.interface.isOpen ? world(s).bank(false).build() : s);
        case 'clickComponent': {
            const note = action.componentId === NOTE_COMPONENT;
            if (!note && action.componentId !== ITEM_COMPONENT) return undefined;
            return s => (s.bank.noteMode === note ? s : { ...s, bank: { ...s.bank, noteMode: note } });
        }
        case 'bankDeposit': {
            const item = state.inventory.find(i => i.slot === action.slot);
            if (!item) return undefined;
            return s => {
                const held = s.inventory.filter(i => i.id === item.id).reduce((n, i) => n + i.count, 0);
                if (held === 0) return s;
                const moved = action.amount === -1 ? held : Math.min(action.amount, held);
                const banked = s.bank.items.find(b => b.id === item.id)?.count ?? 0;
                return restock(s, item, held - moved, banked + moved);
            };
        }
        case 'bankWithdraw': {
            const item = state.bank.items.find(b => b.slot === action.slot);
            if (!item) return undefined;
            return s => {
                const banked = s.bank.items.find(b => b.id === item.id)?.count ?? 0;
                if (banked === 0) return s;
                const asked = action.amount === -1 ? banked : Math.min(action.amount, banked);
                if (s.bank.noteMode && !stackable(item.name)) return withNotes(s, item, asked, banked - asked);
                // The server gives no more than the pack takes.
                const moved = stackable(item.name) ? asked : Math.min(asked, 28 - s.inventory.length);
                if (moved === 0) return s;
                const held = s.inventory.filter(i => i.id === item.id).reduce((n, i) => n + i.count, 0);
                return restock(s, item, held + moved, banked - moved);
            };
        }
        default:
            return consume(action, state);
    }
}

/** `s` with `count` more of `item` in the pack as notes, one row under the note's id (the item's plus one), if one fits. */
function withNotes(s: BotWorldState, item: { id: number; name: string }, count: number, banked: number): BotWorldState {
    const id = item.id + 1;
    const held = s.inventory.find(i => i.id === id);
    if (!held && s.inventory.length >= 28) return s;
    const row = { id, name: item.name, count: (held?.count ?? 0) + count, slot: 0, optionsWithIndex: [] };
    const next = restock(s, item, s.inventory.filter(i => i.id === item.id).length, banked);
    const inventory = [...next.inventory.filter(i => i.id !== id), row].map((i, slot) => ({ ...i, slot }));
    return { ...next, inventory };
}

/** `s` holding `held` of `item` in the inventory and `banked` in the bank (the bank keeps its other slots). */
function restock(s: BotWorldState, item: { id: number; name: string }, held: number, banked: number): BotWorldState {
    const bank: BankContents = s.bank.items
        .filter(b => b.id !== item.id)
        .map(b => ({ name: b.name, count: b.count, id: b.id }));
    if (banked > 0) bank.push({ name: item.name, count: banked, id: item.id });
    // `inv` replaces by name, so rows of other ids sharing the name (every grimy herb is "Herb") are put back.
    const others = s.inventory.filter(i => i.id !== item.id);
    const next = world(s).inv(item.name, held, { id: item.id }).bank(bank, s.bank.noteMode).build();
    const mine = next.inventory.filter(i => i.id === item.id);
    return { ...next, inventory: [...others, ...mine].map((i, slot) => ({ ...i, slot })) };
}

/**
 * `bankWorld` plus a bank that opens, holding `contents`, when the bot uses a bank booth or banker.
 * The opening reapplies on every scripted state, so a close is only seen while it is the later effect.
 */
export const bankReact =
    (contents: BankContents) =>
    (action: BotAction, state: BotWorldState): Effect | undefined => {
        if ((action.type === 'interactLoc' || action.type === 'interactNpc') && /bank/i.test(action.reason))
            return s => (s.bank.isOpen ? s : world(s).bank(contents).build());
        return bankWorld(action, state);
    };

const COINS = 'Coins';
const COINS_ID = 995;
const heldOf = (s: BotWorldState, id: number) => s.inventory.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);

/**
 * A shop scripted world: a close (closeShop, or closeModal, which sends the same packet) leaves the shop closed, a buy moves units from the shelf to the
 * inventory for coins (as many as the stock and the coins allow), a sell moves them back for the shop's
 * price. Like `bankWorld` it applies on top of every scripted state until nothing is left to move, and
 * falls back to `consume`.
 */
export function shopWorld(action: BotAction, state: BotWorldState): Effect | undefined {
    switch (action.type) {
        case 'closeShop':
        case 'closeModal':
            return s => (s.shop.isOpen || s.interface.isOpen ? world(s).shop(false).build() : s);
        case 'shopBuy': {
            const line = state.shop.shopItems.find(i => i.slot === action.slot);
            if (!line) return undefined;
            // The server's refusal, said once: on the tick this packet was first found short.
            let at: number | undefined;
            const told = (s: BotWorldState, text: string): BotWorldState => {
                at ??= s.tick;
                const message = { type: 0, text, sender: '', tick: at, fromSelf: false };
                return { ...s, gameMessages: [...s.gameMessages, message] };
            };
            let took = false;
            return s => {
                const stock = s.shop.shopItems.find(i => i.id === line.id);
                if (!stock) return s;
                const coins = heldOf(s, COINS_ID);
                const affordable = stock.buyPrice > 0 ? Math.floor(coins / stock.buyPrice) : action.amount;
                const moved = Math.min(action.amount, stock.count, affordable);
                const why =
                    stock.count < action.amount ? 'The shop has run out of stock.' : "You don't have enough coins.";
                // A packet that could never buy anything is only refused; one that bought retires once the script has it.
                if (moved <= 0) return took ? s : told(s, why);
                took = true;
                const bought = world(s)
                    .inv(COINS, coins - stock.buyPrice * moved)
                    .inv(line.name, heldOf(s, line.id) + moved, { id: line.id })
                    .build();
                const shopItems = bought.shop.shopItems.map(i =>
                    i.id === line.id ? { ...i, count: i.count - moved } : i,
                );
                const after = { ...bought, shop: { ...bought.shop, shopItems } };
                return moved < action.amount ? told(after, why) : after;
            };
        }
        case 'shopSell': {
            const line = state.shop.playerItems.find(i => i.slot === action.slot);
            if (!line) return undefined;
            return s => {
                const held = heldOf(s, line.id);
                if (held === 0) return s;
                const moved = Math.min(action.amount, held);
                const sold = world(s)
                    .inv(line.name, held - moved, { id: line.id })
                    .inv(COINS, heldOf(s, COINS_ID) + line.sellPrice * moved)
                    .build();
                const shopItems = sold.shop.shopItems.map(i =>
                    i.id === line.id ? { ...i, count: i.count + moved } : i,
                );
                return { ...sold, shop: { ...sold.shop, shopItems } };
            };
        }
        default:
            return consume(action, state);
    }
}

/** `shopWorld` plus a shop that opens, stocking `lines` and paying `buys` (see `World.shop`), when the bot trades with an NPC. */
export const shopReact =
    (lines: ShopContents, buys: Record<string, number> = {}) =>
    (action: BotAction, state: BotWorldState): Effect | undefined => {
        if (action.type === 'interactNpc' && /trade/i.test(action.reason))
            return s => (s.shop.isOpen ? s : world(s).shop(lines, buys).build());
        return shopWorld(action, state);
    };

/** What one smithing action takes from the inventory and gives back, with the Smithing XP it pays. */
interface SmithyWork {
    takes: { name: string; count: number }[];
    /** `count` items per action (default 1): nails come two to a bar, in one stack. */
    gives: { name: string; id: number; count?: number };
    xp: number;
}

const ANVIL = /^anvil$/i;
type LocTarget = { x: number; z: number; locId: number };
const targetLoc = (s: BotWorldState, a: LocTarget) =>
    s.nearbyLocs.find(l => l.id === a.locId && l.x === a.x && l.z === a.z);
/** The name of the loc a send targets, '' when it is not in view. */
const locName = (s: BotWorldState, a: LocTarget) => targetLoc(s, a)?.name ?? '';
/** The option an interactLoc send takes on its loc, '' when neither is in view. */
const locOption = (s: BotWorldState, a: LocTarget & { optionIndex: number }) =>
    targetLoc(s, a)?.optionsWithIndex.find(o => o.opIndex === a.optionIndex)?.text ?? '';

/**
 * A furnace and an anvil as the game runs them: a bar used on an anvil opens the smithing interface, the
 * furnace's Smelt option opens the smelting menu (`menu`, its option labels), a click in either closes
 * it and makes one `work` (its inputs leave the inventory, the product and the XP arrive), and a
 * closeModal takes either away, all from the next tick. Unlike the other worlds it counts what it made
 * and lays that over every scripted state, so a script needs no inventory or XP changes. A fresh one per
 * run: it keeps its count across sends. With `work` null a click closes what it answers and makes
 * nothing (the game ignoring it). Falls back to `consume`.
 */
export function smithyReact(work: SmithyWork | null, menu: string[] = []) {
    let open: 'anvil' | 'menu' | null = null;
    let made = 0;
    let projecting = false;
    const project: Effect = s => {
        let w = world(s);
        if (open === 'anvil') w = w.modal(SMITHING_INTERFACE);
        if (open === 'menu') w = w.dialog({ options: menu });
        if (!work || made === 0) return w.build();
        for (const t of work.takes) {
            const item = s.inventory.find(i => i.name.toLowerCase() === t.name.toLowerCase());
            if (item) w = w.inv(t.name, Math.max(0, heldOf(s, item.id) - t.count * made), { id: item.id });
        }
        w = w.inv(work.gives.name, heldOf(s, work.gives.id) + made * (work.gives.count ?? 1), { id: work.gives.id });
        const skill = s.skills.find(k => k.name === 'Smithing');
        return w.skill('Smithing', skill?.baseLevel ?? 1, (skill?.experience ?? 0) + work.xp * made).build();
    };
    return (action: BotAction, state: BotWorldState): Effect | undefined => {
        switch (action.type) {
            case 'useItemOnLoc':
                if (ANVIL.test(locName(state, action))) open = 'anvil';
                break;
            case 'interactLoc':
                if (SMELT_OPTION.test(locOption(state, action))) open = 'menu';
                break;
            case 'clickComponentWithOption':
            case 'clickDialogOption': {
                const answered = action.type === 'clickComponentWithOption' ? 'anvil' : 'menu';
                if (open !== answered) return undefined;
                open = null;
                // The anvil's Make 1, 5 and 10 buttons are options 1-3; the batch lands at once here.
                made +=
                    action.type === 'clickComponentWithOption' ? ([1, 5, 10][(action.optionIndex ?? 1) - 1] ?? 1) : 1;
                break;
            }
            case 'closeModal':
                open = null;
                break;
            default:
                return consume(action, state);
        }
        // One projection over every later state; the sends after the first only move the count.
        if (projecting) return undefined;
        projecting = true;
        return project;
    };
}

/** `react`, with `consume` for the sends it leaves alone: a script that models a dialog or a course still has its food eaten. */
export const orConsume =
    (react: React): React =>
    (action, state) =>
        react(action, state) ?? consume(action, state);

/** A system message that arrived on `tick` and stays in the client's buffer, as the server's answer to a send does. */
export const said =
    (text: string, tick: number) =>
    (s: BotWorldState): BotWorldState => ({
        ...s,
        gameMessages: [...s.gameMessages, { type: 0, text, sender: '', tick, fromSelf: false }],
    });
