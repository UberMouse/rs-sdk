// Magic 66 via Wind Blast on the Edgeville Dungeon giants: Varrock East bank (coins, food), Zaff (Staff of air + Staff
// of fire), Aubury (mind and death runes), walk to Edgeville and down, cast with the worn Staff of air; restock at
// Edgeville. Below Magic 41 (Wind Blast) it casts Wind Strike at the same giants, so the plan starts from Magic 1.
// The staves are bought first: they are the fixed cost, and the shop's rune prices climb as its stock runs down.
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { combatAtLeast, definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { COMBAT_SPELLS } from '@conductor/lib/spells';
import { bankAt, buy, F, flee, itemOp, one, upTo, walk } from '@conductor/plans/lib/phases';
import { foodCount, nearSpot, pz, wears } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const giants = { x: 3107, z: 9834, radius: 12 };
const eastBank = place('bank:varrock-east-bank').area(3);
const edgeBank = { x: 3094, z: 3492, radius: 3 };
const food = ['Salmon', 'Trout', 'Tuna', 'Swordfish'];
const PROTECT = 'Protect from Melee' as const;
const PROTECT_LEVEL = 43;
const MIN_FOOD = 4;
// A combat phase ends at this much food, so some is left for the walk out.
const LEAVE_FOOD = 1;
// A part fill fails the task, and the next selection skips a failed `continue` phase: one that leaves too few runes
// to cast usually ends the plan at once. This only bounds part fills spread over turns (enough to cast, short later).
const RUNE_FAILS = 10;
// The combat task fails after CASTS_PER_TARGET_LIMIT casts at one target, which splashes on a level-28 giant reach at
// low Magic in metal armour: the phase is run again, not skipped (skipped, no other phase applies and the plan ends).
const COMBAT_FAILS = 5;
const MIN_DEATH = 5;
// 41 to 66 has used at most 103 Death runes (logged runs).
const DEATH = 120;
const BLAST_LEVEL = COMBAT_SPELLS['Wind Blast'].level;
const MIN_MIND = 5;
// 1 to 41 took 93 casts in the one measured run.
const MIND = 150;
// A full-stock shop asks about 9,400: two staves 3,000, 150 Mind runes 715, 120 Death runes 5,700. The rest covers a
// stock other players have run down. They are drawn once (bank-east runs once), so a badly run-down shop can end the
// plan short of 66.
export const MAGIC_COINS = 12_000;
const foodN = (v: PlanView) => foodCount(v, food);
const GOAL = 66;
const trained = (v: PlanView) => v.level('Magic') >= GOAL;
// Salmon first; a bank short of it makes the 16 up in Tuna, then Swordfish, and Trout last: Death Plateau's Tenzing
// takes ten cooked Trout, which the fresh Iron Man has no later way to get.
const fish = [
    upTo('Salmon', 8),
    { ...upTo('Tuna', 16), fillTo: { items: food, count: 16 } },
    { ...upTo('Swordfish', 16), fillTo: { items: food, count: 16 } },
    { ...upTo('Trout', 16), fillTo: { items: food, count: 16 } },
];
const hasStaff = (v: PlanView) => v.inv('Staff of air') > 0 || wears(v, /^staff of air$/i);
const below = (v: PlanView) => pz(v) > 9000;
const farFromEast = (v: PlanView) => !nearSpot(v, eastBank, 25);
const striking = (v: PlanView) => v.level('Magic') < BLAST_LEVEL;
const hasRunes = (v: PlanView) => (striking(v) ? v.inv('Mind rune') >= MIN_MIND : v.inv('Death rune') >= MIN_DEATH);
const ready = (v: PlanView) => hasStaff(v) && hasRunes(v);
/** 2 in 128 a giant: kept for the Runecraft loop, which then skips the Guards (plans/body-talisman.ts). */
const LOOT = ['Body talisman'];
const fighting = {
    target: 'Hill giant',
    skill: 'Magic',
    weapon: 'Staff of air',
    food,
    eatBelow: 0.5,
    buryBones: true,
    loot: LOOT,
    area: giants,
} as const;
/**
 * From Prayer 43 the giants' blows are all turned (they only hit in melee), flicked at no points: an account with the
 * opening's Defence 1 and 32 Hitpoints otherwise runs out of food and walks out to restock.
 */
const protect = (v: PlanView) =>
    // combat refuses a prayer with no points left, though the flick spends none
    v.level('Prayer') >= PROTECT_LEVEL && v.state.prayers.prayerPoints > 0
        ? { prayers: [PROTECT], flick: PROTECT }
        : ({} as const);
const canCast = (v: PlanView) =>
    !trained(v) && ready(v) && v.inv('Staff of air') === 0 && foodN(v) >= MIN_FOOD && below(v);
const lowFood = (v: PlanView) => foodN(v) <= LEAVE_FOOD;

export default definePlan({
    name: 'magic-blast-giants',
    description:
        'Magic 66 from 1: Wind Strike, then Wind Blast from 41, with a Staff of air on the Edgeville Dungeon giants; buys staves and runes in Varrock',
    // The combat task refuses the level-28 giants below combat 23.
    requires: combatAtLeast(23),
    bankNeeds: [
        { item: 'Coins', count: MAGIC_COINS },
        { item: /^(salmon|trout|tuna|swordfish)$/i, count: MIN_FOOD, label: 'Salmon, Trout, Tuna or Swordfish' },
    ],
    // With the staff held part of the coins is spent: a restart buys what it can with the rest.
    needsUnless: hasStaff,
    // Not met among the giants: a run that ended there would leave the bot standing in the fight.
    until: v => trained(v) && !below(v),
    phases: [
        // Wielded on the surface: the giants attack a low-level bot on arrival and `interact` refuses in combat.
        itemOp('wield-staff', '^Staff of air$', '^wield', v => v.inv('Staff of air') > 0 && v.free >= 1),
        phase(combat, (v: PlanView) => ({ ...fighting, ...protect(v), spell: 'Wind Strike' as const }), {
            name: 'strike',
            when: v => striking(v) && canCast(v),
            until: v => !striking(v) || lowFood(v),
            onFail: 'retry',
            maxFails: COMBAT_FAILS,
        }),
        phase(combat, (v: PlanView) => ({ ...fighting, ...protect(v), spell: 'Wind Blast' as const }), {
            name: 'cast',
            when: v => !striking(v) && canCast(v),
            until: v => trained(v) || lowFood(v),
            onFail: 'retry',
            maxFails: COMBAT_FAILS,
        }),
        // The giants attack on sight and only a fleeing travel starts in combat: with too little food or runes to fight
        // on, get out before a bank or shop phase is chosen among them. Retried: skipped, one of those would be.
        flee(
            'leave-giants',
            { x: edgeBank.x, z: edgeBank.z, level: 0 },
            v => below(v) && (trained(v) || foodN(v) < MIN_FOOD || !ready(v)),
            { onFail: 'retry', maxFails: 3 },
        ),
        bankAt(
            'restock',
            edgeBank,
            { keep: ['Coins', 'Mind rune', 'Death rune', 'Staff of air', ...TELEPORT_KIT], take: fish },
            v => ready(v) && (foodN(v) < MIN_FOOD || (v.inv('Staff of air') > 0 && v.free < 1)),
        ),
        buy(
            'zaff',
            'Zaff',
            { x: 3203, z: 3433 },
            one('Staff of air', 'Staff of fire'),
            v => v.runs('bank-east') > 0 && !hasStaff(v),
        ),
        buy(
            'aubury-mind',
            'Aubury',
            { x: 3253, z: 3402 },
            [{ item: 'Mind rune', count: MIND }],
            v => v.runs('bank-east') > 0 && striking(v) && v.inv('Mind rune') < MIN_MIND,
            F(RUNE_FAILS),
        ),
        // Below 41 bought ahead, once, while still in Varrock: that saves a second trip from the dungeon. A shop that
        // fills only part of the order fails the task, not the plan: the cast goes on with what arrived, and with no
        // runes or coins left no other phase applies, so the plan ends naming this failure.
        buy(
            'aubury-death',
            'Aubury',
            { x: 3253, z: 3402 },
            [{ item: 'Death rune', count: DEATH }],
            v =>
                v.runs('bank-east') > 0 &&
                v.inv('Death rune') < MIN_DEATH &&
                (!striking(v) || (v.runs('aubury-death') === 0 && !below(v))),
            F(RUNE_FAILS),
        ),
        walk('to-giants', { x: 3107, z: 9834 }, v => ready(v) && foodN(v) >= MIN_FOOD && !below(v), undefined, {
            tolerance: 6,
            waypoints: [
                { x: 3200, z: 3430 },
                { x: 3100, z: 3440 },
            ],
        }),
        bankAt(
            'bank-east',
            eastBank,
            {
                keep: ['Coins', 'Mind rune', 'Death rune', 'Staff of air', 'Staff of fire', ...TELEPORT_KIT],
                take: [upTo('Coins', MAGIC_COINS), ...fish],
            },
            v => v.runs('bank-east') === 0 && !farFromEast(v),
        ),
        walk('to-varrock', { x: 3254, z: 3418 }, v => v.runs('bank-east') === 0 && farFromEast(v), undefined, {
            tolerance: 3,
            waypoints: [
                { x: 3253, z: 3290 },
                { x: 3260, z: 3335 },
                { x: 3260, z: 3400 },
            ],
        }),
    ],
});
