// Waterfall Quest from a Kandarin account with Fishing 68+/Cooking (harpoon, coins) and 12,400 gp: first buys a
// Mithril scimitar, Adamant full helm and Mithril platebody and platelegs, worn for the dungeon fights after the
// tomb. The quest phases are plans/lib/waterfall.ts's (wiki/quests/waterfall-quest.md).
import type { PlanView } from '@conductor/lib/plan';
import { bankAt, buy, one, upTo } from '@conductor/plans/lib/phases';
import { has, px } from '@conductor/plans/lib/view';
import { AMULET, inDungeon, Q, URN, waterfallPlan } from '@conductor/plans/lib/waterfall';

const prepOn = (v: PlanView) => v.quest(Q) === 'none' && v.runs('bank-start') === 0 && v.runs('prep-bank') > 0;
const scimitarHeld = (v: PlanView) =>
    has(v, 'Mithril scimitar') || v.state.equipment.some(i => /^mithril scimitar$/i.test(i.name));
const bought = (v: PlanView) =>
    scimitarHeld(v) && has(v, 'Adamant full helm') && has(v, 'Mithril platebody') && has(v, 'Mithril platelegs');

export default waterfallPlan({
    name: 'waterfall-armour',
    gear: ['Mithril scimitar', 'Adamant full helm', 'Mithril platebody', 'Mithril platelegs'],
    // The shopping bill is 12,455 gp (helm 3520, body 5200, legs 2600, scimitar 1040, runes 72, rope 23), so the bank must
    // hold 12,455 gp between pack and bank. Once the gear is bought, or the quest is under way, the gp is spent: no check.
    bankNeeds: [{ item: 'Coins', count: 12455 }],
    needsUnless: v => bought(v) || v.quest(Q) !== 'none',
    gearBought: bought,
    itemTags: true,
    makeRoomWhen: v => inDungeon(v) && has(v, URN) && !has(v, AMULET) && px(v) >= 2596 && v.free < 5,
    prep: [
        bankAt(
            'prep-bank',
            { x: 2947, z: 3368, radius: 5 },
            { keep: ['Coins', 'Swordfish', 'Tuna'], take: [upTo('Coins', 13000)] },
            v => v.quest(Q) === 'none' && v.runs('prep-bank') === 0,
        ),
        buy(
            'buy-helm',
            'Peksa',
            { x: 3076, z: 3429 },
            one('Adamant full helm'),
            v => prepOn(v) && !has(v, 'Adamant full helm'),
            { obtains: ['Adamant full helm'], maxFails: 3 },
        ),
        buy(
            'buy-body',
            'Horvik',
            { x: 3229, z: 3438 },
            one('Mithril platebody'),
            v => prepOn(v) && !has(v, 'Mithril platebody'),
            { obtains: ['Mithril platebody'], maxFails: 3 },
        ),
        buy(
            'buy-legs',
            'Louie Legs',
            { x: 3316, z: 3175 },
            one('Mithril platelegs'),
            v => prepOn(v) && !has(v, 'Mithril platelegs'),
            { obtains: ['Mithril platelegs'], maxFails: 3 },
        ),
        buy(
            'buy-scimitar',
            'Zeke',
            { x: 3288, z: 3190 },
            [{ item: 'Mithril scimitar', count: 1, maxUnitPrice: 1100 }],
            v => prepOn(v) && !scimitarHeld(v),
            { obtains: ['Mithril scimitar'], maxFails: 3 },
        ),
    ],
    unequipExtra: v => !prepOn(v) || bought(v),
});
