// Magic 99 on a fresh Iron Man, one loop with Smithing (routes/skill-smithing.ts goes on from its end): coins at Ardougne,
// Magic 66 through the bars of Port Sarim jail, the Knight's Sword for its Smithing, more coins on the way back west, then
// iron superheated and forged between Port Khazard and Yanille on the Magic Guild's Nature runes.
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { onTutorialIsland } from '@conductor/lib/route-bank';
import { ADAMANT_COINS } from '@conductor/plans/adamant-pickaxe';
import { hasGoodPick } from '@conductor/plans/buy-pickaxe';
import { FIRST_STOP_COINS } from '@conductor/plans/fresh-knights';
import { owned } from '@conductor/plans/lib/ironman';
import { REDBERRY_PIE } from '@conductor/plans/lib/named';
import { begun } from '@conductor/plans/lib/view';
import { NATURE_COINS } from '@conductor/plans/market-coins';
import talk from '@conductor/tasks/talk';

// Each `until` also holds once a later leg has begun: a restart never goes back for coins that are spent.
const casting = (v: PlanView) => v.level('Magic') > 1;
const swordDone = (v: PlanView) => v.questDone('squire');
/** The Guild has been bought from: the staff comes with the first runes. */
const looping = (v: PlanView) => owned(v, 'Staff of fire') + v.worn('Staff of fire') > 0;

export default defineRoute({
    name: 'skill-magic',
    legs: [
        {
            name: 'skip-tutorial',
            task: talk,
            params: { npc: 'RuneScape Guide', choices: ['Yes'] },
            until: v => !onTutorialIsland(v.x, v.z),
            maxTicks: 200,
        },
        {
            name: 'first-coins',
            plan: 'fresh-knights',
            until: v => v.coins >= FIRST_STOP_COINS || casting(v),
            maxTicks: 9_000,
        },
        {
            name: 'magic-66',
            plan: 'jail-magic',
            until: v => v.level('Magic') >= 66,
            maxTicks: 4_000,
        },
        {
            name: 'sword-prep',
            plan: 'ks-prep-stall',
            until: v => begun(v, 'squire') || (v.inv(REDBERRY_PIE) > 0 && v.inv('Iron bar') >= 2),
            maxTicks: 5_000,
        },
        {
            name: 'knights-sword',
            plan: 'knights-sword-stall',
            until: swordDone,
            maxTicks: 4_500,
        },
        {
            name: 'pickaxe',
            plan: 'adamant-pickaxe',
            coins: v => (hasGoodPick(v) ? 0 : ADAMANT_COINS),
            until: hasGoodPick,
            maxTicks: 3_000,
        },
        {
            name: 'nature-coins',
            plan: 'market-coins',
            until: v => v.coins >= NATURE_COINS || looping(v),
            maxTicks: 9_000,
        },
        {
            name: 'magic-99',
            plan: 'khazard-fresh',
            until: v => v.level('Magic') >= 99,
            deadEnds: ['no-natures', 'no-staff'],
            maxTicks: 25_000,
        },
    ],
});
