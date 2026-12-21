// Prayer on Taverley Dungeon baby blue dragons: combat buries the Babydragon bones, bank food at Falador West, defend against Lesser demons at the Dusty-key gate.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { bankAt, flee, upTo, walk } from '@conductor/plans/lib/phases';
import { foodCount, inCombat, px, pz } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const food = ['Swordfish', 'Tuna', 'Lobster', 'Salmon'];
const foodN = (v: PlanView) => foodCount(v, food);
const below = (v: PlanView) => pz(v) > 9000;
// the gate approach: outside the baby-dragon room, near the Dusty-key gate (2924,9803)
const nearGate = (v: PlanView) => px(v) > 2908 && pz(v) > 9780;
// The best melee kit the account holds (no negative melee bonus on any piece): Dragon longsword (Slash +69, Strength +71), Mithril body and legs, Elemental shield.
const gear = {
    weapon: 'Dragon longsword',
    shield: 'Elemental shield',
    wear: ['Mithril platebody', 'Mithril platelegs'],
};
// Protect from Melee and Ultimate Strength flicked together (2 prayers, the most combat flicks without a late third): the protection
// stops the Lesser demons' hits, the babies cost nothing, and the flick keeps both from draining points.
const flick = { prayers: ['Protect from Melee', 'Ultimate Strength'], flick: 'Protect from Melee' as const };

export default definePlan({
    name: 'prayer-99',
    method: 'baby-blue-dragons-taverley',
    rateSkill: 'Prayer',
    description: 'Prayer from baby blue dragon bones in Taverley Dungeon, food from Falador West',
    kit: [
        { item: 'Dragon longsword' },
        { item: 'Mithril platebody' },
        { item: 'Mithril platelegs' },
        { item: 'Elemental shield' },
    ],
    until: v => v.level('Prayer') >= 99,
    requires: {
        'Prayer 43+ (Protect from Melee)': v => v.level('Prayer') >= 43,
        'Attack 60+ (Dragon longsword)': v => v.level('Attack') >= 60,
        'Dusty key': v => v.inv('Dusty key') > 0 || !below(v),
    },
    phases: [
        phase(
            combat,
            {
                target: 'Lesser demon',
                skill: 'Strength',
                allowMaxed: true,
                ...gear,
                ...flick,
                food,
                eatBelow: 0.5,
                area: { x: 2926, z: 9800, radius: 12 },
                maxLevelGap: 40,
            },
            {
                name: 'defend',
                when: v => below(v) && inCombat(v) && nearGate(v),
                until: v => !inCombat(v),
                onFail: 'continue',
                maxFails: 8,
            },
        ),
        phase(
            combat,
            {
                target: 'Baby blue dragon',
                skill: 'Strength',
                allowMaxed: true,
                ...gear,
                ...flick,
                food,
                eatBelow: 0.5,
                buryBones: true,
                area: { x: 2898, z: 9766, radius: 13 },
                respawnWaitTicks: 150,
                maxLevelGap: 60,
            },
            {
                name: 'fight-strength',
                until: v => v.level('Prayer') >= 99,
                when: v => v.level('Prayer') < 99 && below(v) && foodN(v) >= 3 && v.inv('Dusty key') > 0,
                onFail: 'continue',
                maxFails: 6,
            },
        ),
        flee('leave', { x: 2947, z: 3370 }, v => below(v) && foodN(v) < 3, { maxFails: 4 }, { tolerance: 3 }),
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
