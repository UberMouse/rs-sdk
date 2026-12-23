// Prayer on Taverley Dungeon baby blue dragons: combat buries the Babydragon bones, bank food at Falador West, defend against Lesser demons at the Dusty-key gate.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { bankAt, F, flee, upTo, walk } from '@conductor/plans/lib/phases';
import { foodCount, inCombat, px, pz } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const food = ['Swordfish', 'Tuna', 'Lobster', 'Salmon'];
const foodN = (v: PlanView) => foodCount(v, food);
const below = (v: PlanView) => pz(v) > 9000;
// the gate approach: outside the baby-dragon room, near the Dusty-key gate (2924,9803)
const nearGate = (v: PlanView) => px(v) > 2908 && pz(v) > 9780;
// The three dragon phases differ only in the trained skill (and Strength's allowMaxed).
const dragons = (skill: 'Attack' | 'Defence' | 'Strength') => ({
    target: 'Baby blue dragon',
    skill,
    ...(skill === 'Strength' && { allowMaxed: true }),
    food,
    eatBelow: 0.5,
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
    requires: { 'Dusty key': v => v.inv('Dusty key') > 0 || !below(v) },
    phases: [
        phase(
            combat,
            {
                target: 'Lesser demon',
                skill: 'Strength',
                food,
                eatBelow: 0.5,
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
            when: v => v.level('Attack') < 99 && below(v) && foodN(v) >= 3 && v.inv('Dusty key') > 0,
            ...F(6),
        }),
        phase(combat, dragons('Defence'), {
            name: 'fight-defence',
            when: v =>
                v.level('Attack') >= 99 &&
                v.level('Defence') < 99 &&
                below(v) &&
                foodN(v) >= 3 &&
                v.inv('Dusty key') > 0,
            ...F(6),
        }),
        phase(combat, dragons('Strength'), {
            name: 'fight-strength',
            when: v =>
                v.level('Attack') >= 99 &&
                v.level('Defence') >= 99 &&
                below(v) &&
                foodN(v) >= 3 &&
                v.inv('Dusty key') > 0,
            ...F(6),
        }),
        flee(
            'leave',
            { x: 2947, z: 3370 },
            v => below(v) && foodN(v) < 3,
            { onFail: 'retry', maxFails: 4 },
            { tolerance: 3 },
        ),
        bankAt(
            'restock',
            { x: 2947, z: 3367, radius: 6 },
            {
                keep: ['Dusty key', 'Coins'],
                take: [upTo('Swordfish', 8), upTo('Lobster', 8), upTo('Tuna', 6), upTo('Salmon', 4)],
            },
            v => foodN(v) < 3,
        ),
        walk('to-dragons', { x: 2898, z: 9768 }, v => !below(v) && foodN(v) >= 3, undefined, { tolerance: 5 }),
    ],
});
