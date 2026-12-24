// The Amulet of power the Slayer block wears: a Diamond amulet made at Al Kharid from what quests leave in the bank (Waterfall
// gives two Diamonds and two Gold bars, the Zanaris door man takes one Diamond a visit), a Ball of wool and Dommik's mould,
// then the enchant. Its Cosmic rune no shop in reach stocks. The ghasts of part 5 drop two at 1/128 and the ghasts task picks
// them up, about 4 routes in 5; without one the Otherworldly beings of Zanaris, beside Chaeldar, drop two at 5/128, about 26
// kills or 900 ticks at 99s. The amulet is worth about 2,500 ticks of the
// block (conductor/tools/damage.ts).
import { FOODS, takeFish } from '@conductor/lib/food';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { against, STRONG } from '@conductor/plans/lib/weapon';
import { AMULET, prayerParams } from '@conductor/lib/slayer/rules';
import { owned } from '@conductor/plans/lib/ironman';
import { buy, combine, one, upTo, walk, wear } from '@conductor/plans/lib/phases';
import { near, seesShelf } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import gemAmulet from '@conductor/tasks/gem-amulet';
import spellItems from '@conductor/tasks/spell-items';
import { exact } from '@conductor/lib/intents';

/** Obj ids: the unstrung and the strung amulet are both named "Diamond amulet". */
const UNSTRUNG = 1681;
const STRUNG = 1700;
const DIAMOND_AMULET = exact('Diamond amulet', 'the Amulet of power is enchanted from it');
const COSMIC = 'Cosmic rune';
const STAFF = 'Dramen staff';
const BANK = { x: 3269, z: 3167, radius: 6 };
const FURNACE = { x: 3275, z: 3186 };
const BEINGS = { x: 3153, z: 9544, radius: 14 };
const MOULD = 'Amulet mould';
const EARTH_RUNES = 10;
/** The mould's price, 5 coins, with a margin. */
const COINS = 100;
/** The beings hit up to 7 and the flick stops nearly all of it. */
const FISH = 5;

const PIECES: { item: string; count: number }[] = [
    { item: 'Diamond', count: 1 },
    { item: 'Gold bar', count: 1 },
    { item: 'Ball of wool', count: 1 },
];
const RUNES = { item: 'Earth rune', count: EARTH_RUNES };
const WEAPON = against('otherworldly_being', { where: STRONG });
const made = (v: PlanView) => v.held(AMULET) > 0;
const holds = (v: PlanView, id: number) => v.state.inventory.some(i => i.id === id);
const begun = (v: PlanView) => holds(v, UNSTRUNG) || holds(v, STRUNG);
const inZanaris = (v: PlanView) => v.x >= 3136 && v.x <= 3263 && v.z >= 9472 && v.z <= 9599;
/** The pack has what the steps left still use, the way into Zanaris and the weapon for the beings included. */
const packed = (v: PlanView) =>
    v.inv(RUNES.item) >= RUNES.count &&
    (holds(v, STRUNG) || v.inv('Ball of wool') > 0) &&
    (begun(v) || (v.inv('Diamond') > 0 && v.inv('Gold bar') > 0)) &&
    (v.inv(COSMIC) > 0 || (v.held(STAFF) > 0 && v.held(WEAPON) > 0));
/** Dommik had none: the fights go on without the amulet. */
const noMould = (v: PlanView) => v.count('mould') > 0 && v.inv(MOULD) === 0 && !begun(v);
/** The amulet lacks only the rune. */
const runeless = (v: PlanView) => holds(v, STRUNG) && v.inv(COSMIC) === 0 && packed(v);

/** The Diamond amulet is made: all that is left is the string and the rune. */
export const amuletBegun = (v: PlanView) => owned(v, DIAMOND_AMULET) > 0;

/** No amulet yet, the levels to make one, and every need held or banked (a bank not seen yet counts as having them). */
export const amuletWanted = (v: PlanView) =>
    v.worn(AMULET) + owned(v, AMULET) === 0 &&
    v.level('Crafting') >= 70 &&
    v.level('Magic') >= 57 &&
    v.questDone('zanaris') &&
    (v.bank('Coins') === undefined ||
        // a Diamond amulet already made waives only its pieces and their coins
        ((owned(v, DIAMOND_AMULET) > 0 ||
            [...PIECES, { item: 'Coins', count: COINS }].every(n => owned(v, n.item) >= n.count)) &&
            owned(v, RUNES.item) >= RUNES.count &&
            (owned(v, COSMIC) > 0 || v.held(STAFF) + (v.bank(STAFF) ?? 0) > 0)));

export default definePlan({
    name: 'power-amulet',
    description:
        'Make an Amulet of power: a Diamond amulet at Al Kharid, strung, a Cosmic rune off the Otherworldly beings in Zanaris, the enchant (Crafting 70, Magic 57).',
    bankNeeds: [...PIECES, RUNES, { item: STAFF }, { item: 'Coins', count: COINS }],
    needsUnless: v => begun(v) || owned(v, DIAMOND_AMULET) > 0 || made(v),
    until: v => made(v) || noMould(v),
    progress: v => [begun(v), holds(v, STRUNG), v.inv(COSMIC), v.inv(MOULD)].join('|'),
    phases: [
        phase(
            bank,
            v => ({
                area: BANK,
                depositAllExcept: ['Coins', MOULD, DIAMOND_AMULET, STAFF],
                withdraw: [
                    // with an amulet already made only the wool is asked for: a bank without it skips it
                    ...[DIAMOND_AMULET, 'Diamond', 'Gold bar', 'Ball of wool', COSMIC, STAFF].map(i => upTo(i, 1)),
                    WEAPON,
                    upTo(RUNES.item, RUNES.count),
                    upTo('Coins', COINS),
                    ...takeFish(v, FISH),
                ],
            }),
            {
                name: 'bank',
                obtains: ['Coins'],
                when: v => !packed(v) || (!begun(v) && v.inv(MOULD) === 0 && v.inv('Coins') < 5),
                onFail: 'retry',
                maxFails: 2,
            },
        ),
        phase(
            spellItems,
            { spell: 'enchant-4', item: `^${DIAMOND_AMULET}$`, ids: [STRUNG], count: 1 },
            {
                name: 'enchant',
                when: v => holds(v, STRUNG) && v.inv(COSMIC) > 0 && packed(v),
                onFail: 'retry',
                maxFails: 2,
            },
        ),
        combine(
            'string',
            { use: '^Ball of wool$', on: { name: `^${DIAMOND_AMULET}$`, id: UNSTRUNG } },
            v => holds(v, UNSTRUNG) && packed(v),
            { onFail: 'retry', maxFails: 2 },
        ),
        phase(
            combat,
            v => ({
                target: 'Otherworldly being',
                skill: 'Strength' as const,
                allowMaxed: true,
                weapon: WEAPON,
                special: true,
                // none with no prayer points, which the task refuses
                ...prayerParams('melee', v),
                loot: [COSMIC, 'Law rune', 'Nature rune'],
                food: [...FOODS],
                eatBelow: 0.4,
                area: BEINGS,
                maxLevelGap: 40,
                respawnWaitTicks: 60,
            }),
            {
                name: 'beings',
                when: v => runeless(v) && inZanaris(v),
                until: v => v.inv(COSMIC) > 0,
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        wear('wield-staff', [STAFF], v => runeless(v) && v.inv(STAFF) > 0, { onFail: 'retry', maxFails: 2 }),
        walk('to-zanaris', { x: BEINGS.x, z: BEINGS.z }, runeless, { onFail: 'retry', maxFails: 3 }, { tolerance: 8 }),
        phase(
            gemAmulet,
            { gem: 'Diamond' },
            {
                name: 'craft',
                when: v => packed(v) && v.inv(MOULD) > 0 && near(v, FURNACE.x, FURNACE.z, 3),
                onFail: 'retry',
                maxFails: 2,
            },
        ),
        walk(
            'to-furnace',
            FURNACE,
            v => packed(v) && v.inv(MOULD) > 0,
            { onFail: 'retry', maxFails: 2 },
            { tolerance: 1 },
        ),
        buy('mould', 'Dommik', { x: 3322, z: 3194 }, one(MOULD), v => packed(v), {
            onFail: 'retry',
            maxFails: 2,
            counts: seesShelf('mould'),
        }),
    ],
});
