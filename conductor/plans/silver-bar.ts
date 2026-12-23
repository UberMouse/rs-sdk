// Nature Spirit's Silver bar from the East Ardougne silver merchant, the coins from the bank. The shop is every player's
// and holds one bar, one back in 1,000 ticks (area_ardougne_east/configs/ardougne_east.inv). Whoever waits at the counter
// and comes earlier in the server's player order gets every one of them, so a sold-out shelf is not waited for: one ore is
// mined west of Varrock and smelted at the Ardougne furnace. Only a bot that cannot mine waits. The baker stands beside
// him: Death Plateau's ten Bread are bought first. With the mould in the bank (shantay-shopping buys it) the sickle is
// cast at the furnace west of the shop, 36 ticks off, and the quest skips Al Kharid; the runes for the cast to Lumbridge
// after it come along.
import { definePlan, phase, type PhaseOptions, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { TREE_KIT } from '@conductor/plans/knife-prep';
import { bakerAsked, bakerStop, LOAF_GP, loavesShort } from '@conductor/plans/lib/baker';
import { owned } from '@conductor/plans/lib/ironman';
import { PICKAXE, tiers } from '@conductor/lib/intents';
import { bankAt, F, upTo } from '@conductor/plans/lib/phases';
import { takeRunes } from '@conductor/plans/lib/rune-kit';
import interact from '@conductor/tasks/interact';
import mining from '@conductor/tasks/mining';
import shop from '@conductor/tasks/shop';

const BAR = 'Silver bar';
const ORE = 'Silver ore';
export const MOULD = 'Sickle mould';
export const SICKLE = 'Silver sickle';
/** The furnace yew-kit smelts at. */
const FURNACE = { x: 2601, z: 3310, tolerance: 3 };
/** The most paid for it (150 on a full shelf). */
const PRICE = 200;

const LOAVES = 10;
/** The bread is still to be asked for. */
const breadWanted = (v: PlanView) => !v.questDone('death') && !bakerAsked(v) && loavesShort(v, LOAVES) > 0;
/** Coins for what is still to be bought here. */
const purse = (v: PlanView) => PRICE + (breadWanted(v) ? loavesShort(v, LOAVES) * LOAF_GP : 0);

/** Silver takes Mining 20 to mine and Smithing 20 to smelt. A bank not seen yet may hold the pickaxe. */
const mines = (v: PlanView) =>
    v.level('Mining') >= 20 && v.level('Smithing') >= 20 && (v.held(PICKAXE) > 0 || v.bank(PICKAXE) !== 0);
const barless = (v: PlanView) => v.inv(BAR) === 0 && v.inv(ORE) === 0;
/** The shelf was looked at and had none. A pickaxe in the pack says so too: a run started again on the way to the ore goes on. */
const soldOut = (v: PlanView) => barless(v) && (v.runs('buy') > 0 || v.held(PICKAXE) > 0);
const onSilver = (name: string, area: { x: number; z: number; radius: number }) =>
    phase(
        mining,
        { rock: 'silver', area, count: 1, onFull: 'stop' },
        {
            name,
            when: v => soldOut(v) && mines(v) && v.held(PICKAXE) > 0,
            obtains: [ORE],
            onFail: 'continue',
            maxFails: 5,
        },
    );

/** The bar is there, and the sickle too where there is a mould for it. */
const made = (v: PlanView) =>
    owned(v, SICKLE) > 0 || (owned(v, BAR) > 0 && (owned(v, MOULD) === 0 || v.lastFailed('cast-sickle')));

const silverShelf = (name: string, patience: number, { when, ...rest }: PhaseOptions) =>
    phase(
        shop,
        {
            npc: 'Silver merchant',
            at: { x: 2658, z: 3316 },
            buy: [{ item: BAR, count: 1, maxUnitPrice: PRICE }],
            patience,
        },
        { name, when: v => v.coins >= PRICE && v.free > 0 && when!(v), ...rest },
    );

export default definePlan({
    name: 'silver-bar',
    description: 'A Silver bar from the Ardougne silver merchant, or one mined and smelted when his shelf is empty',
    bankNeeds: [{ item: 'Coins', count: PRICE }],
    needsUnless: v => v.coins >= PRICE || owned(v, BAR) > 0,
    until: made,
    phases: [
        bankAt(
            'coins',
            place('bank:ardougne-south-bank').area(3),
            {
                keep: ['Coins', BAR, ORE, MOULD, SICKLE, ...tiers(PICKAXE), ...TELEPORT_KIT, ...TREE_KIT],
                take: [...takeRunes, upTo(MOULD, 1), upTo(BAR, 1), upTo('Coins', 1_000)],
            },
            v =>
                v.free === 0 ||
                (v.coins < purse(v) && v.bank('Coins') !== 0) ||
                [MOULD, BAR].some(i => (v.bank(i) ?? 0) > 0),
            { optionalItems: [MOULD, BAR, ...TELEPORT_KIT] },
        ),
        bakerStop(LOAVES, v => v.coins >= purse(v) && v.free > LOAVES && breadWanted(v)),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Furnace$',
                use: { item: BAR },
                at: FURNACE,
                choices: [SICKLE],
            },
            { name: 'cast-sickle', when: v => v.inv(BAR) > 0 && v.inv(MOULD) > 0, obtains: [SICKLE], ...F(2) },
        ),
        phase(
            interact,
            { target: 'loc', name: '^Furnace$', use: { item: ORE }, at: FURNACE, waitTicks: 12 },
            { name: 'smelt', when: v => v.inv(ORE) > 0, obtains: [BAR], ...F(2) },
        ),
        silverShelf('buy', 0, { when: v => barless(v) && !soldOut(v), onFail: 'continue' }),
        // The runes for the way there and back with the pickaxe.
        bankAt(
            'pickaxe',
            undefined,
            {
                keep: ['Coins', MOULD, ...TELEPORT_KIT, ...TREE_KIT],
                take: [PICKAXE, ...takeRunes],
            },
            v => soldOut(v) && mines(v) && v.held(PICKAXE) === 0,
            { optionalItems: [...tiers(PICKAXE), ...TELEPORT_KIT] },
        ),
        onSilver('mine', { x: 3178, z: 3371, radius: 12 }),
        // others are at those three rocks
        onSilver('mine-al-kharid', { x: 3299, z: 3309, radius: 15 }),
        // another player may have been quicker
        silverShelf('wait-shelf', 1_050, { when: v => soldOut(v) && !mines(v), onFail: 'retry', maxFails: 5 }),
    ],
});
