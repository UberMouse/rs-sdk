// Fresh Iron Man, part 6 (conductor5's magic-smithing route, Magic 66 already trained in part 4): a rune pickaxe (on
// the coins part 4's yews made), the first Magic Guild visit, iron ore at Port Khazard, superheating to Magic and Smithing
// 99, and the platebodies it forges alched. Measured at 100 ms ticks on conductor5 (journal c5:c5-magic-smithing).
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { GUILD_LAWS, magicSmithingDone as done, oreNeed, owned } from '@conductor/plans/lib/ironman';
import { runesMet } from '@conductor/plans/lib/guild-runes';
import { FIRST_VISIT } from '@conductor/plans/guild-runes-ironman';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const PICK = 'Rune pickaxe';
const PICK_PRICE = 32_000;
/** From Draynor to Falador: no way from there to the mine crosses the Wilderness. */
const southOfFalador = (v: PlanView) => v.x >= 2930 && v.x < 3110 && v.z >= 3190 && v.z < 3400;
const hasPick = (v: PlanView) => owned(v, PICK) + v.worn(PICK) > 0;

export default defineRoute({
    name: 'ironman-6-magic-smithing',
    legs: [
        {
            name: 'buy-pickaxe',
            task: shop,
            params: {
                npc: 'Nurmof',
                at: { x: 2998, z: 9844 },
                buy: [{ item: PICK, count: 1, maxUnitPrice: PICK_PRICE }],
            },
            requires: {
                [`${PICK_PRICE} coins for the Rune pickaxe`]: v =>
                    done(v) || owned(v, PICK) + v.worn(PICK) > 0 || owned(v, 'Coins') >= PICK_PRICE,
            },
            prep: [
                {
                    // a run that ends underground (prayer's dungeon) is left fighting nothing on the way up
                    name: 'leave-danger',
                    task: travel,
                    params: { to: { x: 2946, z: 3368, level: 0 }, tolerance: 4, flee: true },
                    until: v => done(v) || v.z < 6400 || owned(v, PICK) + v.worn(PICK) > 0,
                    maxTicks: 2_000,
                },
                {
                    // out of Morytania, when no glass took it to Port Sarim: the nearest bank there, Canifis, is the wrong way
                    name: 'to-varrock',
                    task: travel,
                    params: { to: { x: 3253, z: 3420, level: 0 }, tolerance: 4, flee: true },
                    until: v => done(v) || v.coins >= PICK_PRICE || v.held(PICK) > 0 || v.x < 3300,
                    maxTicks: 1_500,
                },
                {
                    name: 'pickaxe-coins',
                    task: bank,
                    params: {
                        depositAllExcept: ['Coins'],
                        withdraw: [{ item: 'Coins', count: 40_000, upTo: true }],
                    },
                    until: v => v.coins >= PICK_PRICE || v.held(PICK) > 0,
                    maxTicks: 1_500,
                },
                // From the Edgeville bank the walk to the mine's trapdoor is refused (its route crosses the
                // Wilderness): from Barbarian Village it is not.
                {
                    name: 'round-wilderness',
                    task: travel,
                    params: { to: { x: 3082, z: 3424, level: 0 }, tolerance: 4, flee: true },
                    // there, or already at the trapdoor or down the mine
                    until: v =>
                        done(v) ||
                        hasPick(v) ||
                        southOfFalador(v) ||
                        v.within({ x: 3082, z: 3424, radius: 4 }) ||
                        v.within({ x: 3018, z: 3450, radius: 40 }) ||
                        v.z > 9000,
                    maxTicks: 500,
                },
            ],
            until: v => done(v) || hasPick(v),
            maxTicks: 2_000,
        },
        {
            name: 'guild-runes',
            plan: 'guild-runes-ironman',
            until: v => done(v) || runesMet(v, FIRST_VISIT),
            // a short shelf: superheating goes on with what there is, and a rerun buys the restocked rest. The Law and
            // Fire runes are part 7's teleports, which nothing buys once Magic and Smithing are 99.
            enough: v =>
                owned(v, 'Nature rune') >= Math.min(oreNeed(v), 100) &&
                owned(v, 'Law rune') >= GUILD_LAWS - 20 &&
                owned(v, 'Fire rune') >= 100,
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
