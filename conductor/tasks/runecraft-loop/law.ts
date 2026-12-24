// What a Law altar trip of runecraft-loop adds: a bank stop each way and the ship to Entrana. The monk of Entrana takes nobody
// with a pickaxe, held or worn, so it waits in the bank from Falador East until Varrock East. The talisman and the Fire rune
// of the way back wait there in turn while the bot mines, and the way back is paid from the Laws just bound: 25 essence a trip.
import type { BotAction, BotWorldState, InventoryItem, NearbyNpc } from '../../../sdk/types';
import { closeBank, openBank, type Move, transfer } from '../../actions/bank';
import { interactLoc, interactNpc } from '../../actions/interact';
import { inScene } from '../../actions/run-hops';
import { cleanText, pageOf } from '../../actions/dialog';
import { PAGE_WAIT_TICKS } from '../../actions/talk';
import { UNEQUIP_OPTION_INDEX } from '../../actions/unequip';
import { log, type Op, send, sendAll, wait } from '../../core/op';
import { itemData } from '../../lib/combat-data';
import { ESSENCE } from '../../lib/runecraft';
import {
    BANK_BOOTH_ID,
    type BankStop,
    ENTRANA_MONK,
    FALADOR_STOP,
    GANGPLANK,
    LOOP_ALTARS,
    onEntrana,
    VARROCK_STOP,
} from '../../lib/runecraft-loop';
import { ableOf, pattern, PICKAXE, usable } from '../../lib/intents';
import { chebyshev, countItems, exactName, INVENTORY_SLOTS } from '../../lib/util';
import type { ActionContext } from '../../actions/context';
import { clickLapsed, posOf } from './lapse';

export const isPickaxe = (name: string) => pattern(PICKAXE).test(name);
const { talisman } = LOOP_ALTARS.law;

/** A count to carry: exactly `count` (its slot is free once it is cast), or the whole stack with at least `count`. */
interface Carry {
    item: string;
    count: number;
    stack?: boolean;
}
export interface Kit {
    stop: BankStop;
    pickaxe: boolean;
    carry: readonly Carry[];
    /** What the next bank stop hands out: looked for in the bank here, before the trip depends on it. */
    next?: readonly Carry[];
}
/** Into the mine: three stacks, so 25 essence. The one Water rune goes with the cast out, which makes room to take the pickaxe off. */
export const MINE_KIT: Kit = {
    stop: VARROCK_STOP,
    pickaxe: true,
    carry: [
        { item: 'Law rune', count: 1, stack: true },
        { item: 'Air rune', count: 6, stack: true },
        { item: 'Water rune', count: 1 },
    ],
    next: [
        { item: talisman, count: 1 },
        { item: 'Fire rune', count: 1 },
    ],
};
/** Onto the ship, with the essence. */
export const SHIP_KIT: Kit = {
    stop: FALADOR_STOP,
    pickaxe: false,
    carry: [
        { item: talisman, count: 1 },
        { item: 'Fire rune', count: 1 },
        { item: 'Air rune', count: 3, stack: true },
    ],
};

/** Worn slots the monk does not look at: neck, ring and ammunition (monk_of_entrana.rs2 names the categories). */
const FREE_SLOTS = new Set([2, 12, 13]);
/** Of the feet he refuses metal and Mystic boots; Climbing boots and other soft ones are of no category he names. */
const FEET_SLOT = 10;
const softBoots = (i: InventoryItem) => i.slot === FEET_SLOT && itemData(i.name)?.category !== 'armour_feet';
/** What is worn that would keep the bot off the ship; the pickaxe, which the trip banks itself, is not counted. */
export const refusedWorn = (s: BotWorldState): InventoryItem[] =>
    s.equipment.filter(i => !FREE_SLOTS.has(i.slot) && !softBoots(i) && !isPickaxe(i.name));

const wornPickaxe = (s: BotWorldState) => s.equipment.find(i => isPickaxe(i.name));
const heldPickaxe = (s: BotWorldState) => s.inventory.find(i => isPickaxe(i.name));
const carried = (kit: Kit, name: string) => kit.carry.find(c => exactName(c.item).test(name));

/** The pack holds the kit and nothing else, essence aside. */
export function kitReady(s: BotWorldState, kit: Kit): boolean {
    const pickaxes = s.inventory.filter(i => isPickaxe(i.name)).length + (wornPickaxe(s) ? 1 : 0);
    return (
        pickaxes === (kit.pickaxe ? 1 : 0) &&
        s.inventory.every(i => ESSENCE.test(i.name) || isPickaxe(i.name) || carried(kit, i.name)) &&
        kit.carry.every(c => {
            const n = countItems(s, exactName(c.item));
            return c.stack ? n >= c.count : n === c.count;
        })
    );
}

/** The moves at the open bank that make the pack `kit`, and what neither the pack nor the bank has. */
export function kitMoves(s: BotWorldState, kit: Kit): { moves: Move[]; short: string[] } {
    const deposits: Move[] = [];
    const withdrawals: Move[] = [];
    const short: string[] = [];
    const seen = new Set<number>();
    const wantPickaxe = kit.pickaxe && !wornPickaxe(s);
    const keep = wantPickaxe ? heldPickaxe(s) : undefined;
    for (const item of s.inventory) {
        if (seen.has(item.id) || ESSENCE.test(item.name) || item.id === keep?.id) continue;
        seen.add(item.id);
        const c = carried(kit, item.name);
        const n = countItems(s, exactName(item.name));
        if (!c) deposits.push({ deposit: item, amount: 'all' });
        else if (!c.stack && n > c.count) deposits.push({ deposit: item, amount: n - c.count });
    }
    if (wantPickaxe && !keep) {
        const row = usable(PICKAXE, ableOf(s))
            .map(p => s.bank.items.find(i => exactName(p).test(i.name)))
            .find(r => r);
        if (row) withdrawals.push({ withdraw: row, amount: 1 });
        else short.push('a pickaxe');
    }
    const spares = keep ? s.inventory.filter(i => i.id === keep.id).length - 1 : 0;
    if (keep && spares > 0) deposits.push({ deposit: keep, amount: spares });
    for (const c of kit.carry) {
        const lacks = c.count - countItems(s, exactName(c.item));
        if (lacks <= 0) continue;
        const row = s.bank.items.find(i => exactName(c.item).test(i.name) && i.count > 0);
        if (!row || row.count < lacks) short.push(`${lacks} more ${c.item}`);
        else withdrawals.push({ withdraw: row, amount: c.stack ? 'all' : lacks });
    }
    for (const c of kit.next ?? []) {
        const name = exactName(c.item);
        const lacks = c.count - countItems(s, name) - (s.bank.items.find(i => name.test(i.name))?.count ?? 0);
        if (lacks > 0) short.push(`${lacks} more ${c.item}`);
    }
    return { moves: [...deposits, ...withdrawals], short };
}

/** The run to the booth from the far side of the scene, and the bank opening. */
export const BOOTH_TICKS = 60;
export type BankStopResult = { ok: true } | { ok: false; message: string; short?: string[] };

/**
 * Makes the pack `kit` at its bank. The booth is clicked from anywhere in the scene, behind the click that takes the pickaxe
 * off, and the bank is shut by a run to `onward`. A pack too full to take the pickaxe off is emptied first: the caller's
 * step runs again until `kitReady`.
 */
export function* bankKit(ctx: ActionContext, kit: Kit, onward: { x: number; z: number }): Op<BankStopResult> {
    if (!ctx.state().bank.isOpen) {
        const s = ctx.state();
        const worn = wornPickaxe(s);
        const off: BotAction[] =
            !kit.pickaxe && worn && s.inventory.length < INVENTORY_SLOTS
                ? [
                      {
                          type: 'useEquipmentItem',
                          slot: worn.slot,
                          optionIndex: UNEQUIP_OPTION_INDEX,
                          reason: `remove ${worn.name}`,
                      },
                  ]
                : [];
        const { booth, label } = kit.stop;
        const sent = yield* sendAll([
            ...off,
            {
                type: 'interactLoc',
                x: booth.x,
                z: booth.z,
                locId: BANK_BOOTH_ID,
                optionIndex: BOOTH_BANK_OPTION,
                reason: 'Use-quickly Bank booth',
            },
        ]);
        const click = sent.at(-1);
        if (!click?.success) return { ok: false, message: `${label}: ${click?.message}` };
        const w = yield* wait(`open ${label}`, st => st.bank.isOpen, BOOTH_TICKS);
        if (w.kind !== 'met') {
            // Beside the booth with no bank: the ordinary way, which also tries a banker.
            const opened = yield* openBank(ctx);
            if (!opened.ok) return { ok: false, message: `${label}: ${opened.message}` };
        }
    }
    const { moves, short } = kitMoves(ctx.state(), kit);
    if (short.length > 0) return { ok: false, message: `${kit.stop.label} lacks ${short.join(', ')}`, short };
    // Nothing to move and still no kit (the bank found open with the pickaxe worn): shut it, so the next go takes it off.
    if (moves.length === 0 && !kitReady(ctx.state(), kit)) {
        yield* closeBank(ctx);
        return { ok: false, message: `${kit.stop.label} had nothing to move for the trip` };
    }
    const { x, z } = onward;
    const results = yield* transfer(ctx, moves, {
        close: true,
        behind: () => [{ type: 'walkTo', x, z, running: true, reason: `run to (${x}, ${z})` }],
    });
    const bad = results.find(r => !r.ok);
    return bad ? { ok: false, message: bad.message } : { ok: true };
}

/** bankbooth `op2=Use-quickly` (the first option opens the banker's dialog). */
const BOOTH_BANK_OPTION = 2;

export const boothInScene = (s: BotWorldState, kit: Kit) => inScene(s, kit.stop.booth);
export const monkIn = (s: BotWorldState): NearbyNpc | undefined =>
    s.nearbyNpcs.filter(n => ENTRANA_MONK.test(n.name)).sort((a, b) => a.distance - b.distance)[0];

export const byEntrana = (s: BotWorldState) => onEntrana(posOf(s));
const GO = /okay, i'm ready to go/i;
const REFUSED = /no weapons or armour|do not try and deceive/i;
/** The run to the monk from where he comes into view, and his first page. */
const MONK_TICKS = 25;
/** Clicks on a monk in one try, a new one when the last lapsed as he walked about. */
const MONK_CLICKS = 3;
/** The crossing (set_sail's p_delay(13)) after his last page. */
const SAIL_TICKS = 25;
/** His eight pages, and some over for one shown twice. */
const PAGES = 16;
export const BOARD_TICKS = MONK_CLICKS * MONK_TICKS + PAGES * PAGE_WAIT_TICKS + SAIL_TICKS;

/** Talks a monk of Entrana into the crossing and waits for the deck there. `refused` is his search finding something. */
export function* sail(
    ctx: ActionContext,
    monk: NearbyNpc,
): Op<{ ok: true } | { ok: false; message: string; refused?: true }> {
    let target: NearbyNpc | undefined = monk;
    for (let i = 0; i < MONK_CLICKS && target && !ctx.state().dialog.isOpen; i++) {
        const { index } = target;
        const sent = yield* interactNpc(target, /^talk-?to$/i);
        if (!sent.ok) return { ok: false, message: sent.message };
        const lapsed = clickLapsed(ctx.state(), s => s.nearbyNpcs.find(n => n.index === index));
        yield* wait('the monk of Entrana', s => s.dialog.isOpen || lapsed(s), MONK_TICKS);
        target = monkIn(ctx.state());
    }
    if (!ctx.state().dialog.isOpen) return { ok: false, message: 'the monk of Entrana said nothing' };
    for (let i = 0; i < PAGES && !byEntrana(ctx.state()); i++) {
        const { dialog } = ctx.state();
        if (!dialog.isOpen) {
            const w = yield* wait('the ship to Entrana', s => byEntrana(s) || s.dialog.isOpen, SAIL_TICKS);
            if (w.kind !== 'met') return { ok: false, message: 'the ship did not sail' };
            continue;
        }
        const page = pageOf(dialog);
        if (REFUSED.test(page)) return { ok: false, refused: true, message: 'the monk of Entrana refused the gear' };
        const option =
            dialog.options.length > 1 ? dialog.options.find(o => GO.test(cleanText(o.text))) : dialog.options[0];
        if (dialog.options.length > 1 && !option)
            return { ok: false, message: 'the monk of Entrana offered no passage' };
        const sent = yield* send({
            type: 'clickDialogOption',
            optionIndex: option?.index ?? 0,
            reason: 'answer the monk',
        });
        if (!sent.success) return { ok: false, message: sent.message };
        yield* wait(
            'his next page',
            s => byEntrana(s) || !s.dialog.isOpen || pageOf(s.dialog) !== page,
            PAGE_WAIT_TICKS,
        );
    }
    return byEntrana(ctx.state()) ? { ok: true } : { ok: false, message: 'the monk of Entrana talked on' };
}

export const GANGPLANK_TICKS = 15;
/** Off the ship's deck at Entrana. */
export function* goAshore(ctx: ActionContext): Op<{ ok: boolean; message: string }> {
    const plank = ctx.state().nearbyLocs.find(l => l.id === GANGPLANK.id && chebyshev(l, GANGPLANK) === 0);
    if (!plank) return { ok: false, message: 'no gangplank in view' };
    const sent = yield* interactLoc(plank, /^cross$/i);
    if (!sent.ok) return { ok: false, message: sent.message };
    const w = yield* wait('off the ship', s => s.player?.level === 0, GANGPLANK_TICKS);
    if (w.kind !== 'met') yield* log('the gangplank did not take the bot ashore');
    return { ok: w.kind === 'met', message: 'still on the ship' };
}
