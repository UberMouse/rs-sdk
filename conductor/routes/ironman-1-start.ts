// Fresh Iron Man, part 1 (conductor/docs/speedrun-route.md legs 1-5): melee to 40, Thieving 99, the coins and the first
// banked food. Starts in Lumbridge with a fresh account's kit. maxTicks about twice the measured leg.
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { COINS_AFTER, fed } from '@conductor/plans/thieving-40';
import { onTutorialIsland } from '@conductor/lib/route-bank';
import talk from '@conductor/tasks/talk';

const banked = (v: PlanView, item: string) => v.bank(item) ?? 0;

export default defineRoute({
    name: 'ironman-1-start',
    legs: [
        // The RuneScape Guide's skip (to Lumbridge, with the starting kit). Met, so skipped, anywhere off the island.
        {
            name: 'skip-tutorial',
            task: talk,
            params: { npc: 'RuneScape Guide', choices: ['Yes'] },
            until: v => !onTutorialIsland(v.x, v.z),
            maxTicks: 200,
        },
        {
            name: 'melee-chickens',
            plan: 'melee-chickens',
            until: v => v.level('Attack') >= 20 && v.level('Strength') >= 20 && v.level('Defence') >= 20,
            maxTicks: 2_500, // measured 1,013
        },
        {
            name: 'thieving-40',
            plan: 'thieving-40',
            // the coins are spent by melee40's scimitar and tools-food's axe, so the scimitar or Attack 40 stands for them
            until: v =>
                v.level('Thieving') >= 40 &&
                fed(v) &&
                (v.inv('Coins') >= COINS_AFTER || v.held('Steel scimitar') > 0 || v.level('Attack') >= 40),
            maxTicks: 3_500, // measured 1,090 + ~400 for the coins
        },
        {
            name: 'melee40',
            plan: 'melee40',
            until: v => v.level('Attack') >= 40 && v.level('Defence') >= 40,
            maxTicks: 3_000, // measured 1,187
        },
        {
            name: 'tools-food',
            plan: 'tools-food',
            // thieving99 eats the fish: Thieving 50, which only it reaches (thieving-40 ends by 48), stands for them
            until: v =>
                v.level('Fishing') >= 60 &&
                v.level('Cooking') >= 55 &&
                (banked(v, 'Trout') + banked(v, 'Salmon') >= 50 || v.level('Thieving') >= 50),
            maxTicks: 6_000, // measured 2,558-3,583
        },
        {
            name: 'thieving99',
            plan: 'thieving99',
            // The coins are spent later, after Agility 99 (part 3's first leg), or at the waterfall where --go-on got there
            // without it. Part 2 carries 2,000 of them for a Harpoon and the Buckets: a restart there must not walk back to
            // the knights, so the pack's count too, and the few spent.
            until: v =>
                v.level('Thieving') >= 99 &&
                ((banked(v, 'Coins') >= 55_000 && banked(v, 'Coins') + v.inv('Coins') >= 59_000) ||
                    v.level('Agility') >= 99 ||
                    v.quest('waterfall') !== 'none' ||
                    v.held('Mithril scimitar') > 0),
            maxTicks: 14_000, // measured 7,215
        },
    ],
});
