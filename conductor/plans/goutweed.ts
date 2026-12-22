// Herbs by stealing goutweed: fill the pack in the Troll Stronghold storeroom, Falador Teleport, swap it all at Sanfew
// for druid-table herbs, bank them and restock, Trollheim Teleport back. Open-ended: run it with --until. Measured
// 2026-12-22 local: about 40 ticks a herb, against 78-87 killing chaos druids.
// Needs: Eadgar's Ruse done, Magic 61, Hitpoints 85, Defence 85, a Staff of air (worn), and per trip 3 Law, 1 Water and
// 2 Fire runes from the bank, and fish healing 10 or more: at least 9 held or banked (lib/food.ts), of which a trip takes
// 84 HP (9 Tuna, 6 Swordfish). The HP and Defence levels are for the walk in, which crosses the Troll Generals' room: the only survival profile learnings/hazards.md shows for it, itself in rune armour. An unarmoured
// crossing is unproven at those levels (15 run-throughs at combat 126 / 99 HP, no General targeting the bot).
// It banks the herbs and does not brew them, so it names no training method.
import { isAttacked } from '@conductor/lib/interrupts';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { fishForHp, packFish, packHp, takeFish } from '@conductor/lib/food';
import {
    GOUTWEED_EATEN as EATEN,
    GOUTWEED_FOOD_NEED,
    GOUTWEED_MIN_HEAL,
    GOUTWEED_TRIP_HP as TRIP_HP,
} from '@conductor/plans/lib/ironman';
import { lvl, px, pz } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import goutweed, { inRoom, LANDING } from '@conductor/tasks/goutweed';
import items from '@conductor/tasks/items';
import talk from '@conductor/tasks/talk';
import teleport from '@conductor/tasks/teleport';
import travel from '@conductor/tasks/travel';

// Food eaten frees its slot for goutweed, and the strongest fish is taken first. A Troll General hits up to about 38 and
// each eat costs 3 ticks: no Salmon or Trout for the walk past them.
/** A trip's casts: Falador Teleport takes 1 law and 1 water, Trollheim Teleport 2 law and 2 fire. */
const RUNES = { 'Law rune': 3, 'Water rune': 1, 'Fire rune': 2 } as const;
const RUNE_STOCK = 30;

const inStoreroom = (v: PlanView) => inRoom(lvl(v), px(v), pz(v));
/** Trollheim's surface, or inside the Troll Stronghold (z offset by 6400). Other underground areas are not north. */
export const north = (v: PlanView) =>
    (px(v) >= 2815 && px(v) <= 2940 && pz(v) >= 3600 && pz(v) <= 3999) ||
    (px(v) >= 2819 && px(v) <= 2872 && pz(v) >= 10047 && pz(v) <= 10112);
const stocked = (v: PlanView) =>
    Object.entries(RUNES).every(([rune, n]) => v.inv(rune) >= n) && packHp(v, EATEN) >= TRIP_HP && v.inv('Herb') === 0;
const holding = (v: PlanView) => v.inv('Goutweed') > 0;

export default definePlan({
    name: 'goutweed',
    description:
        'Herbs from Troll Stronghold goutweed: steal a pack of it, swap it at Sanfew for herbs, bank, teleport back.',
    requires: {
        "Eadgar's Ruse done": v => v.questDone('eadgar'),
        'Magic 61': v => v.level('Magic') >= 61,
        'Hitpoints 85': v => v.level('Hitpoints') >= 85,
        'Defence 85': v => v.level('Defence') >= 85,
    },
    phases: [
        // Out of the storeroom with a full pack, or out of food; also from anywhere else up north holding goutweed, or
        // with no food left (a walk in gone wrong).
        phase(
            teleport,
            { spell: 'falador' },
            {
                name: 'leave',
                when: v =>
                    inStoreroom(v)
                        ? v.full || v.last?.code === 'low-hp'
                        : north(v) && (holding(v) || packFish(v, EATEN) === 0),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        phase(goutweed, {}, { name: 'steal', when: inStoreroom, onFail: 'retry', maxFails: 3 }),
        phase(
            talk,
            { npc: '^Sanfew$', at: { x: 2897, z: 3426, level: 1, tolerance: 2 }, choices: ['goutweed'] },
            { name: 'exchange', when: holding, onFail: 'retry', maxFails: 3 },
        ),
        phase(items, { equip: ['^Staff of air$'] }, { name: 'staff', when: v => v.inv('Staff of air') > 0 }),
        phase(
            bank,
            v => ({
                depositAllExcept: [...Object.keys(RUNES), 'Coins'],
                withdraw: [
                    ...Object.keys(RUNES).map(rune => ({
                        item: rune,
                        count: RUNE_STOCK,
                        upTo: true,
                        fillTo: { items: [rune], count: RUNE_STOCK },
                    })),
                    ...takeFish(v, fishForHp(v, TRIP_HP, GOUTWEED_MIN_HEAL), { minHeal: GOUTWEED_MIN_HEAL }),
                ],
            }),
            // Once: a bank short of runes or food fails the plan (no phase applies) instead of looping here.
            {
                name: 'restock',
                keeps: [...Object.keys(RUNES), 'Coins'],
                when: v => !north(v) && !stocked(v) && v.last?.phase !== 'restock',
            },
        ),
        phase(
            teleport,
            { spell: 'trollheim' },
            { name: 'to-trollheim', when: v => stocked(v) && !north(v), onFail: 'retry', maxFails: 3 },
        ),
        phase(
            travel,
            { to: { ...LANDING, level: 0 }, tolerance: 2, flee: true },
            {
                name: 'walk-in',
                when: v => north(v) && !inStoreroom(v),
                // Out of food the walk ends and `leave` casts. Not under attack: a run ended done in a fight stands
                // there until it settles (lib/engine.ts), so the walk goes on until the attacker is left behind.
                until: v => packFish(v, EATEN) === 0 && !isAttacked(v.state),
                onFail: 'retry',
                maxFails: 4,
            },
        ),
    ],
    // Air runes are not carried: the worn staff stands in for them.
    kit: [{ item: 'Staff of air' }],
    bankNeeds: [...Object.entries(RUNES).map(([item, count]) => ({ item, count })), GOUTWEED_FOOD_NEED],
});
