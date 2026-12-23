import type { BotWorldState, InventoryItem } from '../../sdk/types';
import { configName } from './packs';

const exact = new Map<string, RegExp>();

/** A pattern for exactly this item name (case-insensitive), for names that come in as task params. */
export function exactName(name: string): RegExp {
    let re = exact.get(name);
    if (!re) exact.set(name, (re = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')));
    return re;
}

/** How many items matching `pattern` the inventory holds, counting a stack as its size. By name alone, so an unstrung bow counts under the strung one's name. */
export function countItems(state: Pick<BotWorldState, 'inventory'>, pattern: RegExp): number {
    return state.inventory.filter(i => pattern.test(i.name)).reduce((n, i) => n + i.count, 0);
}

/** How many of item `id` the inventory holds, counting a stack as its size. */
export function countItemId(state: BotWorldState, id: number): number {
    return state.inventory.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
}

/** How many worn items match `re`, counting a stack (ammunition) as its size. */
export const wornCount = (s: BotWorldState, re: RegExp) =>
    s.equipment.filter(i => re.test(i.name)).reduce((a, i) => a + i.count, 0);
/**
 * How many items matching `re` the inventory and the worn gear hold together, as gear: an unstrung bow is not the bow
 * its name says, so it is not counted (`countItems` or `countItemId` counts it).
 */
export const heldCount = (s: BotWorldState, re: RegExp) =>
    countItems({ ...s, inventory: s.inventory.filter(i => !isUnwearableTwin(i)) }, re) + wornCount(s, re);

/** Something worn is named exactly `name` (case-insensitive). */
export const worn = (s: BotWorldState, name: string) => s.equipment.some(i => exactName(name).test(i.name));
/** The inventory holds an item named exactly `name` (case-insensitive); an unstrung bow is not one, as in `heldCount`. */
export const carried = (s: BotWorldState, name: string) =>
    s.inventory.some(i => exactName(name).test(i.name) && !isUnwearableTwin(i));
/** The item named `name` is worn or in the inventory. */
export const held = (s: BotWorldState, name: string) => worn(s, name) || carried(s, name);

/** The option that puts an item on (Wield, Wear, Equip). */
export const EQUIP_OPTION = /wield|wear|equip/i;
/** The inventory item has an option that puts it on: an unstrung bow, which shares its name with the strung one, has none. */
export const canEquip = (i: InventoryItem): boolean => i.optionsWithIndex.some(o => EQUIP_OPTION.test(o.text));
/** An item sharing its name with a wearable one but with no equip option: an unstrung bow. The only known name collision; add new ones here. */
export const isUnwearableTwin = (i: InventoryItem): boolean => /bow$/i.test(i.name) && !canEquip(i);
/** The same by obj id, for what the bank lists: it shows no options. */
export const isUnstrung = (id: number): boolean => /^unstrung_.*bow$/.test(configName('obj', id) ?? '');
/** The name a bank is counted by: an unstrung bow is not counted as the bow. */
export const bankName = (i: { id: number; name: string }): string =>
    isUnstrung(i.id) ? `${i.name} (unstrung)` : i.name;
/** The item to use of several candidates (same name): one that can be worn, else the first (so the equip op names why it cannot). */
export const preferEquippable = (items: InventoryItem[]): InventoryItem | undefined => items.find(canEquip) ?? items[0];
/** The first inventory item named exactly `name` that can be put on, else the first of that name. */
export const findEquippable = (s: BotWorldState, name: string): InventoryItem | undefined =>
    preferEquippable(s.inventory.filter(i => exactName(name).test(i.name)));
