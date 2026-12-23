// Fresh Iron Man, the fast opening (conductor/docs/route-342k.md, Part I): Attack and Strength 83 by the Waterfall Quest,
// Thieving 57 by the Fight Arena, then knights to 99, with no combat training, no gear and no banked food. The Restless
// Ghost comes first: its Prayer XP is level 47, so Protect from Melee carries 10 Hitpoints through both quests.
// Starts in Lumbridge with a fresh account's kit and its 25 banked coins. maxTicks about twice the measured leg.
import { stranded } from '@conductor/plans/lib/way-out';
import { defineRoute } from '@conductor/lib/route';
import { enough } from '@conductor/plans/first-coins';

export default defineRoute({
    name: 'ironman-opening',
    legs: [
        {
            name: 'first-coins',
            plan: 'first-coins',
            // spent in the Waterfall leg, which the Ghost's Prayer level stands before
            until: v => enough(v) || v.level('Prayer') >= 43,
            maxTicks: 400, // 51 to 136: it hangs on the luck of the pickpocketing
        },
        {
            name: 'restless-ghost',
            plan: 'restless-ghost',
            trains: ['Prayer'],
            until: v => v.level('Prayer') >= 43,
            maxTicks: 1_300,
        }, // 625
        {
            name: 'waterfall-rush',
            plan: 'waterfall-rush',
            spends: 210,
            trains: ['Attack', 'Strength'],
            // the reward comes at the chalice, with the walk out still to make: not met underground, unless a later
            // leg's XP shows the bot got out
            until: v => v.level('Attack') >= 83 && (v.state.player!.worldZ < 6400 || v.level('Thieving') >= 57),
            maxTicks: 3_600, // 1,800
        },
        {
            name: 'fight-arena',
            plan: 'fight-arena',
            trains: ['Thieving'],
            // for the brew: paid before the bot is let in
            coins: v => (stranded(v)?.startsWith('arena') ? 0 : 5),
            until: v => v.level('Thieving') >= 57,
            maxTicks: 2_200,
        }, // 1,021
        {
            name: 'knights-99',
            plan: 'knights-99',
            // past 99 it earns what the legs up to opening-coins state
            refills: true,
            until: v => v.level('Thieving') >= 99,
            maxTicks: 9_500, // 2,597 to 99, about 2,000 for the coins
        },
    ],
});
