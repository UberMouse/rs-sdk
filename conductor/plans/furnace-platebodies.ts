// Smithing to 99 without a Nature rune: iron mined south of East Ardougne, each ore used on the furnace there (half are
// lost), the bars banked, and forged into platebodies at Yanille once there are enough for the level.
//
// The route's way to end when the Magic Guild's shelf stays empty (routes/ironman-9-runecraft.ts). Every phase reads the
// pack, the bank and the position, so a restart goes on from wherever the bot stands.
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { toKeep } from '@conductor/lib/intents';
import { place } from '@conductor/lib/places';
import { INVENTORY_SLOTS } from '@conductor/lib/util';
import { GOOD_PICK } from '@conductor/plans/buy-pickaxe';
import { barsShort, platesLeft, xpOf } from '@conductor/plans/lib/ironman';
import { upTo, walk, wear } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import mining from '@conductor/tasks/mining';
import shop from '@conductor/tasks/shop';
import smithing from '@conductor/tasks/smithing';

const PICK = GOOD_PICK;
const ADAMANT = 'Adamant pickaxe';
const HAMMER = 'Hammer';
const ORE = 'Iron ore';
const BAR = 'Iron bar';

/** Six iron rocks round one tile, 38 ticks from the furnace (Port Khazard's nine are 85). */
const mine = { x: 2604, z: 3235, radius: 6 };
const furnace = { x: 2601, z: 3310, radius: 3, level: 0 };
const southBank = { ...place('bank:ardougne-south-bank').area(3), level: 0 };
const yanilleBank = { ...place('bank:yanille-bank').area(3), level: 0 };
const anvil = place('anvil:yanille', { near: { x: 2613, z: 3080 } }).area(4);

const BARS_PER_PLATE = 5;
/** Bars an anvil trip takes: one batch of the anvil's Make 5. */
const TRIP_BARS = 25;

const smelting = (v: PlanView) => barsShort(v) > 0;
const forging = (v: PlanView) => v.level('Smithing') < 99 && !smelting(v);
const hasPick = (v: PlanView) => v.held(PICK) > 0;
/** Either pickaxe. An account made for Smithing has Attack 1 and mines with it from the pack, one ore less a trip. */
const wields = (v: PlanView) => v.level('Attack') >= 40;
/** Ore a trip brings: two for a bar, all the pack holds. */
const load = (v: PlanView) => Math.min(INVENTORY_SLOTS - v.inv(BAR) - v.inv(PICK), 2 * barsShort(v));
const atMine = (v: PlanView) => nearSpot(v, mine, 10);
/** Not the gems the rocks give: they go in with the bars. */
const cluttered = (v: PlanView) =>
    v.state.inventory.some(i => ![ORE, BAR].includes(i.name) && i.name !== toKeep(PICK, v) && !/^uncut /i.test(i.name));
/** Lost to a death, and in no bank: bought again at the general store on the way to Yanille. */
const noHammer = (v: PlanView) => v.inv(HAMMER) === 0 && v.bank(HAMMER) === 0;
const HAMMER_COINS = 10;
/** What the leg must hold to be able to forge. */
export const hammerCoins = (v: PlanView) => (noHammer(v) ? HAMMER_COINS : 0);
const KHAZARD_STORE = { x: 2655, z: 3152, level: 0 };

export default definePlan({
    name: 'furnace-platebodies',
    method: 'iron-ardougne-furnace-platebody',
    description:
        'Smithing 99 with no Nature rune: iron from south of East Ardougne smelted at its furnace, platebodies at Yanille',
    until: v => v.level('Smithing') >= 99,
    progress: v => `${xpOf(v, 'Smithing')}|${xpOf(v, 'Mining')}`,
    requires: {
        ...levelAtLeast('Smithing', 33),
        // a fresh account comes here at 39 when the Magic Guild had no rune
        'Mining 41+, or 31+ with an Adamant pickaxe': v =>
            v.level('Mining') >= 41 || (v.level('Mining') >= 31 && v.held(ADAMANT) + (v.bank(ADAMANT) ?? 0) > 0),
        'a Rune or Adamant pickaxe held or banked': v => v.held(PICK) > 0 || v.bank(PICK) !== 0,
    },
    phases: [
        wear('wield-pickaxe', [PICK], v => v.inv(PICK) > 0 && wields(v)),
        phase(
            bank,
            { area: southBank, depositAllExcept: [PICK, ORE], withdraw: [PICK] },
            { name: 'kit', when: v => smelting(v) && (!hasPick(v) || cluttered(v)) },
        ),
        phase(
            smithing,
            { mode: 'smelt', bar: 'iron', feed: 'ore', area: furnace },
            { name: 'smelt', when: v => smelting(v) && v.inv(ORE) > 0 && nearSpot(v, furnace, 6) },
        ),
        walk(
            'to-furnace',
            { x: 2600, z: 3310 },
            v => smelting(v) && v.inv(ORE) > 0 && (!atMine(v) || v.full || v.inv(ORE) >= load(v)),
            undefined,
            { tolerance: 1 },
        ),
        phase(
            bank,
            { area: southBank, depositAllExcept: [PICK] },
            { name: 'bank-bars', when: v => smelting(v) && v.inv(BAR) > 0 && v.inv(ORE) === 0 },
        ),
        walk('to-mine', { x: 2604, z: 3235 }, v => smelting(v) && !atMine(v), undefined, { tolerance: 2 }),
        phase(
            mining,
            v => ({ rock: 'iron' as const, onFull: 'stop' as const, area: mine, count: load(v) - v.inv(ORE) }),
            {
                name: 'mine',
                when: v => smelting(v) && v.inv(ORE) < load(v),
            },
        ),
        phase(
            bank,
            { area: southBank, depositAllExcept: [BAR], withdraw: [upTo('Coins', HAMMER_COINS)] },
            {
                name: 'hammer-coins',
                when: v => forging(v) && noHammer(v) && v.coins < HAMMER_COINS && v.bank('Coins') !== 0,
            },
        ),
        phase(
            shop,
            { npc: 'Shop keeper', at: KHAZARD_STORE, buy: [{ item: HAMMER, count: 1, maxUnitPrice: HAMMER_COINS }] },
            { name: 'buy-hammer', when: v => forging(v) && noHammer(v) },
        ),
        phase(
            bank,
            v => ({
                area: yanilleBank,
                depositAllExcept: [HAMMER, BAR],
                withdraw: [
                    ...(v.inv(HAMMER) > 0 ? [] : [upTo(HAMMER, 1)]),
                    upTo(BAR, Math.min(TRIP_BARS, platesLeft(v) * BARS_PER_PLATE) - v.inv(BAR)),
                ],
            }),
            {
                name: 'load-bars',
                obtains: [HAMMER, BAR],
                when: v => forging(v) && (v.inv(HAMMER) === 0 || v.inv(BAR) < BARS_PER_PLATE),
            },
        ),
        phase(
            smithing,
            { mode: 'smith', bar: 'iron', product: 'platebody', quantity: 5, area: anvil },
            {
                name: 'smith',
                when: v => forging(v) && v.inv(HAMMER) > 0 && v.inv(BAR) >= BARS_PER_PLATE && nearSpot(v, anvil, 6),
            },
        ),
        walk('to-anvil', { x: 2613, z: 3081 }, v => forging(v) && v.inv(BAR) >= BARS_PER_PLATE, undefined, {
            tolerance: 2,
        }),
    ],
});
