// Knights of Ardougne from Thieving 55 to 99 for an account with no food (conductor/docs/route-342k.md, Part I): it eats what
// it steals from the baker's stall beside them, so it walks to no bank after the first.
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { coinsMissing } from '@conductor/lib/purse';
import { place } from '@conductor/lib/places';
import { bankAt } from '@conductor/plans/lib/phases';
import { STALL_FOOD } from '@conductor/plans/lib/named';
import { knightsOnStallFood, starving } from '@conductor/plans/lib/stall-food';

/** Thieving 99, and the coins the legs up to part 4's own earning need (`PlanView.purse`), as nobody pays them quicker. */
const done = (v: PlanView) => v.level('Thieving') >= 99 && coinsMissing(v) === 0;

export default definePlan({
    name: 'knights-99',
    healAtBank: true,
    description: "Knights of Ardougne from Thieving 55 to 99 on food stolen from the baker's stall, from nothing.",
    until: done,
    requires: { 'Thieving 55+': v => v.level('Thieving') >= 55 },
    phases: [
        // The quests' leftovers: food needs the room.
        bankAt(
            'stash',
            place('bank:ardougne-south-bank').area(4),
            { keep: ['Coins', ...STALL_FOOD] },
            v => v.runs('stash') === 0 && !starving(v),
        ),
        ...knightsOnStallFood(done),
    ],
});
