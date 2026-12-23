// The way to the Taverley baby blue dragons and back goes past three adult ones (learnings/hazards.md): what a plan that
// trains on the babies does about them. Its `ways` prays through them and eats up before the way in; the way out begins
// where nothing is eaten for it, so the fight leaves the food for that, and it is eaten before the walk.
import { FOODS, foodHeal, nextBite, packFish } from '@conductor/lib/food';
import { type Phase, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { BLUE_DRAGONS_WAY, wayLeast } from '@conductor/lib/way';
import { pz } from '@conductor/plans/lib/view';
import eat from '@conductor/tasks/eat';

export const DRAGON_WAYS = [BLUE_DRAGONS_WAY];
/** The share of the Hitpoints these fights eat under. */
export const EAT_BELOW = 0.5;
/** Fish a trip starts with at least: more than any fight here is left at (7, with Trout and no prayer). */
export const TRIP_MIN_FISH = 8;
/** Prayer points a trip starts with: the way in and out at about 3 each, and as much again. */
export const TRIP_POINTS = 12;
export const PROTECT_FROM_MAGIC_LEVEL = 37;
/** Failed walks out in a row before the plan gives up: it would end among the dragons, so far past any streak seen. */
export const LEAVE_FAILS = 20;
/** One bite for a hit that lands before the walk, or on it. */
const SPARE_FISH = 1;

const packed = (v: PlanView) => FOODS.filter(f => v.inv(f) > 0).map(name => ({ name }));
/**
 * The fish the fight is left with: what brings the bot from the eat line to the Hitpoints the way asks for (60 under Protect
 * from Magic, where a breath takes 10 at most; 85 without, where one takes up to 50), and one more.
 */
export const fishToLeave = (v: PlanView): number => {
    const heal = Math.min(...packed(v).map(f => foodHeal(f.name)));
    if (!Number.isFinite(heal)) return SPARE_FISH;
    const short = wayLeast(v.state, BLUE_DRAGONS_WAY) - EAT_BELOW * v.hp.max;
    return Math.max(0, Math.ceil(short / heal)) + SPARE_FISH;
};
/** No more fish than the way out asks for. */
export const mustLeave = (v: PlanView): boolean => packFish(v) <= fishToLeave(v);

/**
 * Before the phase that walks out, which `leaving` says is next: eaten up to the Hitpoints the way asks for. Also with a baby still
 * on the bot, as the fight mostly ends on the bite that leaves no more fish than that.
 */
export const eatUp = (leaving: (v: PlanView) => boolean): Phase =>
    phase(
        eat,
        v => ({
            food: nextBite(packed(v), v.hp.max - v.hp.current)!.name,
            to: wayLeast(v.state, BLUE_DRAGONS_WAY) / v.hp.max,
        }),
        {
            name: 'eat-up',
            when: v =>
                leaving(v) &&
                // the babies' side: among the adults it is no place to stop
                pz(v) > 9000 &&
                pz(v) < BLUE_DRAGONS_WAY.zone.minZ &&
                packFish(v) > 0 &&
                v.hp.current < wayLeast(v.state, BLUE_DRAGONS_WAY),
            onFail: 'continue',
            maxFails: 3,
        },
    );

const shielded = (v: PlanView) => v.worn('Dragonfire shield') > 0;
const points = (v: PlanView) => (v.level('Prayer') >= PROTECT_FROM_MAGIC_LEVEL ? v.state.prayers.prayerPoints : 0);
/** For a plan that visits no altar: its `requires`, asked before the way in. One already in there is let out. */
export const PRAYED_WAY = {
    [`Prayer 37 and ${TRIP_POINTS} prayer points (or a Dragonfire shield worn): the way in and out passes the adult blue dragons, pray at an altar first`]:
        (v: PlanView) => pz(v) > 9000 || shielded(v) || points(v) >= TRIP_POINTS,
};
/** The points left are only just enough to pray on the way out (or no longer are). */
export const prayerShort = (v: PlanView): boolean => !shielded(v) && points(v) <= BLUE_DRAGONS_WAY.points;
