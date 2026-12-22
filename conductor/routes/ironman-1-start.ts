// Fresh Iron Man, part 1: off Tutorial Island, the fast opening (ironman-opening.ts: Attack 92, Thieving 99 and about
// 22,000 coins, with Defence 1), then fly fishing at Lumbridge to 85 for the harpoon legs of part 2, and the weapon the
// quests of parts 3 and 4 fight with.
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { onTutorialIsland } from '@conductor/lib/route-bank';
import { owned } from '@conductor/plans/lib/ironman';
import opening from '@conductor/routes/ironman-opening';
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
        ...opening.legs,
        {
            name: 'fly-85',
            plan: 'fly-85',
            // Later legs eat the fish and burn the logs up, so the Harpoon only they buy, or Fishing 99, stands for both.
            until: v =>
                v.level('Fishing') >= 85 &&
                v.level('Cooking') >= 60 &&
                ((banked(v, 'Trout') + banked(v, 'Salmon') >= 100 && banked(v, 'Logs') >= 10) ||
                    owned(v, 'Harpoon') > 0 ||
                    v.level('Fishing') >= 99),
            maxTicks: 14_000,
        },
        // Beside the bank fly-85 ends at. A banked one was put there by a later leg; Excalibur takes its place.
        {
            name: 'mithril-scimitar',
            plan: 'mithril-scimitar',
            until: v =>
                v.worn('Mithril scimitar') + (v.bank('Mithril scimitar') ?? 0) > 0 ||
                v.questDone('arthur') ||
                v.held('Excalibur') > 0,
            maxTicks: 1_500,
        },
    ],
});
