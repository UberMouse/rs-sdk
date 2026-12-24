// Fresh Iron Man, part 1: off Tutorial Island, the fast opening (ironman-opening.ts: Attack 92, Thieving 99 and about
// 22,000 coins, with Defence 1), then fly fishing at Lumbridge to 85 for the harpoon legs of part 2, and the weapon the
// quests of parts 3 and 4 fight with.
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { onTutorialIsland } from '@conductor/lib/route-bank';
import { owned } from '@conductor/plans/lib/ironman';
import { feathered } from '@conductor/plans/fly-85';
import opening from '@conductor/routes/ironman-opening';
import talk from '@conductor/tasks/talk';
import { EXCALIBUR, FLY_FISH, EARLY_SCIMITARS } from '@conductor/plans/lib/named';

const banked = (v: PlanView, item: string) => v.bank(item) ?? 0;

/** East of this White Wolf Mountain is behind a walk from Ardougne. */
const MOUNTAIN_EAST = 2900;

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
        ...opening.legs,
        {
            name: 'fly-85',
            plan: 'fly-85',
            // the rod, the net, a Harpoon and 500 feathers at an emptied shelf
            coins: v => (v.level('Fishing') >= 85 || (v.held('Fly fishing rod') > 0 && feathered(v)) ? 0 : 6_150),
            // Later legs eat the fish and burn the logs up: the next leg's scimitar, the Harpoon this one buys carried over
            // the mountain, or Fishing 99 stands for both.
            until: v =>
                v.level('Fishing') >= 85 &&
                v.level('Cooking') >= 60 &&
                ((banked(v, FLY_FISH[0]) + banked(v, FLY_FISH[1]) >= 100 && banked(v, 'Logs') >= 10) ||
                    EARLY_SCIMITARS.some(s => v.held(s) + banked(v, s) > 0) ||
                    (owned(v, 'Harpoon') > 0 && v.x < MOUNTAIN_EAST) ||
                    v.level('Fishing') >= 99),
            // Gerrant, the only one to sell the rod, has none: the net has gone on to where the harpoon can begin.
            deadEnds: ['no-rod'],
            standIn: 'harpoon-99',
            maxTicks: 14_000,
        },
        // Beside the bank fly-85 ends at. A banked one was put there by a later leg; Excalibur takes its place.
        {
            name: 'mithril-scimitar',
            plan: 'mithril-scimitar',
            coins: v => (EARLY_SCIMITARS.some(s => v.held(s) > 0) ? 0 : 1_100),
            until: v =>
                EARLY_SCIMITARS.some(s => v.worn(s) + (v.bank(s) ?? 0) > 0) ||
                v.questDone('arthur') ||
                v.held(EXCALIBUR) > 0,
            maxTicks: 1_500,
        },
    ],
});
