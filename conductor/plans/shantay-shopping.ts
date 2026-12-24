// One trip to Shantay for what later legs of the Iron Man route went there, or farther, to fetch: the Kalphite tasks'
// Shantay passes, Lost City's Knife, a Hammer, and the Bronze bars that make Smithing 15 at the Varrock anvil on the way
// back. Only a short cut: what Shantay has is taken, and Knight's Sword's prep mines and smelts the rest of the way to 15.
// What is owned already is not bought.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { xpForLevel } from '@conductor/lib/xp';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { EMPTY_SHELF, owned, ROPES as PASSES, xpOf } from '@conductor/plans/lib/ironman';
import { buy, F, one, SCARCE, topUp } from '@conductor/plans/lib/phases';
import { MOULD, SICKLE } from '@conductor/plans/silver-bar';
import { begun } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import { shopping } from '@conductor/plans/lib/shelves';
import smithing from '@conductor/tasks/smithing';

const BAR = 'Bronze bar';
/** Knight's Sword's Iron bars ask it. */
const SMITHING = 15;
const XP_PER_BAR = 312.5;
/** Base costs in Shantay's shop. */
const COST: Record<string, number> = { 'Shantay pass': 5, Knife: 6, Hammer: 1, [BAR]: 8 };
/** The Sickle mould and an Al Kharid toll or two. */
const SPARE = 80;

/** Bars to forge until Smithing 15: 6 from none, of the 10 Shantay stocks. */
const barsLeft = (v: PlanView) => Math.max(0, Math.ceil((xpForLevel(SMITHING) - xpOf(v, 'Smithing')) / XP_PER_BAR));
const short = (v: PlanView) =>
    [
        // one is enough for Slayer to start on, and slayer-supplies sees to that one
        { item: 'Shantay pass', count: PASSES - owned(v, 'Shantay pass'), minCount: 0 },
        { item: 'Knife', count: 1 - owned(v, 'Knife') },
        // a banked Hammer is no use at the anvil, and costs 1 gp
        { item: 'Hammer', count: 1 - (barsLeft(v) > 0 ? v.inv('Hammer') : owned(v, 'Hammer')) },
        // asked for once, taking what there is: six are back in 3,000 ticks, more than they save
        { item: BAR, count: v.inv(BAR) > 0 ? 0 : barsLeft(v), minCount: 0 },
    ].filter(b => b.count > 0);
const visited = (v: PlanView) => v.timesDone('buy') > 0;
/** What is still asked for: the passes once, taking what there is. */
const asked = (v: PlanView) => short(v).filter(b => b.item !== 'Shantay pass' || !visited(v));
/** Nature Spirit's sickle: cast at Ardougne beside the bar's shop (plans/silver-bar.ts), so nobody comes back for the mould. */
const mouldWanted = (v: PlanView) => !begun(v, 'druidspirit') && owned(v, MOULD) + owned(v, SICKLE) === 0;
/** What the shopping still costs at an emptied shelf (about 200 at a full one). */
export const shantayCoins = (v: PlanView) =>
    short(v).reduce((sum, b) => sum + EMPTY_SHELF * COST[b.item]! * b.count, SPARE);
/** Slots the shopping takes: the passes stack. */
const room = (v: PlanView) => barsLeft(v) + 4;
/** Done without Smithing 15 when Shantay had too few bars: none is left to forge. */
export const shantayDone = (v: PlanView, passes = PASSES) =>
    owned(v, 'Shantay pass') >= passes &&
    owned(v, 'Knife') > 0 &&
    owned(v, 'Hammer') > 0 &&
    (barsLeft(v) === 0 || v.inv(BAR) === 0);

export default definePlan({
    name: 'shantay-shopping',
    description: `${PASSES} Shantay passes, a Knife, a Hammer and Bronze bars from Shantay, the bars forged to Smithing ${SMITHING} at Varrock`,
    // the bars are no reason to go on: with the passes short they would be asked for again and again
    until: v => shantayDone(v) || (visited(v) && shantayDone(v, 0)),
    progress: v => [v.coins, v.inv(BAR), v.level('Smithing')].join('|'),
    phases: [
        phase(
            bank,
            (v: PlanView) => ({
                area: place('bank:al-kharid-bank').area(5),
                depositAllExcept: ['Coins', 'Hammer', BAR, ...TELEPORT_KIT],
                withdraw: [topUp('Coins', shantayCoins(v))],
            }),
            {
                name: 'kit',
                obtains: ['Coins'],
                when: v =>
                    v.runs('kit') === 0 &&
                    (v.bank('Coins') === undefined ||
                        (short(v).length > 0 && (v.coins < shantayCoins(v) || v.free < room(v)))),
            },
        ),
        // on the way from the bank to Shantay, and asked for once: without it the quest's plan buys one
        buy(
            'mould',
            'Dommik',
            { x: 3322, z: 3194 },
            one(MOULD),
            v => v.runs('mould') === 0 && short(v).length > 0 && mouldWanted(v),
            F(3),
        ),
        // a Hammer is back in 500 ticks
        shopping((v: PlanView) => ({ npc: 'Shantay', at: { x: 3304, z: 3123 }, buy: asked(v), ...SCARCE }), {
            name: 'buy',
            when: v => asked(v).length > 0,
            obtains: ['Hammer', BAR],
            onFail: 'retry',
            maxFails: 3,
        }),
        phase(
            smithing,
            {
                mode: 'smith',
                bar: 'bronze',
                product: 'dagger',
                quantity: 10,
                area: place('anvil:varrock', { near: { x: 3187, z: 3424 } }).area(5),
            },
            {
                name: 'forge',
                when: v => barsLeft(v) > 0 && v.inv(BAR) > 0 && v.inv('Hammer') > 0,
                onFail: 'retry',
                maxFails: 3,
            },
        ),
    ],
});
