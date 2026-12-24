// Buys the gear Waterfall Quest needs (a Mithril scimitar, Adamant full helm and Mithril platebody and platelegs, worn
// for the dungeon fights after the tomb; 12,360 gp) and ends once all four are held; waterfall-quest does the quest
// from them. The phases are plans/lib/waterfall.ts's (wiki/quests/waterfall-quest.md).
import { all, any, bank, begun, buy, held, not, ran, upTo, worn } from '@conductor/plans/lib/quest-steps';
import { Q, waterfallPlan } from '@conductor/plans/lib/waterfall';

const GEAR = ['Mithril scimitar', 'Adamant full helm', 'Mithril platebody', 'Mithril platelegs'];
const fresh = not(begun(Q));
const shopping = all(fresh, ran('bank-start').none, ran('prep-bank').some);
const scimitarHeld = any('Mithril scimitar', worn(/^mithril scimitar$/i));
const bought = all(scimitarHeld, ...GEAR.slice(1));
/** The `item` at `npc`'s shop, once. */
const piece = (name: string, npc: string, x: number, z: number, item: string, maxUnitPrice?: number) =>
    buy(
        name,
        npc,
        { x, z },
        [{ item, count: 1, ...(maxUnitPrice && { maxUnitPrice }) }],
        [shopping, not(item === GEAR[0] ? scimitarHeld : held(item))],
        { obtains: [item] },
    );

export default waterfallPlan({
    name: 'waterfall-armour',
    gear: GEAR,
    // The shopping bill is 12,455 gp (helm 3520, body 5200, legs 2600, scimitar 1040, runes 72, rope 23). Once the gear is
    // bought, or the quest is under way, the gp is spent: no check.
    bankNeeds: [{ item: 'Coins', count: 12455 }],
    needsUnless: any(bought, begun(Q)),
    gearBought: bought,
    until: bought,
    itemFlags: true,
    prep: [
        // the nearest bank: the route reaches here from Ardougne (Thieving 99), where the Falador bank is 360 ticks away
        bank(
            'prep-bank',
            undefined,
            { keep: ['Coins', 'Swordfish', 'Tuna', 'Lobster', 'Salmon', 'Trout'], take: [upTo('Coins', 13000)] },
            [fresh, ran('prep-bank').none],
            { bare: true },
        ),
        piece('buy-helm', 'Peksa', 3076, 3429, 'Adamant full helm'),
        piece('buy-body', 'Horvik', 3229, 3438, 'Mithril platebody'),
        piece('buy-legs', 'Louie Legs', 3316, 3175, 'Mithril platelegs'),
        piece('buy-scimitar', 'Zeke', 3288, 3190, 'Mithril scimitar', 1100),
    ],
    unequipExtra: any(not(shopping), bought),
});
