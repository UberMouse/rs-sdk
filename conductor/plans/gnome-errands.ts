// What Eadgar's Ruse and Plague City need from Heckel Funch and Ardougne, fetched while the flax has the bot at the
// Gnome Stronghold: the Drunk parrot (Parroty Pete gives it before the quest), a Vial of water and ten Grain; a Bucket of
// milk, Dwellberries and Chocolate dust (Funch's five: the Herblore leg brews with the rest). The next leg banks them, and those plans
// take them from the bank. What is owned already is not fetched. From the bar beside Funch comes a Blurberry special, with which
// Death Plateau's dice are won: asked for once, as that plan does without.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { owned } from '@conductor/plans/lib/ironman';
import { at, bankAt, combine, interactUse, talkTo, topUp, upTo, walk } from '@conductor/plans/lib/phases';
import pick from '@conductor/tasks/pick';
import { seesShelf } from '@conductor/plans/lib/view';
import shop from '@conductor/tasks/shop';
import { BLURBERRY_SPECIAL, DWELLBERRIES, PINEAPPLE_CHUNKS } from '@conductor/plans/lib/named';

const FUNCH = { x: 2493, z: 3488, level: 1 };
/** The Blurberry bar, 11 tiles from Funch on the same floor. */
const BAR = { x: 2482, z: 3488, level: 1 };
const FARM = { x: 2648, z: 3347 };
const PETE = { npc: '^Parroty Pete$', at: at(2611, 3285, 3) };
const PARROT = 'Drunk parrot';
const [ALCO, CHUNKS] = ['Alco-chunks', PINEAPPLE_CHUNKS];
const GRAIN = 10;
const FETCHED = [
    PARROT,
    ALCO,
    CHUNKS,
    'Pineapple',
    'Vodka',
    'Knife',
    'Vial of water',
    'Grain',
    'Bucket of milk',
    'Chocolate dust',
    DWELLBERRIES,
    BLURBERRY_SPECIAL,
];

const parrot = (v: PlanView) => owned(v, PARROT) > 0;
const noAlco = (v: PlanView) => !parrot(v) && v.inv(ALCO) === 0;
const asked = (v: PlanView) => v.count('groceries') > 0;
/** Funch had no Vodka: the parrot waits for Eadgar's Ruse. */
const noTreat = (v: PlanView) => noAlco(v) && asked(v) && v.inv('Vodka') === 0;
const mixing = (v: PlanView) => noAlco(v) && !noTreat(v);
/** What Funch still has to sell: the parrot's treat until it is mixed, the Knife that cuts it, and the groceries. */
const groceries = (v: PlanView) => {
    const treat = noAlco(v);
    const wants: Record<string, number> = {
        Pineapple: treat && v.inv(CHUNKS) === 0 ? 1 : 0,
        // asked for once: Eadgar's Ruse alone uses the parrot, and asks Funch itself (plans/eadgars-ruse.ts)
        Vodka: treat && !asked(v) ? 1 : 0,
        Knife: treat && v.inv(CHUNKS) === 0 ? 1 : 0,
        'Bucket of milk': 1,
        'Chocolate dust': 1,
        // asked for once: Plague City picks its own (371 ticks) when Funch has none
        [DWELLBERRIES]: asked(v) ? 0 : 1,
    };
    return Object.entries(wants)
        .filter(([item, n]) => (/^(Bucket|Chocolate|Dwell)/.test(item) ? owned(v, item) : v.inv(item)) < n)
        .map(([item, count]) => {
            if (item === 'Chocolate dust') return { item, count: 5, minCount: 1 };
            return { item, count, ...(item === 'Vodka' && { minCount: 0 }) };
        });
};
/** All but the parrot, which Eadgar's Ruse gets itself when it must. */
export const errandsDo = (v: PlanView) =>
    owned(v, 'Vial of water') > 0 &&
    owned(v, 'Grain') >= GRAIN &&
    owned(v, 'Bucket of milk') > 0 &&
    owned(v, 'Chocolate dust') > 0;
export const errandsDone = (v: PlanView) => parrot(v) && errandsDo(v);

export default definePlan({
    name: 'gnome-errands',
    description:
        "Drunk parrot, Vial of water, Grain, Bucket of milk, Chocolate dust and Dwellberries, for Eadgar's Ruse and Plague City",
    until: v => errandsDone(v) || (noTreat(v) && errandsDo(v)),
    progress: v => FETCHED.map(i => v.inv(i)).join('|'),
    phases: [
        bankAt(
            'kit',
            undefined,
            { keep: ['Coins', ...TELEPORT_KIT, ...FETCHED], take: [topUp('Coins', 300), upTo('Knife', 1)] },
            v => v.runs('kit') === 0,
            { optionalItems: ['Knife'] },
        ),
        walk('to-funch', FUNCH, v => groceries(v).length > 0 && !v.within({ ...FUNCH, radius: 5 }), {
            onFail: 'retry',
            maxFails: 3,
        }),
        phase(shop, (v: PlanView) => ({ npc: 'Heckel Funch', buy: groceries(v) }), {
            name: 'groceries',
            when: v => groceries(v).length > 0,
            counts: seesShelf('groceries'),
            // what one visit did not get is asked for again
            onFail: 'retry',
            maxFails: 3,
        }),
        phase(
            shop,
            { npc: 'Barman', at: { x: BAR.x, z: BAR.z }, buy: [{ item: BLURBERRY_SPECIAL, count: 1, minCount: 0 }] },
            {
                name: 'special',
                // only in passing: from Funch's floor, never a walk back for it
                when: v =>
                    v.runs('special') === 0 &&
                    v.quest('death') !== 'done' &&
                    owned(v, BLURBERRY_SPECIAL) === 0 &&
                    v.within({ ...BAR, radius: 16 }) &&
                    v.coins >= 60,
                onFail: 'continue',
            },
        ),
        combine(
            'chunks',
            { use: '^Knife$', on: '^Pineapple$', choice: 'Dice', product: '^Pineapple chunks$' },
            v => mixing(v) && v.inv(CHUNKS) === 0,
            { onFail: 'retry', maxFails: 3 },
        ),
        // Each of Pete's two questions sets one dialog bit the Alco-chunks need ("It's very nice" sets neither).
        talkTo(
            'pete',
            PETE,
            v => mixing(v) && v.timesDone('pete') === 0,
            { onFail: 'retry', maxFails: 3 },
            { choices: ['When did you add it'] },
        ),
        talkTo(
            'pete-b',
            PETE,
            v => mixing(v) && v.timesDone('pete-b') === 0,
            { onFail: 'retry', maxFails: 3 },
            { choices: ['What do you feed them'] },
        ),
        combine('alco', { use: '^Pineapple chunks$', on: '^Vodka$', product: '^Alco-chunks$' }, mixing, {
            onFail: 'retry',
            maxFails: 3,
        }),
        interactUse(
            'catch',
            '^Alco-chunks$',
            '^Aviary Hatch$',
            at(2611, 3285, 2),
            v => !parrot(v) && !noTreat(v),
            { onFail: 'retry', maxFails: 3 },
            {
                tile: { x: 2611, z: 3287 },
            },
        ),
        // The wheat field is walled (the east side at x 2656 is closed): walk in through the farm's doors first.
        walk(
            'wheat-in',
            { x: 2649, z: 3347 },
            v => owned(v, 'Grain') < GRAIN && !v.within({ ...FARM, radius: 6 }),
            { onFail: 'retry', maxFails: 3 },
            { tolerance: 2 },
        ),
        phase(
            pick,
            (v: PlanView) => ({
                loc: 'Wheat',
                item: 'Grain',
                count: GRAIN - (v.bank('Grain') ?? 0),
                area: { ...FARM, radius: 10 },
            }),
            { name: 'wheat', when: v => owned(v, 'Grain') < GRAIN, onFail: 'retry', maxFails: 3 },
        ),
        // Leave the visit to Aemad until the grain is in hand.
        phase(
            shop,
            { npc: 'Aemad', at: { x: 2614, z: 3293 }, buy: [{ item: 'Vial of water', count: 1 }] },
            { name: 'vial', when: v => owned(v, 'Vial of water') === 0, onFail: 'retry', maxFails: 3 },
        ),
    ],
});
