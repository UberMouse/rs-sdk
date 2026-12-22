// Waterfall Quest from the gear waterfall-armour buys (a Mithril scimitar, Adamant full helm and Mithril platebody and
// platelegs, held or banked), with Fishing for food if the bank has none: worn for the dungeon fights after the tomb.
// The phases are plans/lib/waterfall.ts's (wiki/quests/waterfall-quest.md).
import { waterfallPlan } from '@conductor/plans/lib/waterfall';

const GEAR = ['Mithril scimitar', 'Adamant full helm', 'Mithril platebody', 'Mithril platelegs'];

export default waterfallPlan({
    name: 'waterfall-quest',
    gear: GEAR,
    // The Waterfall gear the bank-gear phase withdraws: no default shop sells it (waterfall-armour buys the set).
    bankNeeds: GEAR.map(item => ({ item })),
    // For Arhein's rope and Betty's runes (95 gp) when the bank has none.
    kit: [{ item: 'Coins', count: 95, optional: true }],
});
