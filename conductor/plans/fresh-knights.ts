// The first coins of an account made for one skill: Men in Lumbridge to both ships' fares, over Karamja to Ardougne, and
// there the pockets that pay best at each Thieving level, on food from the baker's stall. No quest and no bank first.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { inArdougne, FARES, inEast, onIsland, sailWest } from '@conductor/plans/lib/sail';
import { knightsOnStallFood, stallFood, starving } from '@conductor/plans/lib/stall-food';
import { STALL_FOOD, TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import { flee } from '@conductor/plans/lib/phases';
import { KNIGHT_AREA } from '@conductor/plans/lib/knights';
import thieving from '@conductor/tasks/thieving';

/** Runes to Magic 66 (about 9,000), the Adamant pickaxe (3,200), the Knight's Sword's errands and the fares back. */
export const FIRST_STOP_COINS = 15_000;
/** Not measured: a pick at a Man pays the same in both towns, so a model without their crowding gives no best level. */
const MEN_TO = 25;
const GUARDS_FROM = 40;
const KNIGHTS_FROM = 55;
/** The two Men in the house west of the south bank. */
const ARDOUGNE_MEN = { x: 2627, z: 3294, radius: 19 };
const LUMBRIDGE_MEN = { x: 3222, z: 3218, level: 0, radius: 12 };

const level = (v: PlanView) => v.level('Thieving');
const working = (v: PlanView) => inArdougne(v) && v.floor === 0;
const early = (v: PlanView) => working(v) && level(v) < KNIGHTS_FROM;
const nearMarket = (v: PlanView) => v.within(KNIGHT_AREA);

export const freshKnights = (coins: number, name = 'fresh-knights', menTo = MEN_TO) => {
    /** Ready for the ships: once a fare is paid the rest is still held. */
    const canSail = (v: PlanView) => v.coins >= FARES && level(v) >= menTo;
    const sailing = (v: PlanView) => canSail(v) || onIsland(v) || v.floor === 1;
    const done = (v: PlanView) => v.coins >= coins;
    return definePlan({
        name,
        description: `A fresh account's first ${coins} coins: Men, the ships to Ardougne, Guards, then Knights`,
        until: done,
        progress: v => `${v.coins}|${level(v)}`,
        phases: [
            ...sailWest(v => !working(v) && sailing(v)),
            phase(
                thieving,
                { npc: 'Man', area: LUMBRIDGE_MEN, food: TUTORIAL_FOOD },
                {
                    name: 'men',
                    when: v => inEast(v) && !canSail(v),
                    until: canSail,
                    onFail: 'retry',
                    maxFails: 5,
                },
            ),
            flee(
                'to-market',
                { x: 2660, z: 3300, level: 0 },
                v => working(v) && !nearMarket(v),
                { onFail: 'retry', maxFails: 3 },
                { tolerance: 6 },
            ),
            ...stallFood(v => working(v) && nearMarket(v)),
            ...knightsOnStallFood(done, v => working(v) && level(v) >= KNIGHTS_FROM).filter(p => p.name === 'knights'),
            phase(
                thieving,
                { npc: 'Guard', area: { ...KNIGHT_AREA, radius: 26 }, food: [...STALL_FOOD, ...TUTORIAL_FOOD] },
                {
                    name: 'guards',
                    when: v => early(v) && level(v) >= GUARDS_FROM,
                    until: v => level(v) >= KNIGHTS_FROM || starving(v),
                    onFail: 'retry',
                    maxFails: 5,
                },
            ),
            phase(
                thieving,
                { npc: 'Man', area: ARDOUGNE_MEN, food: [...STALL_FOOD, ...TUTORIAL_FOOD] },
                {
                    name: 'ardougne-men',
                    when: early,
                    until: v => level(v) >= GUARDS_FROM || starving(v),
                    onFail: 'retry',
                    maxFails: 5,
                },
            ),
        ],
    });
};

export default freshKnights(FIRST_STOP_COINS);
