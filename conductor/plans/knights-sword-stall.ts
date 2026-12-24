// knights-sword on the Ardougne stall's cakes: its kit asks for fish, which routes/skill-smithing.ts never holds. Six of six
// dives came out at 43 Hitpoints, Defence 1 and no armour, never under 24.
import { PICKAXE } from '@conductor/lib/intents';
import { definePlan } from '@conductor/lib/plan';
import knightsSword from '@conductor/plans/knights-sword';
import { STALL_FOOD } from '@conductor/plans/lib/named';

export default definePlan({
    ...knightsSword,
    name: 'knights-sword-stall',
    description: "The Knight's Sword on stolen cakes, from 40 Hitpoints",
    kit: [{ item: PICKAXE }, { item: new RegExp(`^(${STALL_FOOD.join('|')})$`, 'i'), count: 4, label: 'stall food' }],
});
