// Knights of Ardougne from Thieving 55 to 99 for an account with no food (conductor/docs/route-342k.md, Part I): it eats what
// it steals from the baker's stall beside them, so it walks to no bank after the first.
// It never opens the Baker's shop: for 1,500 ticks after a theft, over a logout too, he calls the guards on the thief who
// does (baker.rs2; one visit cost 13 Hitpoints of 19), and on the public server his shelves are empty anyway.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { isAttacked } from '@conductor/lib/interrupts';
import { place } from '@conductor/lib/places';
import { bankAt } from '@conductor/plans/lib/phases';
import interact from '@conductor/tasks/interact';
import thieving from '@conductor/tasks/thieving';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';
import { STALL_FOOD } from '@conductor/plans/lib/named';

const isFood = new RegExp(`^(${STALL_FOOD.join('|')})$`, 'i');
const food = (v: PlanView) => v.inv(isFood);
const KNIGHTS = { x: 2659, z: 3308, radius: 20 };

/**
 * The stall gives a Cake (13 in 20), Bread or a Chocolate slice, about 9.5 Hitpoints a theft, and fills again in 8 ticks or
 * fewer. From east of it no guard sees the thief (learnings/thieving.md); one who does attacks with a mace, up to 3.
 */
export const STALL = { x: 2667, z: 3310 };
export const EAST_OF_STALL = { x: 2670, z: 3310, radius: 1 };
/** What a trip to the stall brings, about 115 Hitpoints: the walk is a few ticks, so no more than a fight's worth. */
const FILL = 12;
/** Enough for a few of a guard's hits. */
const SAFE_HP = 10;
export const atStall = (v: PlanView) => v.within(EAST_OF_STALL);
const filling = (v: PlanView) => v.free > 0 && (food(v) < 2 || (atStall(v) && food(v) < FILL));
/**
 * Nothing to eat below half its Hitpoints: there every guarded step stands until they come back, 100 ticks each. So
 * straight to the stall, by steps that go on.
 */
const starving = (v: PlanView) => food(v) === 0 && v.hp.current * 2 <= v.hp.max + 1;
export const stallFull = (v: PlanView) =>
    v.state.nearbyLocs.some(l => l.name === "Baker's stall" && l.x === STALL.x && l.z === STALL.z);
const underAttack = (v: PlanView) => isAttacked(v.state);

export default definePlan({
    name: 'knights-99',
    description: "Knights of Ardougne from Thieving 55 to 99 on food stolen from the baker's stall, from nothing.",
    until: v => v.level('Thieving') >= 99,
    requires: { 'Thieving 55+': v => v.level('Thieving') >= 55 },
    phases: [
        // The quests' leftovers: food needs the room.
        bankAt(
            'stash',
            place('bank:ardougne-south-bank').area(4),
            { keep: ['Coins', ...STALL_FOOD] },
            v => v.runs('stash') === 0 && !starving(v),
        ),
        phase(
            travel,
            { to: { x: EAST_OF_STALL.x, z: EAST_OF_STALL.z, level: 0 }, tolerance: EAST_OF_STALL.radius, flee: true },
            { name: 'to-stall', when: v => filling(v) && !atStall(v) },
        ),
        // Seen after all, by a guard who came round: nothing to eat, so no more thefts until it can take a few hits.
        phase(
            wait,
            { ticks: 500 },
            {
                name: 'rest',
                when: v => filling(v) && food(v) === 0 && v.hp.current < SAFE_HP,
                until: v => v.hp.current >= SAFE_HP,
            },
        ),
        // A theft shows on the next tick or two. With the stall's Baker looking on nothing happens and no message comes.
        phase(
            interact,
            { target: 'loc', name: "^Baker's stall$", option: '^Steal', tile: STALL, escape: true, waitTicks: 6 },
            {
                name: 'steal',
                when: v => filling(v) && (starving(v) || (stallFull(v) && !underAttack(v))),
                onFail: 'retry',
                maxFails: 80,
            },
        ),
        // Under attack the stall refuses every theft: this wait is refused too, and the plan then leaves the fight.
        phase(
            wait,
            { ticks: 100, orFail: true },
            {
                name: 'refill',
                when: filling,
                until: v => stallFull(v) && !underAttack(v),
                // An attack that begins during the wait holds it to its end, and it fails.
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        phase(
            thieving,
            { npc: 'Knight of Ardougne', area: KNIGHTS, food: STALL_FOOD, eatBelow: 0.35 },
            {
                name: 'knights',
                // A stun landing with an eat discards it, and the low-HP guard then fails the run: run it again, to eat
                onFail: 'retry',
                maxFails: 5,
                until: v => v.level('Thieving') >= 99 || (food(v) < 2 && v.hp.current < 0.7 * v.hp.max),
            },
        ),
    ],
});
