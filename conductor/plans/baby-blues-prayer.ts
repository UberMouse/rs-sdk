// Prayer on Taverley Dungeon baby blue dragons: combat buries the Babydragon bones, bank food at Falador West, defend against Lesser demons at the Dusty-key gate.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { FOODS, packFish, takeFish } from '@conductor/lib/food';
import { F, flee, walk } from '@conductor/plans/lib/phases';
import {
    DRAGON_WAYS,
    EAT_BELOW,
    eatUp,
    LEAVE_FAILS,
    mustLeave,
    PRAYED_WAY,
    prayerShort,
    TRIP_MIN_FISH,
} from '@conductor/plans/lib/past-dragons';
import { inCombat, px, pz } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';

const food: string[] = [...FOODS];
const foodN = (v: PlanView) => packFish(v);
/** Fills the pack beside the Dusty key and the coins. */
const TRIP_FISH = 26;
const below = (v: PlanView) => pz(v) > 9000;
// the gate approach: outside the baby-dragon room, near the Dusty-key gate (2924,9803)
const nearGate = (v: PlanView) => px(v) > 2908 && pz(v) > 9780;
const tripOver = (v: PlanView) => mustLeave(v) || prayerShort(v);
const leaving = (v: PlanView) => below(v) && tripOver(v);
// The three dragon phases differ only in the trained skill (and Strength's allowMaxed).
const dragons = (skill: 'Attack' | 'Defence' | 'Strength') => ({
    target: 'Baby blue dragon',
    skill,
    ...(skill === 'Strength' && { allowMaxed: true }),
    food,
    eatBelow: EAT_BELOW,
    buryBones: true,
    area: { x: 2898, z: 9766, radius: 13 },
    respawnWaitTicks: 60,
    maxLevelGap: 60,
});

export default definePlan({
    name: 'baby-blues-prayer',
    method: 'baby-blue-dragons-taverley',
    rateSkill: 'Prayer',
    description: 'Prayer from baby blue dragon bones in Taverley Dungeon, food from Falador West',
    requires: { 'Dusty key': v => v.inv('Dusty key') > 0 || !below(v), ...PRAYED_WAY },
    ways: DRAGON_WAYS,
    phases: [
        phase(
            combat,
            {
                target: 'Lesser demon',
                skill: 'Strength',
                food,
                eatBelow: EAT_BELOW,
                area: { x: 2926, z: 9800, radius: 12 },
                maxLevelGap: 40,
            },
            {
                name: 'defend',
                when: v => below(v) && inCombat(v) && nearGate(v),
                until: v => !inCombat(v),
                ...F(8),
            },
        ),
        phase(combat, dragons('Attack'), {
            name: 'fight-attack',
            when: v => v.level('Attack') < 99 && below(v) && !tripOver(v) && v.inv('Dusty key') > 0,
            until: tripOver,
            ...F(6),
        }),
        phase(combat, dragons('Defence'), {
            name: 'fight-defence',
            when: v =>
                v.level('Attack') >= 99 &&
                v.level('Defence') < 99 &&
                below(v) &&
                !tripOver(v) &&
                v.inv('Dusty key') > 0,
            until: tripOver,
            ...F(6),
        }),
        phase(combat, dragons('Strength'), {
            name: 'fight-strength',
            when: v =>
                v.level('Attack') >= 99 &&
                v.level('Defence') >= 99 &&
                below(v) &&
                !tripOver(v) &&
                v.inv('Dusty key') > 0,
            until: tripOver,
            ...F(6),
        }),
        eatUp(leaving),
        flee('leave', { x: 2947, z: 3370 }, leaving, { onFail: 'retry', maxFails: LEAVE_FAILS }, { tolerance: 3 }),
        phase(
            bank,
            v => ({
                area: { x: 2947, z: 3367, radius: 6 },
                depositAllExcept: ['Dusty key', 'Coins'],
                withdraw: takeFish(v, TRIP_FISH),
            }),
            { name: 'restock', when: v => foodN(v) < TRIP_MIN_FISH },
        ),
        walk('to-dragons', { x: 2898, z: 9768 }, v => !below(v) && foodN(v) >= TRIP_MIN_FISH, undefined, {
            tolerance: 5,
        }),
    ],
});
