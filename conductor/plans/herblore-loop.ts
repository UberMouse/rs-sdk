// Herblore 57 -> 99 on chaos druid herbs: kill the Taverley Dungeon druids (loot herbs), clean them at the Falador West bank and
// bank them clean. Once BREW_AT Guam or Irit leaves are banked, a potion leg from the same bank: Eye of newt and Vials bought at
// Jatix (Taverley), filled at the Taverley fountain, Super attack (irit) and Attack potions (guam) made; the other herbs stay
// banked clean (no Iron Man source of their secondaries at volume: wiki/skills/herblore.md).
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import fill from '@conductor/tasks/fill';
import herblore from '@conductor/tasks/herblore';
import shop from '@conductor/tasks/shop';
import travel from '@conductor/tasks/travel';

const druids = { x: 2933, z: 9849, radius: 16 };
const faladorBank = { x: 2947, z: 3367, radius: 6 };
const FOOD = 'Swordfish';
/** Two held, so the pack has 25 slots for herbs (a druid hits for 1-3 and the run regenerates between trips). */
const MIN_FOOD = 2;
/** Banked clean Guam + Irit leaves that start a potion leg (it runs on while the bank holds a batch). */
const BREW_AT = 27;
const BATCH = 9;
/** Free slots with only the food and the coins held: anything less is loot or potions to bank. */
const PACK_FREE = 28 - MIN_FOOD - 1;
/** Vials and Eye of newt per Jatix visit: 26 slots. */
const BUY = 13;
const COINS = 400;
const pairs = [
    { unf: 'irit', secondary: 'Eye of newt' },
    { unf: 'guam', secondary: 'Eye of newt' },
];
/** The phases of the potion leg: while the last run was one of these, the leg goes on below BREW_AT. */
const LEG = ['brew', 'stash', 'fill', 'buy', 'strip', 'batch'];

const food = (v: PlanView) => v.inv(FOOD);
const below = (v: PlanView) => v.z > 9000;
const herbs = (v: PlanView) => v.inv('Herb');
const packFull = (v: PlanView) => v.free <= 1;
const potionHerbs = (v: PlanView) => (v.bank('Guam leaf') ?? 0) + (v.bank('Irit leaf') ?? 0);
const water = (v: PlanView) => v.inv('Vial of water');
const newts = (v: PlanView) => v.inv('Eye of newt');
const leaves = (v: PlanView) => v.inv('Guam leaf') + v.inv('Irit leaf');
const brewable = (v: PlanView) => leaves(v) > 0 && water(v) > 0 && newts(v) > 0;
const brewing = (v: PlanView) =>
    !below(v) &&
    (brewable(v) ||
        potionHerbs(v) >= BREW_AT ||
        (potionHerbs(v) >= BATCH && v.last !== null && LEG.includes(v.last.phase)));
/** Too few Vials of water or Eye of newt banked for the next batch. */
const needs = (v: PlanView) =>
    potionHerbs(v) >= BATCH && ((v.bank('Vial of water') ?? 99) < BATCH || (v.bank('Eye of newt') ?? 99) < BATCH);

export default definePlan({
    name: 'herblore-loop',
    description:
        'Herblore: chaos druid herbs at Taverley, cleaned and banked; Attack and Super attack potions from the leaves',
    until: v => v.level('Herblore') >= 99,
    bankNeeds: [{ item: FOOD, count: MIN_FOOD }],
    needs: [{ item: 'Coins', count: 100 }],
    requires: { 'combat level 60+': v => (v.state.player?.combatLevel ?? 0) >= 60 },
    phases: [
        // The potion leg: only on the surface, with a stock banked or a batch in the pack.
        phase(
            herblore,
            { mode: 'all', pairs },
            { name: 'brew', when: v => brewing(v) && brewable(v), onFail: 'continue' },
        ),
        phase(
            bank,
            { area: faladorBank, depositAllExcept: ['Coins'] },
            {
                name: 'stash',
                when: v => brewing(v) && v.runs('buy') > v.runs('stash') && water(v) > 0 && v.inv('Vial') === 0,
            },
        ),
        phase(
            fill,
            { container: 'Vial', area: { x: 2891, z: 3438, radius: 3 } },
            { name: 'fill', when: v => brewing(v) && v.inv('Vial') > 0 },
        ),
        phase(
            shop,
            {
                npc: 'Jatix',
                at: { x: 2899, z: 3427 },
                buy: [
                    { item: 'Vial', count: BUY, maxUnitPrice: 3 },
                    { item: 'Eye of newt', count: BUY, maxUnitPrice: 5 },
                ],
            },
            {
                name: 'buy',
                when: v => brewing(v) && needs(v) && v.free >= 2 * BUY && v.runs('buy') === v.runs('stash'),
            },
        ),
        phase(
            bank,
            {
                area: faladorBank,
                depositAllExcept: ['Coins'],
                withdraw: [{ item: 'Coins', count: COINS, upTo: true, fillTo: { items: ['Coins'], count: COINS } }],
            },
            {
                name: 'strip',
                when: v => brewing(v) && needs(v) && v.free < 2 * BUY && v.runs('buy') === v.runs('stash'),
            },
        ),
        phase(
            bank,
            {
                area: faladorBank,
                depositAllExcept: ['Coins'],
                withdraw: [
                    { item: 'Irit leaf', count: BATCH, upTo: true },
                    {
                        item: 'Guam leaf',
                        count: BATCH,
                        upTo: true,
                        fillTo: { items: ['Irit leaf', 'Guam leaf'], count: BATCH },
                    },
                    { item: 'Vial of water', count: BATCH, upTo: true },
                    { item: 'Eye of newt', count: BATCH, upTo: true },
                ],
            },
            {
                name: 'batch',
                when: v => brewing(v) && !needs(v) && !brewable(v) && v.inv('Vial') === 0,
            },
        ),
        // The herb leg.
        phase(
            combat,
            {
                target: 'Chaos druid',
                skill: 'Strength',
                allowMaxed: true,
                food: [FOOD],
                eatBelow: 0.5,
                area: druids,
                loot: ['Herb'],
                onFull: 'stop',
            },
            { name: 'fight', when: v => below(v) && food(v) >= MIN_FOOD && !packFull(v) },
        ),
        phase(
            travel,
            { to: { x: faladorBank.x, z: faladorBank.z }, tolerance: 4 },
            { name: 'to-bank', when: v => below(v) && (packFull(v) || food(v) < MIN_FOOD) },
        ),
        phase(
            herblore,
            { mode: 'clean' },
            {
                name: 'clean',
                when: v => !below(v) && herbs(v) > 0 && v.last?.phase !== 'clean',
                onFail: 'continue',
            },
        ),
        phase(
            bank,
            {
                area: faladorBank,
                depositAllExcept: ['Coins', FOOD],
                withdraw: [{ item: FOOD, count: MIN_FOOD, upTo: true, fillTo: { items: [FOOD], count: MIN_FOOD } }],
            },
            {
                name: 'bank',
                when: v =>
                    !below(v) &&
                    (v.free < PACK_FREE - Math.max(0, food(v) - MIN_FOOD) ||
                        food(v) < MIN_FOOD ||
                        v.runs('bank') === 0),
            },
        ),
        phase(
            travel,
            { to: { x: druids.x, z: druids.z }, tolerance: 6 },
            { name: 'to-druids', when: v => !below(v) && food(v) >= MIN_FOOD },
        ),
    ],
});
