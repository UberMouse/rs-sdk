// Waterfall Quest from a Kandarin account with Fishing 68+/Cooking (harpoon, coins) and an Adamant longsword and
// Mithril platebody and platelegs in the bank, worn for the dungeon fights after the tomb. The phases are
// plans/lib/waterfall.ts's (wiki/quests/waterfall-quest.md).
import { waterfallPlan, inDungeon } from '@conductor/plans/lib/waterfall';

const GEAR = ['Adamant longsword', 'Mithril platebody', 'Mithril platelegs'];

export default waterfallPlan({
    name: 'waterfall-quest',
    gear: GEAR,
    // The Waterfall gear the bank-gear phase withdraws: no default shop sells it (waterfall-armour buys a Mithril set).
    bankNeeds: GEAR.map(item => ({ item })),
    makeRoomWhen: v => inDungeon(v) && v.free < 2 && v.inv('Swordfish') > 8,
});
