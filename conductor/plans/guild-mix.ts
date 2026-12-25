// The runes from Magic 66 to 99 at the Magic Guild: the coins banked in Ardougne and taken out again beside the Guild, a look at the shelf
// with the Staff of fire, then the mix the shelf and the coins make cheapest (plans/lib/magic-way.ts). With too few coins it buys what they
// pay for and ends `short-coins`: back to the Knights, who are told by the shelf now seen. With nothing useful on the shelf it
// waits for it there a few times, then ends the same way: the coins of the next round may pay for a dearer mix, or the Paladins' runes do.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { MIND_BANK } from '@conductor/plans/fresh-knights';
import { buyEntries, GUILD_STORE } from '@conductor/plans/lib/ironman';
import { type GuildRune, RUNES, STAFFS } from '@conductor/plans/lib/magic-mix';
import { inStore, loaded, purchase, stocked } from '@conductor/plans/lib/magic-way';
import { flee, upTo } from '@conductor/plans/lib/phases';
import { GUILD_TITLE } from '@conductor/plans/lib/nature-shelf';
import { inArdougne, inEast, offEastDecks, offWestDecks } from '@conductor/plans/lib/sail';
import { seesShelf } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';
import wait from '@conductor/tasks/wait';

const YANILLE_BANK = { ...place('bank:yanille-bank').area(3), level: 0 };
/** A purse worth the way past the bank. */
const PURSE_TO_BANK = 5_000;
/** Rounds at the counter: others may buy a line away between the look and the purchase. */
const ROUNDS = 4;
/** The rare ones first, then what they are cast with. */
const ORDER: readonly GuildRune[] = [
    'Nature rune',
    'Death rune',
    'Blood rune',
    'Chaos rune',
    'Law rune',
    'Mind rune',
    'Body rune',
    'Air rune',
    'Fire rune',
    'Earth rune',
    'Water rune',
];
/** Looks again at a shelf with nothing for it, and the ticks between them: a Chaos rune comes back in 100, an element in 18. */
const REFILLS = 5;
const REFILL_TICKS = 100;
/** Falador Teleport, for the way to the jail. */
const FALADOR = { 'Law rune': 1, 'Water rune': 1, 'Air rune': 3 } as const;

/** Back in Lumbridge after a death on the way: the coins are gone, and with them the fare. The next round begins there. */
const lost = (v: PlanView) => inEast(v) && v.floor === 0 && !stocked(v);
const ashore = (v: PlanView) => inArdougne(v) && v.floor === 0;
const banked = (v: PlanView) =>
    (v.bank('Coins') ?? 1) + [...RUNES, ...STAFFS].reduce((n, item) => n + (v.bank(item) ?? 0), 0) > 0;

function shopping(v: PlanView) {
    const { mix } = purchase(v);
    // first, as the plan ends with the last rune that 99 takes
    const fare = mix.casts > 0 ? Object.entries(FALADOR).filter(([r]) => v.inv(r) === 0) : [];
    return [
        ...fare.map(([item, count]) => ({ item, count, minCount: 0 })),
        ...mix.staffs.map(item => ({ item: item as string, count: 1, minCount: 0 })),
        ...ORDER.flatMap(r => {
            const n = mix.buy[r] ?? 0;
            return n > 0 ? buyEntries(r, n) : [];
        }),
    ];
}
const looked = (v: PlanView) => v.count('looked') > 0 && v.last?.phase !== 'refill';
const nothing = (v: PlanView) => inStore(v) && looked(v) && !stocked(v) && shopping(v).length === 0;
const short = (v: PlanView) =>
    (nothing(v) && v.count('waited') >= REFILLS) ||
    (inStore(v) &&
        looked(v) &&
        !stocked(v) &&
        v.count('bought') > 0 &&
        (purchase(v).short || v.count('bought') >= ROUNDS));
/** One of what the shelf has, as far as known, to look at it: a purchase that finds nothing is a failed one. */
const toLook = (v: PlanView) =>
    [...(v.held('Staff of fire') > 0 ? [] : ['Staff of fire']), 'Mind rune', ...ORDER].find(
        item => (v.shelf(GUILD_TITLE, item)?.count ?? 1) > 0,
    ) ?? 'Mind rune';

export default definePlan({
    name: 'guild-mix',
    description: "The Magic Guild's cheapest runes to Magic 99 for the shelf and the coins there are",
    requires: { 'Magic 66+ (the Guild door)': v => v.level('Magic') >= 66 },
    until: loaded,
    deadEnds: { 'short-coins': v => short(v) || lost(v) },
    progress: v => `${v.coins}|${RUNES.map(r => v.inv(r))}|${v.count('bought')}`,
    phases: [
        ...offWestDecks(() => true),
        ...offEastDecks(() => true),
        // A death on the way takes all that is carried.
        phase(
            bank,
            { area: MIND_BANK, deposit: [{ item: 'Coins' }] },
            { name: 'bank-coins', when: v => ashore(v) && v.coins >= PURSE_TO_BANK },
        ),
        phase(
            bank,
            {
                area: YANILLE_BANK,
                depositAllExcept: ['Coins', ...RUNES, ...STAFFS],
                withdraw: [upTo('Coins', 1_000_000), ...[...RUNES, ...STAFFS].map(item => upTo(item, 5_000))],
            },
            { name: 'take', when: v => !inStore(v) && !lost(v) && banked(v) },
        ),
        flee('to-store', GUILD_STORE, v => !inStore(v) && !lost(v), { onFail: 'retry', maxFails: 3 }, { tolerance: 3 }),
        phase(
            shop,
            v => ({
                npc: 'Magic Store owner',
                patience: 0,
                buy: [{ item: toLook(v), count: 1, minCount: 0 }],
            }),
            {
                name: 'look',
                when: v => !lost(v) && !looked(v),
                onFail: 'retry',
                maxFails: 4 + REFILLS,
                counts: seesShelf('looked'),
            },
        ),
        phase(
            wait,
            { ticks: REFILL_TICKS },
            { name: 'refill', when: v => nothing(v) && !short(v), counts: () => ['waited'] },
        ),
        phase(shop, v => ({ npc: 'Magic Store owner', patience: 0, buy: shopping(v) }), {
            name: 'runes',
            when: v => !lost(v) && !stocked(v) && !short(v) && shopping(v).length > 0,
            // the coins run out in the middle of the list, or a line is gone: what the pack then holds decides
            onFail: 'retry',
            maxFails: 6,
            counts: seesShelf('bought'),
            obtains: [...RUNES, ...STAFFS],
        }),
    ],
});
