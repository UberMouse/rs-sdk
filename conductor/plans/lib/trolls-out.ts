// The way out of the trolls' country, from the Stronghold and its ridge to Dad's arena and below: by the Falador Teleport, else past
// the Thrower Trolls under the prayer, else on what the Hitpoints and food last. plans/way-out.ts takes it for any leg's bot, and
// plans/troll-stronghold.ts when the prayer points or the food run low.
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import { foodHeal } from '@conductor/lib/food';
import { phase, type Phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import { canTeleport } from '@conductor/plans/lib/out-of-dungeon';
import { walk } from '@conductor/plans/lib/phases';
import { box, near } from '@conductor/plans/lib/view';
import { stranded } from '@conductor/plans/lib/way-out';
import prayer from '@conductor/tasks/prayer';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';

const not = (c: Predicate) => (v: PlanView) => !c(v);
const trolls = (v: PlanView) => stranded(v) === 'trolls';
const MISSILES = 'Protect from Missiles' as const;
const isOn = (name: string) => (v: PlanView) => prayerActive(v.state, prayerIndex(name)!);
const missilesOn = isOn(MISSILES);
/** The Stronghold and its valley, up to the cave behind the ridge of Thrower Trolls. */
export const ridge = (v: PlanView) => trolls(v) && (v.z > 10_040 || (v.z > 3653 && v.z < 4000));
export const points = (v: PlanView) => v.state.prayers?.prayerPoints ?? 0;
/**
 * Prayer points for the ridge: the flicked walk over it took 2 in each of 10 crossings, and the clicks, the climb and the wait
 * after it, which flick nothing, may take as many again. Once it is on, what the walk to the throwers takes is not asked again. Among
 * them any point is worth it: a login leaves the prayer off, and there is no safer place to wait for more.
 */
const RIDGE_POINTS = 8;
const RIDGE_POINTS_ON = 5;
const canPray = (v: PlanView) =>
    v.level('Prayer') >= 40 && points(v) >= (amongThrowers(v) ? 1 : missilesOn(v) ? RIDGE_POINTS_ON : RIDGE_POINTS);
/** Hitpoints for the ridge without the prayer, the pack's food among them: 16 crossings to the lane's rest cost 44 to 72. */
const BARE_HP = 95;
export const CROSSING = 77;
const heals = (v: PlanView) =>
    v.state.inventory.reduce((n, i) => n + foodHeal(i.name) * i.count, v.state.player?.hp ?? 0);
/** The runs of the cast before the way on foot is taken with its runes in the pack: a refused one took none. */
export const CASTS = 3;
/** Among the throwers a refused cast is made again only past them: standing there for it costs more than going on. */
export const byTeleport = (v: PlanView) =>
    canTeleport(v) &&
    v.level('Magic') >= 37 &&
    v.runs('teleport-out') < CASTS &&
    !(v.lastFailed('teleport-out') && trolls(v) && amongThrowers(v));
/** On the ridge side of its rocks or past them, down to the pass: on costs no more than back. */
const amongThrowers = (v: PlanView) => box(v, 2884, 2944, 3683, 3712, 0) || pastRocks(v);
/**
 * Past the rocks at (2910,3687): the lane down to the pass's cave, and the band north and east around the ridge, which comes to
 * the lane without a climb and from any of its tiles sooner than back over the rocks.
 */
const pastRocks = (v: PlanView) =>
    box(v, 2903, 2944, 3643, 3682, 0) ||
    box(v, 2911, 2944, 3683, 3712, 0) ||
    box(v, 2908, 2910, 3691, 3712, 0) ||
    box(v, 2905, 2907, 3695, 3698, 0) ||
    box(v, 2902, 2907, 3699, 3699, 0) ||
    box(v, 2899, 2907, 3700, 3700, 0) ||
    box(v, 2884, 2907, 3701, 3712, 0);
/**
 * The cave and the pass below the lane, with their eight Mountain Trolls, less its south-east end: the arena is nearer from there.
 * South of them, from Dad's arena on, nothing hits.
 */
export const inPass = (v: PlanView) =>
    (box(v, 2895, 2925, 3636, 3653, 0) && !(v.x >= 2912 && v.z <= 3641)) || box(v, 2895, 2935, 10_000, 10_040);
const bare = (v: PlanView) => amongThrowers(v) || (heals(v) >= Math.min(BARE_HP, v.hp.max) && heals(v) > CROSSING);
/** Under the prayer over the ridge: with the points for all of it, or on among the throwers with any left. */
const covered = (v: PlanView) => canPray(v) || (missilesOn(v) && points(v) > 0 && amongThrowers(v));
export const pastTrolls = (v: PlanView) => byTeleport(v) || covered(v) || bare(v);
/**
 * Where nothing hits a bot that waits. Before the ridge: the hollow by the Stronghold's door. Past it: the lane's south end, for
 * the Mountain Trolls in the pass and before Dad's arena. Every troll that hunts is 16 tiles off and more (a Mountain Troll strays 7
 * from its spawn), a Thrower Troll 30 (it strays 20 and throws 8).
 */
const REST = { x: 2867, z: 3666, level: 0 };
export const LANE_REST = { x: 2910, z: 3661, level: 0 };
/** Hitpoints for the pass, where the prayer keeps nothing off: it cost up to 26, and 15 from the middle of it on. */
const PASS_HP = 50;
const HALF_PASS_HP = 30;
const under = (hp: number) => (v: PlanView) => heals(v) < Math.min(hp, v.hp.max);
/**
 * Too hurt for the ridge, and healed by waiting: with the food in the pack its full Hitpoints are enough. Under the prayer what the
 * pass will ask is waited for here, before the throwers: it is the same wait.
 */
const restsBefore = (v: PlanView, passHp = PASS_HP) =>
    ridge(v) &&
    !amongThrowers(v) &&
    !byTeleport(v) &&
    (canPray(v) ? under(passHp)(v) : !bare(v) && heals(v) + v.hp.max - (v.state.player?.hp ?? 0) > CROSSING);
const crosses = (v: PlanView) => ridge(v) && !pastRocks(v) && !byTeleport(v);
export const inLane = (v: PlanView) => ridge(v) && pastRocks(v);
const restsPast = (v: PlanView) =>
    trolls(v) && !byTeleport(v) && ((inLane(v) && under(PASS_HP)(v)) || (inPass(v) && under(HALF_PASS_HP)(v)));
/** The walker takes no climb whose slip could kill, and one on the way home may cost 5. */
const CLIMB_HP = 6;
const pastPass = (v: PlanView) => trolls(v) && !ridge(v) && !inPass(v);
const restsForClimb = (v: PlanView) => pastPass(v) && !byTeleport(v) && v.hp.current < Math.min(CLIMB_HP, v.hp.max);
/** `passHp`: the Hitpoints asked for before the ridge under its prayer. */
export const rests = (v: PlanView, passHp = PASS_HP) => restsBefore(v, passHp) || restsPast(v) || restsForClimb(v);
/** Past the rocks and still in the throwers' reach, whose last hits decide on the rest: it is asked for at the lane's end. */
const underThrowers = (v: PlanView) => inLane(v) && !byTeleport(v) && v.z > 3668;
/** Dad's arena, out of the reach of the trolls at its front. */
const ARENA_REST = { x: 2912, z: 3610, level: 0 };
/** Where to wait; past the pass's trolls it is where the bot stands. */
const restAt = (v: PlanView) =>
    inLane(v) || inPass(v) ? LANE_REST : ridge(v) ? REST : v.z > 3628 ? ARENA_REST : { x: v.x, z: v.z, level: v.floor };
/** On the band outside the ridge: the lane is a walk away, still past the throwers. */
const onBand = (v: PlanView) => underThrowers(v) && box(v, 2884, 2910, 3691, 3712, 0);
/** Nothing it keeps off comes there, and a wait would drain it. */
const prayerIdle = (v: PlanView, passHp: number) => !ridge(v) || (inLane(v) && v.z <= 3668) || restsBefore(v, passHp);
export const DOWN = { x: 2946, z: 3368, level: 0 };
export const TROLL_WALK = { tolerance: 4, flee: true, met: ['quest:troll>=10', 'quest:troll>=20'] };

/** The phases of it, each while `going` holds; `prefix` keeps their names apart from the plan's own, `passHp` as `rests` has it. */
export const trollsOut = (going: Predicate = () => true, prefix = '', passHp = PASS_HP): Phase[] => {
    const resting = (v: PlanView) => rests(v, passHp);
    const named = (name: string) => `${prefix}${name}`;
    return [
        // --- the trolls: by the teleport, else past their ridge under the prayer, else on what the Hitpoints and food last ---
        // On the band before the walk to the lane, elsewhere on the ridge once the Hitpoints do.
        phase(
            prayer,
            { on: [MISSILES], handOver: true, escape: true },
            {
                name: named('missiles-on'),
                when: v => going(v) && ((crosses(v) && !resting(v)) || onBand(v)) && !missilesOn(v) && canPray(v),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        // Waited for in the game: a login starts the server's 100 ticks to the next point again.
        phase(
            travel,
            v => ({ ...TROLL_WALK, to: restAt(v), tolerance: 1, ...(missilesOn(v) && { flick: MISSILES }) }),
            {
                name: named('to-rest'),
                when: v => going(v) && (resting(v) || underThrowers(v)) && !near(v, restAt(v).x, restAt(v).z, 2, 0),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        phase(
            prayer,
            { off: [MISSILES], handOver: true, escape: true },
            {
                name: named('missiles-off'),
                when: v => going(v) && trolls(v) && missilesOn(v) && prayerIdle(v, passHp),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(
            wait,
            { ticks: 1_000 },
            {
                name: named('rest'),
                when: v => going(v) && resting(v),
                until: not(resting),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        // One walk from the throwers' first hit to out of their reach, the climb in it: at every end of a phase among them the bot
        // stood idle, auto-retaliate took it back towards them and the prayer drained unflicked. Split at the rocks, 5 points were
        // gone at the landing and one of two bots died there.
        phase(
            travel,
            v => ({ ...TROLL_WALK, to: LANE_REST, tolerance: 1, ...(missilesOn(v) && { flick: MISSILES }) }),
            {
                name: named('over-ridge'),
                when: v => going(v) && crosses(v) && (covered(v) ? missilesOn(v) : bare(v)),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        walk(
            named('leave-trolls'),
            DOWN,
            v => going(v) && trolls(v) && (!ridge(v) || inLane(v)),
            { onFail: 'retry', maxFails: 3, until: not(trolls) },
            TROLL_WALK,
        ),
    ];
};
