// The one other account an Iron Man may hand something to, and the things he may hand over: Shield of Arrav and Heroes'
// Quest cannot be finished alone, so the server lets seven items change hands (IRONMAN_PARTNER_QUEST_ITEMS,
// server/engine/src/engine/entity/Ironman.ts). One other item in the trade ends the status of both accounts for good,
// so only the hand-over op (actions/hand-over.ts) opens a trade.
import type { BotWorldState } from '../../sdk/types';
import { configId } from './packs';
import { type QuestProgress, questProgress } from './quests';

/** Those items by obj config name, with the quest each belongs to. */
export const PARTNER_ITEMS = {
    phoenixkey2: 'blackarmgang',
    arravshield1: 'blackarmgang',
    arravshield2: 'blackarmgang',
    arravcertificate: 'blackarmgang',
    misc_key: 'hero',
    grip_keys: 'hero',
    petecandlestick: 'hero',
} as const;
export type PartnerItem = keyof typeof PARTNER_ITEMS;

/** The ones that go through the trade screen: the game does not let Grip's keyring be traded, he drops it for everyone. */
export const HANDED_OVER = [
    'phoenixkey2',
    'arravshield1',
    'arravshield2',
    'arravcertificate',
    'misc_key',
    'petecandlestick',
] as const satisfies readonly PartnerItem[];
export type HandedOver = (typeof HANDED_OVER)[number];

/** Whether anyone's `config` may be taken without cost to the Iron Man status. */
export const isPartnerItem = (config: string | undefined): boolean => !!config && Object.hasOwn(PARTNER_ITEMS, config);

/** The obj id: by name two of them are both a "Broken shield", and two a "Key" like any other. */
export function partnerItemId(item: PartnerItem): number {
    const id = configId('obj', item);
    if (id === undefined) throw new Error(`the obj pack has no ${item}`);
    return id;
}

/** How many of it are in the pack. */
export const heldOf = (s: BotWorldState, item: PartnerItem): number => {
    const id = partnerItemId(item);
    return s.inventory.reduce((n, i) => n + (i.id === id ? i.count : 0), 0);
};

export const questOfItem = (s: BotWorldState, item: PartnerItem): QuestProgress | null =>
    questProgress(s, PARTNER_ITEMS[item]);

/** A wait that can be in vain, for what the other account may have had already: after it the plan goes on without. */
export const VAIN_TICKS = 15_000;
/**
 * How long either account waits for the other at a meeting place, in one run of its plan. One number for both sides: were one
 * shorter, it would end while the other still comes. The other may have waited in vain first, in this quest or the one
 * before, and then has the way still to go, with a death on it that takes it to Lumbridge and past a bank.
 */
export const PARTNER_TICKS = VAIN_TICKS + 9000;
/** The waits of `ticks` that make it up. */
export const patience = (ticks: number) => PARTNER_TICKS / ticks;
/** `PlanDef.noGain` of a plan that waits so. */
export const PARTNER_NO_GAIN = {
    ticks: PARTNER_TICKS + 3000,
    why: `it waits ${PARTNER_TICKS} ticks for the other account, with nothing to gain`,
};

/** Names as the game compares them: it shows `gang_main` as "Gang Main". */
export const sameAccount = (a: string, b: string): boolean => plain(a) === plain(b);
const plain = (name: string) => name.trim().toLowerCase().replaceAll('_', ' ');
