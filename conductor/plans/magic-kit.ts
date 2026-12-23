// What magic-paladins casts with, bought before Catherby: both elemental staffs from Zaff, then Air and Fire runes from
// Aubury, banked in Varrock. One round of the two shops with no wait: what a shelf lacks is done without, and `kitReady`
// says whether the rest will do. Without a Staff of air every bolt takes Air runes, and Aubury is asked for all of them.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, F, upTo } from '@conductor/plans/lib/phases';
import { AIR_STAFF, FIRE_STAFF, kitHeld, kitReady, STAVES } from '@conductor/plans/magic-paladins';
import shop from '@conductor/tasks/shop';

/** With both staffs: about 125 Chaos runes, against 193 on a Staff of air alone (computed; a pocket gives two in 10 ticks). */
const AIR = 185;
const FIRE = 220;
/** Bolts on bought air: the count that just reaches 66, and some for an unlucky run of splashes. */
const AIR_SPARE = 30;
/** Strikes to 17, where the bolts begin: 14 at worst with a staff (computed), and the splashes. Only bought when what is held will not do. */
const MIND = 20;
const MIND_COINS = 100;
const AIR_STEP = 10;
const AIR_MOST = 700;
const STAFF_PRICE = 1_500;
/** Both staffs, and the runes from a full shelf. The staffs are bought first: a dear shelf of runes only sells fewer. */
export const KIT_COINS = 5_865;

const AUBURY = { x: 3253, z: 3402 };
const ZAFF = { x: 3203, z: 3433 };
const KIT = ['Mind rune', 'Air rune', 'Fire rune', ...STAVES];

/** The Mind runes to buy: none while those held (the tutorial's 15) reach 17 with all else at hand; a death loses them. */
function mindShort(v: PlanView): number {
    const held = kitHeld(v);
    return kitReady(v, { ...held, staves: [...STAVES], air: AIR_MOST, fire: FIRE }) ? 0 : MIND - held.mind;
}
/** What is owned once the Mind runes are bought. */
const withMinds = (v: PlanView) => ({ ...kitHeld(v), mind: kitHeld(v).mind + mindShort(v) });
/** The leg's coins from here: none once the kit will do, less by each staff owned. */
export const kitCoins = (v: PlanView) =>
    v.level('Magic') >= 66 || kitReady(v)
        ? 0
        : KIT_COINS + (mindShort(v) > 0 ? MIND_COINS : 0) - STAFF_PRICE * kitHeld(v).staves.length;

/** The Air runes that pay for every bolt with no Staff of air. */
function airWithoutStaff(v: PlanView): number {
    const held = withMinds(v);
    let air = AIR;
    while (air < AIR_MOST && !kitReady(v, { ...held, air })) air += AIR_STEP;
    return air + AIR_SPARE;
}
/** The runes still to buy for the staffs owned, what the casts cannot do without first. */
export function runesShort(v: PlanView): { item: string; count: number }[] {
    const held = kitHeld(v);
    const [airStaff, fireStaff] = [AIR_STAFF, FIRE_STAFF].map(s => held.staves.includes(s as (typeof STAVES)[number]));
    const fire = { item: 'Fire rune', count: (airStaff || !fireStaff ? FIRE : 0) - held.fire };
    const airWanted = airStaff ? (fireStaff ? AIR : 0) : airWithoutStaff(v);
    const air = { item: 'Air rune', count: airWanted - held.air };
    const mind = { item: 'Mind rune', count: mindShort(v) };
    return [mind, ...(airStaff ? [fire, air] : [air, fire])].filter(r => r.count > 0);
}
const stavesShort = (v: PlanView) => STAVES.filter(s => !kitHeld(v).staves.includes(s));

const drawn = (v: PlanView) => v.runs('coins') > 0;
const zaffDone = (v: PlanView) => stavesShort(v).length === 0 || v.runs('zaff') > 0;
const auburyDone = (v: PlanView) => runesShort(v).length === 0 || v.runs('aubury') > 0;
const packed = (v: PlanView) => KIT.some(i => v.inv(i) > 0);

export default definePlan({
    name: 'magic-kit',
    description:
        'Both elemental staffs and the Air and Fire runes for magic-paladins, one round of Zaff and Aubury, banked',
    until: v => drawn(v) && zaffDone(v) && auburyDone(v) && !packed(v),
    progress: v => [v.coins, ...KIT.map(i => v.inv(i))].join('|'),
    phases: [
        // only the kit's coins: the others are the later legs'
        bankAt('coins', undefined, { keep: KIT, take: [upTo('Coins', KIT_COINS + MIND_COINS)] }, v => !drawn(v)),
        phase(
            shop,
            (v: PlanView) => ({
                npc: 'Zaff',
                at: ZAFF,
                buy: stavesShort(v).map(item => ({ item, count: 1, minCount: 0 })),
                patience: 0,
            }),
            { name: 'zaff', when: v => !zaffDone(v), ...F(1) },
        ),
        phase(
            shop,
            (v: PlanView) => ({
                npc: 'Aubury',
                at: AUBURY,
                buy: runesShort(v).map(r => ({ ...r, minCount: 0 })),
                patience: 0,
            }),
            { name: 'aubury', when: v => !auburyDone(v), ...F(1) },
        ),
        // before the mountain, where a death would cost it
        bankAt('stash', undefined, { keep: ['Coins'] }, packed),
    ],
});
