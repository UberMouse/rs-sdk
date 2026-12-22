// Fresh Iron Man, part 6 (conductor5's magic-smithing route, Magic 66 already trained in part 4): the coins the later
// parts spend, a rune pickaxe, the first Magic Guild visit, iron ore at Port Khazard, superheating to Magic and Smithing
// 99, and the platebodies it forges alched. Measured at 100 ms ticks on conductor5 (journal c5:c5-magic-smithing).
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { magicSmithingDone as done, naturesWanted, oreNeed, owned } from '@conductor/plans/lib/ironman';
import { runesCost, runesMet } from '@conductor/plans/lib/guild-runes';
import { FIRST_VISIT } from '@conductor/plans/guild-runes-ironman';
import { MAX_COINS } from '@conductor/plans/knight-coins-max';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const PICK = 'Rune pickaxe';
const PICK_PRICE = 32_000;
const hasPick = (v: PlanView) => owned(v, PICK) + v.worn(PICK) > 0;
const runesLeft = (v: PlanView) => Math.min(MAX_COINS - PICK_PRICE, runesCost(v, FIRST_VISIT));
const naturesMet = (v: PlanView) => done(v) || owned(v, 'Nature rune') >= naturesWanted(v);

export default defineRoute({
    name: 'ironman-6-magic-smithing',
    legs: [
        {
            name: 'coins',
            plan: 'knight-coins-max',
            prep: [
                {
                    name: 'to-ardougne',
                    task: travel,
                    params: { to: { x: 2657, z: 3285, level: 0 }, tolerance: 4, flee: true },
                    until: v => naturesMet(v) || (v.x < 2720 && v.z < 6400),
                    maxTicks: 2_000,
                },
            ],
            // the pickaxe's price counts once it is bought; the natures show the coins went where they were for, and with
            // the pickaxe bought the coins need only cover the runes not bought yet (a restart in the Guild's store)
            until: v => naturesMet(v) || owned(v, 'Coins') >= (hasPick(v) ? runesLeft(v) : MAX_COINS),
            maxTicks: 40_000, // about 11 coins a tick measured
        },
        {
            name: 'buy-pickaxe',
            task: shop,
            params: {
                npc: 'Nurmof',
                at: { x: 2998, z: 9844 },
                buy: [{ item: PICK, count: 1, maxUnitPrice: PICK_PRICE }],
            },
            prep: [
                {
                    name: 'pickaxe-coins',
                    task: bank,
                    params: { depositAllExcept: ['Coins'], withdraw: [{ item: 'Coins', count: 40_000, upTo: true }] },
                    until: v => v.coins >= PICK_PRICE || v.held(PICK) > 0,
                    maxTicks: 1_500,
                },
            ],
            until: v => done(v) || hasPick(v),
            maxTicks: 2_000,
        },
        {
            name: 'guild-runes',
            plan: 'guild-runes-ironman',
            until: v => done(v) || runesMet(v, FIRST_VISIT),
            maxTicks: 2_000,
        },
        {
            name: 'iron-ore-khazard',
            plan: 'iron-ore-ironman',
            until: v => done(v) || owned(v, 'Iron ore') >= oreNeed(v),
            maxTicks: 30_000, // measured 8,600 for 811 ore
        },
        {
            name: 'superheat-magic-smithing-99',
            plan: 'superheat-banked-west',
            until: done,
            maxTicks: 10_000, // measured 3,600
        },
        {
            name: 'alch-platebodies',
            plan: 'alch-platebodies',
            until: v => owned(v, 'Iron platebody') === 0 || owned(v, 'Nature rune') === 0,
            maxTicks: 3_000, // measured 651 for 120
        },
    ],
});
