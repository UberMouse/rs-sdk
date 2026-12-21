import type { BotWorldState } from '../../sdk/types';

/** A pattern for exactly this item name (case-insensitive), for names that come in as task params. */
export function exactName(name: string): RegExp {
    return new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
}

/** How many items matching `pattern` the inventory holds, counting a stack as its size. */
export function countItems(state: BotWorldState, pattern: RegExp): number {
    return state.inventory.filter(i => pattern.test(i.name)).reduce((n, i) => n + i.count, 0);
}

/** How many of item `id` the inventory holds, counting a stack as its size. */
export function countItemId(state: BotWorldState, id: number): number {
    return state.inventory.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
}

/** How many worn items match `re`, counting a stack (ammunition) as its size. */
export const wornCount = (s: BotWorldState, re: RegExp) =>
    s.equipment.filter(i => re.test(i.name)).reduce((a, i) => a + i.count, 0);
/** How many items matching `re` the inventory and the worn gear hold together. */
export const heldCount = (s: BotWorldState, re: RegExp) => countItems(s, re) + wornCount(s, re);

/** Something worn is named exactly `name` (case-insensitive). */
export const worn = (s: BotWorldState, name: string) => s.equipment.some(i => exactName(name).test(i.name));
/** The inventory holds an item named exactly `name` (case-insensitive). */
export const carried = (s: BotWorldState, name: string) => s.inventory.some(i => exactName(name).test(i.name));
/** The item named `name` is worn or in the inventory. */
export const held = (s: BotWorldState, name: string) => worn(s, name) || carried(s, name);
