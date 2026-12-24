// Prayer from the bones lying at the Wilderness Bone Yard: bone-route runs a lap of the spawns, taking and burying one
// bone at a time, with nothing carried but food; food from Edgeville bank when it runs out. The bones are the map's, so other
// players there take them from the bot: once the yard pays less than the ghasts would, way included, the plan leaves it and ends
// in the dead end `crowded`. The Iron Man route comes here only with an account that cannot hunt the ghasts (part 8), which stays.
import { FOODS, leastBite, leastFood } from '@conductor/lib/food';
import type { PaceSpec } from '@conductor/lib/pace';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { findSkill } from '@conductor/lib/util';
import { isInWilderness } from '@conductor/lib/wilderness';
import { MAX_XP } from '@conductor/lib/xp';
import { canHunt } from '@conductor/plans/ghast-prayer';
import { bankAt, flee, unequipAll } from '@conductor/plans/lib/phases';
import { lvl, px, pz } from '@conductor/plans/lib/view';
import boneRoute, { MIN_HITPOINTS } from '@conductor/tasks/bone-route';
import eat from '@conductor/tasks/eat';
import wait from '@conductor/tasks/wait';

const big = (x: number, z: number) => ({ x, z, item: 'Big bones' as const });
const reg = (x: number, z: number) => ({ x, z, item: 'Bones' as const });
const B1 = big(3214, 3733);
const B2 = big(3220, 3746);
const B3 = big(3226, 3745);
const B4 = big(3243, 3742);
const B5 = big(3253, 3736);
const B6 = big(3263, 3735);
/**
 * The lap, found by search over the real collision map for 3 ticks a bone plus running (49 bones, ~325 ticks):
 * the six Big bones spawns several times over, with the Bones spawns between them.
 */
export const ROUTE = [
    B3,
    reg(3224, 3746),
    reg(3227, 3742),
    reg(3225, 3740),
    reg(3220, 3738),
    B1,
    reg(3218, 3739),
    B2,
    B3,
    B4,
    reg(3247, 3743),
    reg(3249, 3744),
    reg(3252, 3738),
    B5,
    B6,
    reg(3259, 3735),
    reg(3251, 3736),
    reg(3247, 3740),
    B4,
    reg(3242, 3741),
    reg(3229, 3747),
    B3,
    reg(3224, 3746),
    B2,
    reg(3222, 3744),
    reg(3220, 3741),
    reg(3220, 3738),
    B1,
    reg(3216, 3741),
    reg(3209, 3740),
    reg(3216, 3748),
    B2,
    B3,
    B4,
    B5,
    B6,
    reg(3265, 3732),
    reg(3264, 3728),
    reg(3270, 3724),
    reg(3276, 3726),
    reg(3275, 3727),
    reg(3275, 3729),
    reg(3272, 3730),
    reg(3268, 3736),
    B6,
    B5,
    B4,
    reg(3242, 3741),
    B2,
];

/**
 * Any food, the least first: with 99 Hitpoints the skeletons took 124 in 5,733 ticks, never over 10 in 50 (c6fresh1), so a
 * bad kebab, 4 at the worst, is no danger at the 48 to 65 where one is eaten, and the fish are left for Herblore.
 */
const FOOD = leastFood();
/**
 * What a trip starts with, and the fewest where the bank has no more. The leg from Prayer 90 ate 183 HP (c6fresh1):
 * 20 kebabs fall short of that one time in ten, 26 one in a thousand, and a second trip costs more than any food saves.
 */
const STOCK_FOOD = 26;
const MIN_FOOD = 10;
/** The share of its Hitpoints a trip starts with: a death leaves few, and with them the three food it kept. */
const TRIP_HP = 0.85;
const EDGEVILLE = { x: 3094, z: 3492 };
/** Where a run that ends in the Wilderness walks to, north of Edgeville. */
const SOUTH = { x: 3100, z: 3515 };

/**
 * How a run of `bones` ends for somebody else's sake: the bones all taken, a player's attack, and a fight lost or a death, which no
 * skeleton has yet dealt here. A player's kill ends it as the lost fight: the low-HP guard gives up before the bot is dead.
 */
const NO_BONES = 'no-bones';
const ATTACKED = 'attacked';
const LOST = 'losing-fight';
/**
 * What the yard pays with nobody else there: 29.2 Prayer XP a tick in both maxed runs (c6fresh1 15,299 ticks, c6fresh2 13,034), and
 * never under 28.2 in 600 ticks. `slow` is 600 ticks lost in the last 1,500, so 17 a tick, or nothing at all for 600, with another
 * player in view in a third of them: twice the 300 a start loses anyway while bone-route proves its tiles. Beside one to three rivals
 * of our own (CrowdPlan, 2026-12-23) the bot got 6.8 to 14.5, with somebody in view in 45% at the least.
 */
export const YARD: PaceSpec = {
    key: 'bone-yard',
    skill: 'Prayer',
    unit: { xp: 29, ticks: 1 },
    area: { x: 3243, z: 3737, radius: 42 },
    slow: { window: 1500, lost: 600, others: 1 / 3 },
    crowdedBy: [NO_BONES, ATTACKED, LOST, 'died'],
};
/** Prayer XP a tick on the ghasts at Attack and Strength 99 with a Dragon dagger, the way and the bank trips counted (500 kills, wiki/skills/prayer.md). */
const GHASTS = 22;
/** Ticks from the last bone to the hunt: 144 out of the Wilderness, 300 by Edgeville's bank and the barrier to Canifis' (played), and into the swamp. */
const TO_GHASTS = 500;
/** A run the plan ended itself: it had seen enough, and the walk out can clear the measure that said so. */
const LEFT = 'left';
/** A run that failed for no reason above. */
const FAULT = 'fault';
/** What ends the plan of an account that cannot hunt the ghasts: this many attacks, or faults. */
const MAX_ATTACKS = 3;
const MAX_FAULTS = 3;
/** Its runs with no bone go on for as long as the leg may last, with this wait outside after each: longer than any drop lies there. */
const MAX_LAPS = 200;
const WAIT_OUT_TICKS = 400;
/** Without one bone in this long, more than the whole leg takes alone, it is no better off here: a third of the leg's own limit. */
const NO_BONE_TICKS = 20_000;

/** What is left costs more here, at the pace the others leave the bot, than on the ghasts and the way to them. */
const paysLess = (v: PlanView): boolean => {
    const crowd = v.outpaced(YARD);
    if (!crowd) return false;
    const left = MAX_XP - (findSkill(v.state, 'Prayer')?.experience ?? 0);
    return crowd.measured === 0 || left / crowd.measured > TO_GHASTS + left / GHASTS;
};
/** Other players have the yard. Never for an account that cannot hunt the ghasts: it stays, however slow. */
const crowded = (v: PlanView): boolean => (v.count(LEFT) > 0 || paysLess(v)) && canHunt(v);
/** The others get their time: the account cannot go elsewhere. */
const waitsOut = (v: PlanView): boolean =>
    !wild(v) && v.count(NO_BONES) + v.count(ATTACKED) > v.runs('wait-out') && !canHunt(v);
const outcome = (r: { status: string; code?: string }): string[] => {
    if (r.status === 'done') return r.code ? [] : [LEFT];
    if (r.code === LOST) return [ATTACKED];
    return [r.code === NO_BONES || r.code === ATTACKED ? r.code : FAULT];
};

const food = (v: PlanView) => v.inv(FOOD);
/** Out of danger the least food will do. */
const weakest = (v: PlanView): string => leastBite(v.state.inventory.filter(i => FOODS.includes(i.name)))!.name;
const wild = (v: PlanView) => isInWilderness(lvl(v), px(v), pz(v));
const stripped = (v: PlanView) => v.state.equipment.length === 0;
/** The food of a trip is in the pack: all of it, or what there is. */
const stocked = (v: PlanView) => food(v) >= STOCK_FOOD || (food(v) >= MIN_FOOD && v.bank(FOOD) === 0);
/** Too little is left for any trip, pack and bank together: a dead end, as the route fishes and comes back. */
const noFood = (v: PlanView) => !wild(v) && v.bank(FOOD) !== undefined && food(v) + v.bank(FOOD)! < MIN_FOOD;
const fit = (v: PlanView) => v.hp.current >= TRIP_HP * v.hp.max;
/** Nothing in the pack but what the trip is for: a death drops the rest. */
const packClean = (v: PlanView) => v.state.inventory.every(i => [...FOODS, 'Bones', 'Big bones'].includes(i.name));
/** The Bone Yard plan `name`, burying until `goal`. */
export const boneYard = (name: string, goal: (v: PlanView) => boolean) =>
    definePlan({
        name,
        healAtBank: true,
        description:
            'Prayer from the bones lying at the Wilderness Bone Yard (level 26-29), food from Edgeville; wears nothing and carries only food. ' +
            `Skeletons there attack at any combat level: needs Hitpoints ${MIN_HITPOINTS}. A death ends the plan; start it again.`,
        // optional: a bank short of it is the dead end `no-food`, which the route mends, where a need not met ends the plan under no name
        bankNeeds: [{ item: FOOD, count: MIN_FOOD, label: 'food for the Bone Yard', optional: true }],
        until: goal,
        deadEnds: { crowded, 'no-food': noFood },
        maxIdlePhases: MAX_LAPS,
        noGain: {
            ticks: NO_BONE_TICKS,
            why: 'an account that cannot hunt the ghasts stays until the others leave some bones',
        },
        requires: {
            [`Hitpoints ${MIN_HITPOINTS}+ (skeletons hunt every combat level)`]: v =>
                v.level('Hitpoints') >= MIN_HITPOINTS,
        },
        rateSkill: 'Prayer',
        phases: [
            phase(wait, { ticks: WAIT_OUT_TICKS }, { name: 'wait-out', when: v => !goal(v) && waitsOut(v) }),
            // consumers first: a lap while stocked and in health, or while already out there (the task leaves by itself when it must)
            phase(
                boneRoute,
                { route: ROUTE, leaveTo: SOUTH },
                {
                    name: 'bones',
                    when: v =>
                        !goal(v) && !crowded(v) && (wild(v) || (stripped(v) && packClean(v) && stocked(v) && fit(v))),
                    until: v => goal(v) || crowded(v),
                    pace: () => YARD,
                    counts: outcome,
                    // The run has walked out, so go again. Not 'continue': no other phase applies to a bot stripped and fed, and the
                    // plan would end there. The counts have this run in them.
                    onFail: (r, v) =>
                        (outcome(r).includes(ATTACKED) && v.count(ATTACKED) >= MAX_ATTACKS) ||
                        (outcome(r).includes(FAULT) && v.count(FAULT) >= MAX_FAULTS)
                            ? 'fail'
                            : 'retry',
                    maxFails: MAX_LAPS,
                },
            ),
            // the task walks out by itself: for a restart out there, with the crowd on record
            flee('walk-out', SOUTH, v => crowded(v) && wild(v), { onFail: 'retry', maxFails: 5 }, { wilderness: true }),
            // A dead end (`deadEnds`): nothing below is begun.
            phase(wait, { ticks: 1 }, { name: 'dead-end', when: v => crowded(v) && !wild(v) }),
            // the ghast leg ends with what it wears and may have a pack of Herbs: banked first, to make room for the gear
            bankAt(
                'unload',
                { ...EDGEVILLE, radius: 5 },
                { keep: [...FOODS] },
                v => !wild(v) && !stripped(v) && v.free < v.state.equipment.length,
            ),
            unequipAll('strip', v => !wild(v) && !stripped(v)),
            bankAt(
                'restock',
                { ...EDGEVILLE, radius: 5 },
                {
                    keep: [...FOODS],
                    take: [{ fill: FOOD, count: STOCK_FOOD }],
                },
                v => !wild(v) && !noFood(v) && (!stocked(v) || !packClean(v)),
            ),
            // beside the bank, which then fills the pack up again
            phase(eat, v => ({ food: weakest(v), to: TRIP_HP }), {
                name: 'eat-up',
                when: v => !wild(v) && !noFood(v) && !fit(v) && food(v) > 0,
            }),
        ],
    });

export default boneYard('bone-yard-prayer', v => v.level('Prayer') >= 99);
