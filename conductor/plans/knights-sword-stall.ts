// knights-sword on the Ardougne stall's cakes: its kit asks for fish, which routes/skill-smithing.ts never holds. Six of six
// dives came out at 43 Hitpoints, Defence 1 and no armour, never under 24.
import { PICKAXE } from '@conductor/lib/intents';
import { definePlan } from '@conductor/lib/plan';
import knightsSword from '@conductor/plans/knights-sword';
import { STALL_FOOD } from '@conductor/plans/lib/named';
import { eat } from '@conductor/plans/lib/phases';

const FOOD = `^(${STALL_FOOD.join('|')})$`;
const isFood = new RegExp(FOOD, 'i');
const descends = knightsSword.phases.find(p => p.name === 'enter-dungeon')!;

export default definePlan({
    ...knightsSword,
    phases: knightsSword.phases.map(p =>
        p.name === 'eat-before-descent'
            ? eat(p.name, FOOD, v => descends.when!(v) && v.hp.current < v.hp.max - 12 && v.inv(isFood) > 0, {
                  onFail: 'continue',
              })
            : p,
    ),
    name: 'knights-sword-stall',
    description: "The Knight's Sword on stolen cakes, from 40 Hitpoints",
    kit: [{ item: PICKAXE }, { item: isFood, count: 4, label: 'stall food' }],
});
