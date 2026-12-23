// Ranged 1 -> 40 on Lumbridge chickens (Shortbow and Iron arrows); ranged-dragons takes over from there. fletch-arrows
// buys both at Hickton's and buy-dragon-dagger brings them; banked ones are fetched, and Lowe's sells them when there are none.
import { definePlan, phase } from '@conductor/lib/plan';
import { FOODS } from '@conductor/lib/food';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import shop from '@conductor/tasks/shop';
import type { PlanView } from '@conductor/lib/plan';
import { IRON_ARROW, STARTER_BOW } from '@conductor/plans/lib/named';

const chickens = { x: 3231, z: 3295, radius: 8 };
const food: string[] = [...FOODS];
const MIN_ARROWS = 30;
/**
 * Iron arrows for the chickens and the 150 the ghasts want below Ranged 50 (plans/ghast-arrows.ts). The chickens take 65 of them
 * alone and 124 when none can be picked up again (c6fresh2's shots). 2,097 coins at Hickton's full shelf; 250 were 1,564.
 */
export const STARTER_ARROWS = 300;

const arrows = (v: PlanView): number => v.held(IRON_ARROW);
const hasBow = (v: PlanView): boolean => v.held(STARTER_BOW) > 0;
const starterBanked = (v: PlanView): boolean =>
    (v.bank(STARTER_BOW) ?? 0) > 0 && (v.bank(IRON_ARROW) ?? 0) >= MIN_ARROWS && v.runs('fetch') === 0;

/** A lot of 150 arrows. With less held, what the bank has is fetched before Lowe is asked: he sells nothing for none. */
const LOT_COINS = 500;
const fewArrows = (v: PlanView): boolean => hasBow(v) && arrows(v) < MIN_ARROWS;
const coinsBanked = (v: PlanView): boolean => v.inv('Coins') < LOT_COINS && (v.bank('Coins') ?? 0) > 0;

/** Ticks for the least worth going with, 30 arrows, to come back to an empty shelf. */
const ARROW_PATIENCE = 500;

export default definePlan({
    name: 'ranged-prep',
    description: "Ranged 1 -> 40 on Lumbridge chickens with a Shortbow and Iron arrows from Lowe's",
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    // Lowe's sells the Shortbow (50 gp) and 150 Iron arrows a lot (about 500 gp): the figure covers a second lot and more.
    bankNeeds: [{ item: 'Coins', count: 3050 }],
    needsUnless: v => (hasBow(v) && arrows(v) >= MIN_ARROWS) || starterBanked(v),
    until: v => v.level('Ranged') >= 40,
    phases: [
        phase(
            combat,
            {
                target: 'Chicken',
                skill: 'Ranged',
                weapon: STARTER_BOW,
                ammo: IRON_ARROW,
                area: chickens,
                food,
                loot: [IRON_ARROW],
            },
            {
                name: 'ranged',
                when: v => v.level('Ranged') < 40 && hasBow(v) && arrows(v) >= MIN_ARROWS,
                until: v => v.level('Ranged') >= 40,
            },
        ),
        bankAt(
            'fetch',
            undefined,
            {
                keep: ['Dusty key', 'Coins', ...FOODS],
                take: [upTo(STARTER_BOW, 1), upTo(IRON_ARROW, STARTER_ARROWS)],
            },
            v => v.level('Ranged') < 40 && !hasBow(v) && starterBanked(v),
        ),
        phase(
            shop,
            {
                npc: 'Lowe',
                at: { x: 3232, z: 3423 },
                buy: [{ item: IRON_ARROW, count: 150, minCount: 30, maxUnitPrice: 40 }],
                patience: ARROW_PATIENCE,
            },
            {
                name: 'more-arrows',
                when: v =>
                    v.level('Ranged') < 40 && fewArrows(v) && v.inv('Coins') > 0 && !coinsBanked(v) && v.free >= 3,
            },
        ),
        phase(
            shop,
            {
                npc: 'Lowe',
                at: { x: 3232, z: 3423 },
                buy: [
                    { item: STARTER_BOW, count: 1, maxUnitPrice: 150 },
                    { item: IRON_ARROW, count: 150, minCount: 30, maxUnitPrice: 40 },
                ],
                patience: ARROW_PATIENCE,
            },
            {
                name: 'starter',
                obtains: [STARTER_BOW, IRON_ARROW],
                when: v =>
                    v.level('Ranged') < 40 && !hasBow(v) && !starterBanked(v) && v.inv('Coins') >= 3100 && v.free >= 3,
            },
        ),
        phase(
            bank,
            {
                area: { x: 3254, z: 3420, radius: 3 },
                depositAllExcept: ['Dusty key', 'Coins', ...FOODS, STARTER_BOW, IRON_ARROW],
            },
            {
                name: 'tidy',
                when: v => v.level('Ranged') < 40 && v.free < 3 && arrows(v) < MIN_ARROWS && v.inv('Coins') >= 3100,
            },
        ),
        phase(
            bank,
            { area: { x: 3254, z: 3420, radius: 3 }, withdraw: [upTo('Coins', 22_000)] },
            {
                name: 'coins',
                when: v =>
                    v.level('Ranged') < 40 &&
                    (fewArrows(v) ? coinsBanked(v) : !hasBow(v) && !starterBanked(v) && v.inv('Coins') < 3100),
                onFail: 'continue',
                maxFails: 2,
            },
        ),
    ],
});
