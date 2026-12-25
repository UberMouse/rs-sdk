// A poisoned bot with neither food nor antipoison: what it fetches from a bank.
import type { BotWorldState, InventoryItem } from '../../../sdk/types';
import type { ActionContext } from '../../actions/context';
import { deposit, withBank, withdraw } from '../../actions/bank';
import { castWhenFree, TELEPORT_WAIT_TICKS, TELEPORTS } from '../../actions/teleport';
import { walkTo } from '../../actions/walk';
import { log, type Op } from '../../core/op';
import { nearestBank } from '../banks';
import { isFood } from '../interrupts';
import { chebyshev, INVENTORY_SLOTS } from '../util';
import { castClicks, escapeSpell, RECOVERY_SPELLS } from './teleport-out';
import { FLEE_TOLERANCE } from './ways-out';

/** A bank at most this far (tiles) is walked to for a poisoned bot with no food. */
const BANK_REACH = 60;
/** Food withdrawn at that bank, by name, best first. */
const RECOVERY_FOODS = [
    'Shark',
    'Sea turtle',
    'Manta ray',
    'Swordfish',
    'Lobster',
    'Bass',
    'Tuna',
    'Salmon',
    'Trout',
    'Pike',
    'Cake',
    'Bread',
    'Cooked meat',
    'Cooked chicken',
    'Herring',
    'Sardine',
    'Shrimps',
    'Kebab',
];
const RECOVERY_FOOD_COUNT = 5;
/** Antipoison and superantipoison doses, as the bank and pack name them. */
const ANTIPOISON = /antipoison/i;

export const antidoteIn = (s: BotWorldState): InventoryItem | undefined =>
    s.inventory.find(i => ANTIPOISON.test(i.name));

/** Walks to a bank within BANK_REACH (teleporting nearer one first if need be) and takes an antipoison and food. */
export function* bankRecovery(ctx: ActionContext, deadline: number, actions: string[], teleported: boolean): Op<void> {
    const near = () => {
        const p = ctx.state().player;
        if (!p) return undefined;
        const bank = nearestBank({ level: p.level, x: p.worldX, z: p.worldZ });
        return bank && chebyshev({ x: p.worldX, z: p.worldZ }, bank.stand) <= BANK_REACH ? bank : undefined;
    };
    let bank = near();
    const spell = !bank && !teleported ? escapeSpell(ctx.state(), RECOVERY_SPELLS) : null;
    const left = deadline - ctx.state().tick;
    if (spell && left >= TELEPORT_WAIT_TICKS) {
        const r = yield* castWhenFree(ctx, TELEPORTS[spell], { clicks: castClicks(left) });
        if (r.ok) actions.push(`teleported ${spell}`);
        else return void (yield* log(`epilogue: ${TELEPORTS[spell].name} failed: ${r.message}`));
        bank = near();
    }
    if (!bank) return void (yield* log('epilogue: no bank in reach'));
    const w = yield* walkTo(ctx, bank.stand.x, bank.stand.z, FLEE_TOLERANCE, {
        level: bank.stand.level,
        maxTicks: Math.max(1, deadline - ctx.state().tick),
        reserveTicks: 0,
    });
    if (!w.ok) return void (yield* log(`epilogue: could not reach the bank: ${w.message}`));
    const r = yield* withBank(ctx, takeRecovery(ctx, actions));
    if (!r.ok) yield* log(`epilogue: ${r.message}`);
}

function* takeRecovery(ctx: ActionContext, actions: string[]): Op<void> {
    const held = () => ctx.state().bank.items;
    // A full pack takes nothing out: deposit what is neither food nor antipoison first (banking loses nothing).
    const short = RECOVERY_FOOD_COUNT + 1 - (INVENTORY_SLOTS - ctx.state().inventory.length);
    const spare = ctx.state().inventory.filter(i => !isFood(i) && !ANTIPOISON.test(i.name));
    const names = new Set<string>();
    for (const item of spare.slice(0, Math.max(0, short))) names.add(item.name);
    for (const name of names) {
        const item = ctx.state().inventory.find(i => i.name === name);
        if (!item) continue;
        const r = yield* deposit(ctx, item);
        if (r.ok) actions.push(`deposited ${name}`);
        else yield* log(`epilogue: ${r.message}`);
    }
    const antidote = held().find(i => ANTIPOISON.test(i.name));
    if (antidote) {
        const r = yield* withdraw(ctx, antidote, 1);
        if (r.ok) actions.push(`withdrew ${antidote.name}`);
        else yield* log(`epilogue: ${r.message}`);
    } else yield* log('epilogue: the bank holds no antipoison');
    if (!RECOVERY_FOODS.some(name => held().some(i => i.name === name)))
        return void (yield* log('epilogue: the bank holds no recovery food'));
    for (const name of RECOVERY_FOODS) {
        const item = held().find(i => i.name === name);
        if (!item) continue;
        const r = yield* withdraw(ctx, item, Math.min(RECOVERY_FOOD_COUNT, item.count));
        if (r.ok) return void actions.push(`withdrew ${name}`);
        yield* log(`epilogue: ${r.message}`);
    }
}
