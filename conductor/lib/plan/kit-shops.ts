// Where a kit item neither held nor banked is bought: the cheap tools an account owns one of, which a death takes for
// good (death.rs2 keeps the three dearest items) while the quest that needs them goes on. Shops that always sell them,
// near Lumbridge, where a death leaves the bot. Not the dearer things: those are kept, or are a leg's own errand. A staff
// for the runes is neither once three dearer things are carried.
export interface KitShop {
    item: string;
    npc: string;
    at: { x: number; z: number };
    /** The most paid for one: the price on a full shelf, and what a sold-down one adds. */
    price: number;
    /** What the way there and back costs. */
    toll?: number;
}

const BOB = { npc: 'Bob', at: { x: 3231, z: 3203 } };
const GENERAL_STORE = { npc: 'Shop keeper', at: { x: 3212, z: 3246 } };
const ZAFF = { npc: 'Zaff', at: { x: 3203, z: 3433 } };
/** Best first, where a kit entry's pattern takes more than one of them. */
export const KIT_SHOPS: readonly KitShop[] = [
    { item: 'Bronze pickaxe', ...BOB, price: 5 },
    { item: 'Bronze axe', ...BOB, price: 30 },
    // for the yews, which want no worse; the last of his shelf
    { item: 'Steel axe', ...BOB, price: 212 },
    { item: 'Knife', npc: 'Shantay', at: { x: 3304, z: 3123 }, price: 10, toll: 20 },
    { item: 'Hammer', ...GENERAL_STORE, price: 5 },
    { item: 'Tinderbox', ...GENERAL_STORE, price: 5 },
    { item: 'Staff of air', ...ZAFF, price: 1_600 },
    { item: 'Staff of fire', ...ZAFF, price: 1_600 },
    { item: 'Pestle and mortar', npc: 'Jatix', at: { x: 2899, z: 3427 }, price: 10 },
];
