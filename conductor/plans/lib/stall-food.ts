// The Knights of Ardougne on food stolen from the baker's stall beside them. Never the Baker's shop: for 1,500 ticks after a
// theft, over a logout too, he calls the guards on the thief who opens it (baker.rs2; one visit cost 13 Hitpoints of 19),
// and on the public server his shelves are empty anyway.
import { phase, type PlanView } from '@conductor/lib/plan';
import { isAttacked } from '@conductor/lib/interrupts';
import { KNIGHT_AREA } from '@conductor/plans/lib/knights';
import { STALL_FOOD } from '@conductor/plans/lib/named';
import interact from '@conductor/tasks/interact';
import thieving from '@conductor/tasks/thieving';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';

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
export const FILL = 12;
/** What the server says of a theft that brought something (thieving.rs2); the animation alone may be a lost one. */
export const LOOTED = '^You steal ';
/** Thefts in a row that brought nothing, 5 to 9 ticks each: longer than another thief takes to fill his pack several times. */
export const MAX_LOSSES = 400;
/** Enough for a few of a guard's hits; of an account with under 15 Hitpoints not all, which are hundreds of ticks coming back. */
const safeHp = (v: PlanView) => Math.min(10, Math.ceil(0.7 * v.hp.max));
export const atStall = (v: PlanView) => v.within(EAST_OF_STALL);
/**
 * Nothing to eat below half its Hitpoints: there every guarded step stands until they come back, 100 ticks each. So
 * straight to the stall, by steps that go on.
 */
export const starving = (v: PlanView) => food(v) === 0 && v.hp.current * 2 <= v.hp.max + 1;
export const stallFull = (v: PlanView) =>
    v.state.nearbyLocs.some(l => l.name === "Baker's stall" && l.x === STALL.x && l.z === STALL.z);
export const underAttack = (v: PlanView) => isAttacked(v.state);

/**
 * thieving's eating params at a share of the Hitpoints, but never fewer than 6 left: a catch takes 3, and with 10 in all a
 * guard's hit on top must not kill.
 */
export const eatsBelow = (v: PlanView, share: number) => {
    const few = 6.5 / Math.max(10, v.hp.max);
    return few > share ? { eatBelow: Math.min(0.65, few), eatAtOnce: true } : { eatBelow: share };
};

/** Steals food from the stall as it runs out, `fill` of it a trip, while `on` holds. Its phases: to-stall, rest, steal, refill. */
export const stallFood = (on: (v: PlanView) => boolean, fill: (v: PlanView) => number = () => FILL) => {
    const filling = (v: PlanView) => v.free > 0 && (food(v) < 2 || (atStall(v) && food(v) < fill(v)));
    /** Within reach of the stall: from elsewhere the walk to the knights comes first. */
    const hungry = (v: PlanView) => on(v) && v.within(KNIGHT_AREA) && filling(v);
    return [
        phase(
            travel,
            { to: { x: EAST_OF_STALL.x, z: EAST_OF_STALL.z, level: 0 }, tolerance: EAST_OF_STALL.radius, flee: true },
            { name: 'to-stall', when: v => hungry(v) && !atStall(v) },
        ),
        // Seen after all, by a guard who came round: nothing to eat, so no more thefts until it can take a few hits.
        phase(
            wait,
            { ticks: 500 },
            {
                name: 'rest',
                when: v => hungry(v) && food(v) === 0 && v.hp.current < safeHp(v),
                until: v => v.hp.current >= safeHp(v),
            },
        ),
        // A theft shows within 3 ticks (44 of 44 in three runs). With the stall's Baker looking on nothing happens and no
        // message comes, so the click is made again soon: he looks away as he wanders. Of two thieves on one tick only the
        // first gets anything, and in step the same one loses every time, so done means loot and a loss is tried again:
        // ended done, three of them read as a plan with nothing left to do.
        phase(
            interact,
            {
                target: 'loc',
                name: "^Baker's stall$",
                option: '^Steal',
                tile: STALL,
                escape: true,
                waitTicks: 4,
                expect: LOOTED,
            },
            {
                name: 'steal',
                when: v => hungry(v) && (starving(v) || (stallFull(v) && !underAttack(v))),
                onFail: 'retry',
                maxFails: MAX_LOSSES,
            },
        ),
        // Under attack the stall refuses every theft: this wait is refused too, and the plan then leaves the fight.
        phase(
            wait,
            { ticks: 100, orFail: true },
            {
                name: 'refill',
                when: hungry,
                until: v => stallFull(v) && !underAttack(v),
                // An attack that begins during the wait holds it to its end, and it fails.
                onFail: 'retry',
                maxFails: 3,
            },
        ),
    ];
};

/**
 * Picks the knights' pockets until `done`, stealing food as it runs out, while `on` holds. Its phases: `stallFood`'s, knights.
 */
export const knightsOnStallFood = (done: (v: PlanView) => boolean, on: (v: PlanView) => boolean = () => true) => [
    ...stallFood(on),
    phase(thieving, v => ({ npc: 'Knight of Ardougne', area: KNIGHTS, food: STALL_FOOD, ...eatsBelow(v, 0.35) }), {
        name: 'knights',
        when: on,
        // A stun landing with an eat discards it, and the low-HP guard then fails the run: run it again, to eat
        onFail: 'retry',
        maxFails: 5,
        until: v => done(v) || (food(v) < 2 && v.hp.current < 0.7 * v.hp.max),
    }),
];
