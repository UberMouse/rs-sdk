// The coins a leg of a route lacks at its start (`Leg.coins`, lib/route.ts): the first prep of every leg that states a
// need. Up to 100 come from the nearest Man at 3 a pick, more from the Knights of Ardougne at 50, on the food beside them. What
// is missing is the route's to say (`PlanView.purse`): run by itself the plan has nothing to earn.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { FOODS } from '@conductor/lib/food';
import { coinsMissing } from '@conductor/lib/purse';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { FARE_DEAD_END, fareHome } from '@conductor/plans/lib/karamja';
import { STALL_FOOD, TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import { bankAt } from '@conductor/plans/lib/phases';
import { knightsOnStallFood } from '@conductor/plans/lib/stall-food';
import { onKaramja } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import thieving from '@conductor/tasks/thieving';

/** Up to here the nearest Man is quicker than the walk to the knights. */
export const FROM_A_MAN = 100;
const KNIGHTS_THIEVING = 55;

/** Men along the route (wiki/resources/pickpocket/man.md, each with its roam). */
const MEN = [
    { x: 3222, z: 3218, radius: 15 }, // Lumbridge
    { x: 3100, z: 3279, radius: 11 }, // Draynor Village
    { x: 3014, z: 3237, radius: 13 }, // Port Sarim
    { x: 2966, z: 3381, radius: 19 }, // Falador
    { x: 3238, z: 3406, radius: 11 }, // Varrock
    { x: 3091, z: 3515, radius: 17 }, // Edgeville
    { x: 2804, z: 3430, radius: 13 }, // Catherby
    { x: 2695, z: 3493, radius: 17 }, // Seers' Village
    { x: 2571, z: 3386, radius: 16 }, // north of Ardougne
    { x: 2596, z: 3105, radius: 11 }, // Yanille
];
/** The nearest of them; from a dungeon, by the tile above it. */
export const nearestMan = (v: PlanView) => {
    const z = v.z >= 6400 ? v.z - 6400 : v.z;
    const away = (m: (typeof MEN)[number]) => Math.max(Math.abs(m.x - v.x), Math.abs(m.z - z));
    return MEN.reduce((best, m) => (away(m) < away(best) ? m : best));
};

const known = (v: PlanView) => v.bank('Coins') !== undefined;
const short = (v: PlanView) => known(v) && coinsMissing(v) > 0;
const byMan = (v: PlanView) =>
    v.runs('knights') === 0 && (coinsMissing(v) <= FROM_A_MAN || v.level('Thieving') < KNIGHTS_THIEVING);

export default definePlan({
    name: 'leg-coins',
    description:
        "The coins a route's next leg lacks: from the nearest Man up to 100, from the Knights of Ardougne above",
    until: v => known(v) && coinsMissing(v) === 0,
    progress: v => `${v.coins}|${v.level('Thieving')}`,
    deadEnds: FARE_DEAD_END,
    phases: [
        // a bank not yet seen may hold them
        phase(bank, (v: PlanView) => ({ toRead: true, depositAllExcept: v.state.inventory.map(i => i.name) }), {
            name: 'look',
            when: v => !known(v),
        }),
        // a pick pays into the Coins or a free slot
        bankAt(
            'room',
            undefined,
            { keep: ['Coins', ...TELEPORT_KIT, ...FOODS, ...STALL_FOOD] },
            v => short(v) && !onKaramja(v) && v.full && v.coins === 0 && v.runs('room') === 0,
        ),
        ...fareHome(v => short(v)),
        phase(thieving, v => ({ npc: 'Man', area: nearestMan(v), food: TUTORIAL_FOOD }), {
            name: 'man',
            when: v => short(v) && !onKaramja(v) && byMan(v),
            until: v => coinsMissing(v) === 0,
            onFail: 'retry',
            maxFails: 5,
        }),
        ...knightsOnStallFood(
            v => coinsMissing(v) === 0,
            v => short(v) && !onKaramja(v) && !byMan(v),
        ),
    ],
});
