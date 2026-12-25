// What the Slayer block's stock plans buy (plans/slayer-supplies.ts, slayer-kit.ts, slayer-passes.ts): a Rope and a Shantay
// pass are used up on every trip into the Kalphite Lair, and the block's teleports cast runes.
import type { PlanView } from '@conductor/lib/plan';
import { GUILD_STORE, ROPES } from '@conductor/plans/lib/ironman';
import { AEMAD } from '@conductor/plans/lib/shelves';

export const ROPE = {
    item: 'Rope',
    count: () => ROPES,
    npc: AEMAD.npc,
    at: AEMAD.at,
    stock: ROPES,
    price: 40,
};
export const SHANTAY_PASS = {
    item: 'Shantay pass',
    count: () => ROPES,
    npc: 'Shantay',
    at: { x: 3304, z: 3123 },
    stock: ROPES,
    price: 10,
};

/** Coins a rune of the block is budgeted at. */
export const runeBudget = (rune: string) => (rune === 'Law rune' ? 400 : 30);

/** A rune from the Magic Guild's store: `stock` is the most a visit asks for. */
export const guildRune = (item: string, stock: number, count: (v: PlanView) => number) => ({
    item,
    count,
    npc: 'Magic Store owner',
    at: GUILD_STORE,
    stock,
    price: runeBudget(item),
    stackable: true,
    // Yanille bank: from East Ardougne the walk to the Guild's upper floor finds no way by itself
    via: { x: 2612, z: 3093 },
    asCoinsReach: true as const,
});
