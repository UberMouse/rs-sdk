// The Amulet of power the Slayer block wears, made at Al Kharid from what quests leave in the bank: a Diamond and a Gold
// bar (Waterfall gives two of each, the Zanaris door man takes one Diamond a visit), a Ball of wool and a Cosmic rune.
// Only the mould is bought: Dommik's shop, 5 coins, next to the furnace.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { AMULET } from '@conductor/lib/slayer/rules';
import { bankAt, buy, combine, one, upTo, walk } from '@conductor/plans/lib/phases';
import { owned } from '@conductor/plans/lib/ironman';
import { near } from '@conductor/plans/lib/view';
import gemAmulet from '@conductor/tasks/gem-amulet';
import spellItems from '@conductor/tasks/spell-items';

/** Obj ids: the unstrung and the strung amulet are both named "Diamond amulet". */
const UNSTRUNG = 1681;
const STRUNG = 1700;
const BANK = { x: 3269, z: 3167, radius: 6 };
const FURNACE = { x: 3275, z: 3186 };
const MOULD = 'Amulet mould';
const EARTH_RUNES = 10;

const NEEDS: { item: string; count: number }[] = [
    { item: 'Diamond', count: 1 },
    { item: 'Gold bar', count: 1 },
    { item: 'Ball of wool', count: 1 },
    { item: 'Cosmic rune', count: 1 },
    { item: 'Earth rune', count: EARTH_RUNES },
    { item: 'Coins', count: 100 },
];
const made = (v: PlanView) => v.held(new RegExp(`^${AMULET}$`)) > 0;

const holds = (v: PlanView, id: number) => v.state.inventory.some(i => i.id === id);
const begun = (v: PlanView) => holds(v, UNSTRUNG) || holds(v, STRUNG);
/** The pack has what the steps left still use up. */
const packed = (v: PlanView) =>
    v.inv('Cosmic rune') > 0 &&
    v.inv('Earth rune') >= EARTH_RUNES &&
    (holds(v, STRUNG) || v.inv('Ball of wool') > 0) &&
    (begun(v) || (v.inv('Diamond') > 0 && v.inv('Gold bar') > 0));

/** No amulet yet, the levels to make one, and every piece held or banked (a bank not seen yet counts as having them). */
export const amuletWanted = (v: PlanView) =>
    !made(v) &&
    (v.bank(AMULET) ?? 0) === 0 &&
    v.level('Crafting') >= 70 &&
    v.level('Magic') >= 57 &&
    (begun(v) || v.bank('Coins') === undefined || NEEDS.every(n => owned(v, n.item) >= n.count));

export default definePlan({
    name: 'power-amulet',
    description: 'Make an Amulet of power at Al Kharid: Diamond amulet, strung and enchanted (Crafting 70, Magic 57).',
    bankNeeds: NEEDS,
    needsUnless: v => begun(v) || made(v),
    until: made,
    phases: [
        phase(
            spellItems,
            { spell: 'enchant-4', item: '^Diamond amulet$', ids: [STRUNG], count: 1 },
            {
                name: 'enchant',
                when: v => holds(v, STRUNG) && packed(v),
                maxFails: 2,
            },
        ),
        combine(
            'string',
            { use: '^Ball of wool$', on: { name: '^Diamond amulet$', id: UNSTRUNG } },
            v => holds(v, UNSTRUNG) && packed(v),
            {
                maxFails: 2,
            },
        ),
        phase(
            gemAmulet,
            { gem: 'Diamond' },
            {
                name: 'craft',
                when: v => packed(v) && v.inv(MOULD) > 0 && near(v, FURNACE.x, FURNACE.z, 3),
                maxFails: 2,
            },
        ),
        walk('to-furnace', FURNACE, v => packed(v) && v.inv(MOULD) > 0, { maxFails: 2 }, { tolerance: 1 }),
        buy('mould', 'Dommik', { x: 3322, z: 3194 }, one(MOULD), v => packed(v) && v.inv('Coins') >= 5, {
            maxFails: 2,
        }),
        bankAt(
            'bank',
            BANK,
            {
                keep: ['Coins', MOULD, 'Diamond amulet'],
                take: [
                    upTo('Diamond', 1),
                    upTo('Gold bar', 1),
                    upTo('Ball of wool', 1),
                    upTo('Cosmic rune', 1),
                    upTo('Earth rune', EARTH_RUNES),
                    upTo('Coins', 100),
                ],
            },
            v => !packed(v) || v.inv('Coins') < 5,
            { maxFails: 2 },
        ),
    ],
});
