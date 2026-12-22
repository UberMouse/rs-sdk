// Shades of Mort'ton to done (50,000 Crafting and 50,000 Herblore XP), then Crafting 99 on the walls of its temple with the
// Flamtaer hammer: 96 Crafting XP a tick measured at 82-85, against 65 for Entrana glass (plans/entrana-glass.ts, the fallback).
// Goes after serum-diary. [server scripts: quests/quest_mortton, minigames/game_mortton]
//   * Serum 207 (Tarromin from the Smashed table, a Vial of water, Ashes) cures Razmire or Ulsquire for 200 ticks a dose.
//   * Razmire's job is five Loar shades; he takes two remains, Ulsquire one, the pyre one. Then Razmire trades, and Ulsquire,
//     asked about the temple, lets the bot repair it.
//   * With every wall up the altar shows: light it, dip Olive oil (sacred oil: the pyre logs) and a Serum 207, which then
//     cures Razmire for good. Sacred oil on logs, logs and remains on a pyre, light it, tell Ulsquire.
//   * A set (1 Plank, 1 Limestone brick, 5 Swamp paste) is 800 units of wall, 10,000 XP. Paste rises 4% a unit bought and
//     comes back one in 10 ticks: 8 sets a trip cost some 300 coins each, 12 some 360, for the ticks of a visit less.
// The stage is read from the quest's journal, everything else from what is held or seen, so a restart goes on.
import { phase, type PlanView } from '@conductor/lib/plan';
import { exactName } from '@conductor/lib/items';
import { place } from '@conductor/lib/places';
import { stageIn, stageIs, stageStale } from '@conductor/lib/quest-stage';
import { MAX_XP } from '@conductor/lib/xp';
import {
    all,
    any,
    bank,
    type Cond,
    drop,
    fight,
    finished,
    give,
    go,
    inBox,
    inv,
    mix,
    nearLoc,
    not,
    op,
    questSteps,
    raw,
    search,
    started,
    tally,
    talk,
    task,
    use,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import { xpOf } from '@conductor/plans/lib/ironman';
import { nearNpc } from '@conductor/plans/lib/view';
import fill from '@conductor/tasks/fill';
import herblore from '@conductor/tasks/herblore';
import items from '@conductor/tasks/items';
import journal from '@conductor/tasks/journal';
import pickup from '@conductor/tasks/pickup';
import shop from '@conductor/tasks/shop';
import temple, { TEMPLE_MIN_CRAFTING } from '@conductor/tasks/temple';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';

const ID = 'mortton';
const MET = ['quest:druidspirit>=1', 'quest:priestperil>=61'];

/** Coins the leg takes from Crafting 68: 13,000 the hammer, the rest some 85 sets. */
export const MORTTON_COINS = 40_000;
const HAMMER_PRICE = 13_000;
/** What a trip's sets cost at most: 40 paste climb from 31 to 79 coins. */
const TRIP_COINS = 2_800;
/** 800 units at 1 XP a 2 units and the 25x rate, less the halves each swing drops. */
export const XP_PER_SET = 9_800;
export const TRIP_SETS = 8;
const PASTE_PER_SET = 5;
/** quest_mortton.rs2 `mortton_quest_complete`, at the 25x rate. */
const QUEST_CRAFTING = 50_000;

// ---- held ----
const HAMMER = 'Flamtaer hammer';
const PLANK = 'Plank';
const BRICK = 'Limestone brick';
const PASTE = 'Swamp paste';
const REMAINS = 'Loar remains';
const TOWN = { x: 3490, z: 3290 };
/** Unidentified Tarromin and Rogue's purse share the name: told apart by id, in the order they are worked. */
const HERB = 'Unidentified herb';
const TARROMIN = [203, 253, 95];
const tarromin = tally(v => v.state.inventory.filter(i => TARROMIN.includes(i.id)).length);
const grimyTarromin = tally(v => v.state.inventory.filter(i => i.id === TARROMIN[0]).length);
const doses = (re: RegExp) =>
    tally(v => v.state.inventory.reduce((n, i) => n + Number(re.exec(i.name)?.[1] ?? 0) * i.count, 0));
const serum = doses(/^Serum 207 \((\d)\)$/i);
/** Dipped in the sacred flame: one dose cures a man for good. */
const holySerum = doses(/^Serum 207\(p\) \((\d)\)$/i);
const sacredOil = doses(/^Sacred oil\((\d)\)$/i);
/** Doses a plain log takes. */
const LOG_DOSES = 2;
const ashes = inv('Ashes');
const logs = inv('Logs');
const remains = inv(REMAINS);
const hammer = inv(HAMMER);
const sets = tally(v => Math.min(v.inv(PLANK), v.inv(BRICK), Math.floor(v.inv(PASTE) / PASTE_PER_SET)));

// ---- the stage ----
export const MOVERS = [
    'brew',
    'razmire-job',
    'razmire-job-serum',
    'shades',
    'razmire-remains',
    'razmire-remains-serum',
    'ulsquire-remains',
    'ulsquire-remains-serum',
    'ulsquire-temple',
    'ulsquire-temple-serum',
    'repair',
    'dip-oil',
    'pyre-logs',
    'lay-logs',
    'light-pyre',
];
/** The journal reads the same before and after the diary unless the Diary is held; the plan starts only after it. */
const noSerumYet = stageIs(ID, 'mortton_not_started', 'mortton_read_diary');
const toJob = stageIs(ID, 'mortton_made_serum');
const hunting = stageIn(ID, 'mortton_kill_shades', 'mortton_killed_4_shades');
const hunted = stageIs(ID, 'mortton_killed_5_shades');
const toUlsquire = stageIs(ID, 'mortton_shades_to_razmire');
const askTemple = stageIs(ID, 'mortton_shades_to_ulsquire');
const building = stageIn(ID, 'mortton_ulsquire_temple', 'mortton_rebuild_temple');
/** Razmire trades from here on. */
const shopOpen = any(finished(ID), stageIn(ID, 'mortton_shades_to_razmire', 'mortton_quest_complete'));
const mayRepair = any(finished(ID), stageIn(ID, 'mortton_ulsquire_temple', 'mortton_quest_complete'));
/** From the first look at the altar to the lit pyre. */
const cremating = stageIn(ID, 'mortton_can_light_altar', 'mortton_logs_on_pyre');
const oiled = stageIn(ID, 'mortton_created_sacred_oil', 'mortton_logs_on_pyre');
const logged = stageIn(ID, 'mortton_created_pyre_logs', 'mortton_logs_on_pyre');
const toTell = stageIs(ID, 'mortton_lit_pyre');

const done99: Cond = v => v.level('Crafting') >= 99;
/** Sets still to work into the walls, the quest's reward counted. */
export const setsLeft = (v: PlanView) =>
    Math.max(0, Math.ceil((MAX_XP - xpOf(v, 'Crafting') - (v.questDone(ID) ? 0 : QUEST_CRAFTING)) / XP_PER_SET));

// ---- places ----
const inTown = inBox(3455, 3530, 3258, 3335, 0);
const RAZMIRE = [3488, 3296, 3] as const;
const ULSQUIRE = [3496, 3290, 3] as const;
const atRazmire = within(3489, 3296, 6, 0);
const razmireUp: Cond = v => nearNpc(v, /^Razmire Keelgan$/);
const ulsquireUp: Cond = v => nearNpc(v, /^Ulsquire Shauncy$/);
const ALTAR = [3503, 3316, 2] as const;
const unlit = nearLoc(/^Fire altar$/);
const flaming = nearLoc(/^Flaming Fire altar$/);
/** One pyre for the whole rite: a second one laid by another player beside it is not ours. */
const PYRE = [3504, 3275] as const;
const atPyre = [3503, 3277, 2] as const;
const PYRE_LOGS_ID = 4094;
const pyreAt = (v: PlanView) => v.state.nearbyLocs.find(l => l.x === PYRE[0] && l.z === PYRE[1]);
const pyreLaid: Cond = v => pyreAt(v)?.id === PYRE_LOGS_ID;
const pyreReady: Cond = v => pyreAt(v)?.options.some(o => /^light$/i.test(o)) ?? false;

// ---- what is due ----
/** The altar shows, and this run has not swung yet or was refused for want of sanctity. */
const sanctifyDue = all(
    cremating,
    any(unlit, flaming),
    hammer.some,
    any(
        v => v.runs('repair') === 0 && v.runs('sanctify') === 0,
        v => v.lastFailed('light-altar', 'dip-oil', 'dip-serum'),
    ),
);
/** The pool ran out since the last sets were bought. A run that knows neither asks the walls, unless none was ever put in. */
const poolEmpty: Cond = v =>
    v.count('pool-empty') + v.count('stocked') === 0
        ? stageIs(ID, 'mortton_ulsquire_temple')(v)
        : v.count('pool-empty') >= v.count('stocked');
const supplyDue = all(shopOpen, mayRepair, hammer.some, sets.none, poolEmpty, v => setsLeft(v) > 0);
const hammerDue = all(shopOpen, hammer.none, v => setsLeft(v) > 0 || !v.questDone(ID));
const oilDue = all(
    any(toUlsquire, askTemple, building, cremating),
    inv(/^Olive oil/i).none,
    sacredOil.lt(LOG_DOSES),
    '!Pyre logs',
    not(pyreLaid),
    not(pyreReady),
);
/** Razmire is cured for good: a holy dose was given, or he answered a plain talk. */
const razmireHoly: Cond = v => v.count('razmire-holy') > 0;
const vialDue = all(
    shopOpen,
    not(finished(ID)),
    not(razmireHoly),
    serum.lt(2),
    holySerum.none,
    '!Vial of water',
    tarromin.some,
    ashes.some,
);
const generalDue = any(hammerDue, oilDue, all(razmireUp, vialDue));
const shopDue = any(generalDue, supplyDue);
/** A dose may be wanted and none is held. */
const serumDue = all(
    serum.none,
    holySerum.none,
    any(
        noSerumYet,
        toJob,
        hunting,
        hunted,
        toUlsquire,
        askTemple,
        building,
        cremating,
        toTell,
        all(shopDue, not(razmireHoly)),
    ),
);
/** The bank may hold some: not looked at yet, or seen there. */
const banked = (v: PlanView, item: string) => (v.bank(item) ?? 1) > 0;
const coinsDue: Cond = v =>
    v.coins < (v.inv(HAMMER) > 0 ? 0 : HAMMER_PRICE) + Math.min(TRIP_COINS, setsLeft(v) * 400) &&
    (v.inv(HAMMER) === 0 || supplyDue(v)) &&
    banked(v, 'Coins');
const kitDue = all(
    not(all(finished(ID), v => setsLeft(v) === 0)),
    any(
        coinsDue,
        all(serumDue, ashes.none, v => banked(v, 'Ashes')),
    ),
    v => v.runs('kit') < 4,
);

const topUp = (name: string, count: number) => ({
    item: name,
    count,
    upTo: true,
    fillTo: { items: [name], count },
});
/** What the quest leaves over. */
const SPENT = [
    HERB,
    'Vial',
    'Tarromin',
    'Logs',
    'Ashes',
    'Tinderbox',
    'Steel axe',
    REMAINS,
    'Olive oil(3)',
    ...[3, 2, 1].map(n => `Sacred oil(${n})`),
    'Swordfish',
];
const spentHeld = (v: PlanView) => SPENT.filter(i => v.inv(i) > 0);
const CANIFIS = place('bank:canifis-bank').area(3);
const KEEP = [
    'Coins',
    'Ashes',
    'Logs',
    'Tinderbox',
    'Steel axe',
    'Swordfish',
    'Shark',
    'Vial',
    'Vial of water',
    HERB,
    'Tarromin',
    'Tarromin potion (unf)',
    'Olive oil(3)',
    'Sacred oil(3)',
    'Sacred oil(2)',
    'Pyre logs',
    REMAINS,
    HAMMER,
    PLANK,
    BRICK,
    PASTE,
    ...[4, 3, 2, 1].flatMap(n => [`Serum 207 (${n})`, `Serum 207(p) (${n})`]),
];

/** Cures `man` with the best dose held, and answers with `ch`: a plain talk while he is cured. */
const cured = (name: string, man: 'Razmire' | 'Ulsquire', when: Cond, ch: string[]) => {
    const [up, sick, spot, well] =
        man === 'Razmire'
            ? [razmireUp, 'Afflicted(Razmire)', RAZMIRE, 'Razmire Keelgan']
            : [ulsquireUp, 'Afflicted(Ulsquire)', ULSQUIRE, 'Ulsquire Shauncy'];
    return [
        talk(name, who(well, spot), all(when, up), { ch, skip: 4 }),
        // Only the holy serum cures for good: it goes to Razmire, whose shop is asked for to the end.
        give(`${name}-holy`, sick, '^Serum 207\\(p\\)', spot, all(when, not(up), holySerum.some), { ch, skip: 4 }),
        give(`${name}-serum`, sick, '^Serum 207 \\(', spot, all(when, not(up), serum.some), { ch, skip: 4 }),
    ];
};
/** All the ground the town's twenty-odd shadows roam: they walk 30 tiles from where they rise. */
const SHADES = [3492, 3295, 45] as const;
const STREETS = [
    { x: 3490, z: 3284 },
    { x: 3503, z: 3299 },
    { x: 3480, z: 3303 },
];
const shadeSeen: Cond = v => nearNpc(v, /^Loar Sha(dow|de)$/);
const remainsDue = any(
    all(hunted, remains.lt(5)),
    all(any(toUlsquire, askTemple, building, cremating), remains.none, not(pyreReady)),
);
const FOOD = ['Swordfish', 'Shark'];
/** Shades hit for little at Defence 80: the few fish are for bad luck. */
const SHADE_FIGHT = {
    skill: 'Strength' as const,
    allowMaxed: true,
    food: FOOD,
    minFood: 1,
    eatBelow: 0.4,
    respawnWaitTicks: 20,
};
const THANKS = '^Ok,? thanks';

export default questSteps(ID, {
    name: 'mortton-temple',
    description:
        "Shades of Mort'ton to done, then Crafting to 99 on its temple with the Flamtaer hammer, the materials bought from Razmire.",
    requires: {
        [`Crafting ${TEMPLE_MIN_CRAFTING}+`]: v => v.level('Crafting') >= TEMPLE_MIN_CRAFTING,
        'Herblore 15+ (Serum 207)': v => v.level('Herblore') >= 15,
        "Herbi Flax's diary read (plans/serum-diary.ts)": v => v.quest(ID) !== 'none',
    },
    // setsLeft counts the quest's reward, so the quest is done before 99 unless Crafting was trained some other way.
    until: done99,
    fails: { skip: 4 },
    dialog: true,
    progress: v =>
        [
            v.quest(ID),
            Math.floor(xpOf(v, 'Crafting') / 5_000),
            v.inv(HAMMER),
            sets(v),
            serum(v),
            holySerum(v),
            tarromin(v),
            remains(v),
            v.inv(/oil\(/i),
            v.inv('Pyre logs'),
        ].join('|'),
    steps: [
        task('journal-read', journal, { quest: ID }, [started(ID), stageStale(ID, MOVERS)], { retry: 3 }),
        // Before the walk over the swamp: the coins and Ashes come from the bank.
        bank(
            'kit',
            CANIFIS,
            {
                keep: KEEP,
                take: [
                    topUp('Coins', MORTTON_COINS),
                    topUp('Ashes', 2),
                    topUp('Tinderbox', 1),
                    topUp('Logs', 1),
                    topUp('Steel axe', 1),
                    topUp('Swordfish', 4),
                ],
            },
            kitDue,
            { optionalItems: ['Coins', 'Ashes', 'Tinderbox', 'Logs', 'Steel axe', 'Swordfish'] },
        ),
        go('to-mortton', [TOWN.x, TOWN.z], not(inTown), { tol: 4, max: 3, p: { met: MET } }),
        // Rogue's purse, once the Tarromin beside it is cleaned; after the quest all that takes a set's slots.
        drop('drop-purse', [HERB], [HERB, grimyTarromin.none]),
        raw(c =>
            phase(items, v => ({ drop: spentHeld(v).map(i => ({ item: exactName(i).source, count: v.inv(i) })) }), {
                name: 'shed',
                when: v => c.stage.every(x => x(v)) && v.questDone(ID) && spentHeld(v).length > 0,
            }),
        ),

        // Sanctity is lost with a logout while the altar still stands: 120 ticks of swings give 27%, and the serum asks 20%.
        task('sanctify', temple, { ticks: 120 }, sanctifyDue),
        // ---- the rite, first while the altar shows (its flame and the pyre last 99 and 49 ticks) ----
        op('light-pyre', 'Funeral Pyre', 'Light', atPyre, [logged, pyreReady, 'Tinderbox'], { on: PYRE, skip: 6 }),
        use('lay-remains', REMAINS, 'Funeral Pyre', atPyre, [logged, pyreLaid, remains.some], { on: PYRE }),
        use('dip-oil', /^Olive oil/, 'Flaming Fire altar', ALTAR, [
            cremating,
            flaming,
            inv(/^Olive oil/i).some,
            sacredOil.lt(LOG_DOSES),
            '!Pyre logs',
        ]),
        use('dip-serum', /^Serum 207 \(/, 'Flaming Fire altar', ALTAR, [flaming, serum.some, holySerum.none]),
        op(
            'light-altar',
            'Fire altar',
            'Light',
            ALTAR,
            [
                unlit,
                'Tinderbox',
                any(
                    all(cremating, inv(/^Olive oil/i).some, sacredOil.lt(LOG_DOSES), '!Pyre logs'),
                    all(oiled, serum.some, holySerum.none, not(razmireHoly)),
                ),
            ],
            { expect: 'light the temple fire', skip: 6 },
        ),
        mix('pyre-logs', /^Sacred oil/, 'Logs', 'Pyre logs', [oiled, sacredOil.ge(LOG_DOSES), logs.some, '!Pyre logs']),
        use('lay-logs', 'Pyre logs', 'Funeral Pyre', atPyre, [logged, 'Pyre logs', remains.some], { on: PYRE }),
        ...cured('ulsquire-end', 'Ulsquire', toTell, []),

        // ---- Serum 207 ----
        task('brew', herblore, { mode: 'all', herbs: ['tarromin'], pairs: [{ unf: 'Tarromin', secondary: 'Ashes' }] }, [
            serumDue,
            tarromin.some,
            ashes.some,
            any('Vial of water', 'Tarromin potion (unf)'),
        ]),
        task('fill-vial', fill, { container: 'Vial', area: { x: 3495, z: 3288, radius: 6 } }, [
            serumDue,
            'Vial',
            '!Vial of water',
        ]),
        task(
            'vial',
            pickup,
            { area: { x: 3481, z: 3279, radius: 4 }, items: [{ item: 'Vial', tiles: [{ x: 3481, z: 3279 }] }] },
            [serumDue, '!Vial', '!Vial of water', '!Tarromin potion (unf)'],
        ),
        search('table', 'Smashed table', [3481, 3278, 1], [serumDue, tarromin.none], { max: 2 }),

        // ---- the five shades ----
        fight('shades', 'Loar Shadow', SHADES, [hunting, remains.lt(5), shadeSeen], {
            p: { loot: [REMAINS], ...SHADE_FIGHT },
            until: remains.ge(5),
        }),
        fight('shades-count', 'Loar Shadow', SHADES, [hunting, remains.ge(5), shadeSeen], {
            p: { ...SHADE_FIGHT, kills: 1 },
        }),
        fight('shade-again', 'Loar Shadow', SHADES, [remainsDue, shadeSeen], {
            p: { loot: [REMAINS], ...SHADE_FIGHT, kills: 1 },
        }),
        // None in view, or none that could be fought: on to the next street.
        raw(c =>
            phase(travel, v => ({ to: STREETS[v.runs('look-for-shades') % STREETS.length]!, tolerance: 3 }), {
                name: 'look-for-shades',
                when: v => c.stage.every(x => x(v)) && (hunting(v) || remainsDue(v)),
                maxFails: 6,
                onFail: 'continue',
            }),
        ),

        // ---- Razmire ----
        ...cured('razmire-job', 'Razmire', toJob, ['shadow creatures', "Yes, I'll dispatch"]),
        ...cured('razmire-remains', 'Razmire', all(hunted, remains.ge(5)), [THANKS]),
        go('to-razmire', [RAZMIRE[0], RAZMIRE[1]], [shopDue, not(atRazmire)], { tol: 1, max: 4 }),
        task(
            'general-store',
            shop,
            {
                npc: 'Razmire Keelgan',
                trade: '^Trade-General-Store$',
                buy: [{ item: HAMMER, count: 1, maxUnitPrice: 15_000 }],
            },
            [razmireUp, hammerDue],
            { max: 3 },
        ),
        task(
            'buy-oil',
            shop,
            { npc: 'Razmire Keelgan', trade: '^Trade-General-Store$', buy: [{ item: 'Olive oil(3)', count: 1 }] },
            [razmireUp, oilDue],
        ),
        task(
            'buy-vial',
            shop,
            { npc: 'Razmire Keelgan', trade: '^Trade-General-Store$', buy: [{ item: 'Vial of water', count: 1 }] },
            [razmireUp, vialDue],
        ),
        raw(c => {
            const due = all(...c.stage, razmireUp, supplyDue);
            return [
                phase(
                    shop,
                    v => {
                        const n = tripSets(v);
                        const short = (item: string, count: number, minCount: number) => ({
                            item,
                            count: Math.max(1, count - v.inv(item)),
                            minCount,
                        });
                        return {
                            npc: 'Razmire Keelgan',
                            trade: '^Trade-Builders-Store$',
                            buy: [short(PASTE, n * PASTE_PER_SET, 0), short(PLANK, n, 0), short(BRICK, n, 0)],
                        };
                    },
                    {
                        name: 'supplies',
                        when: v => due(v) && !v.lastDone('supplies'),
                        onFail: 'continue',
                        maxFails: 4,
                        counts: r => (r.status === 'done' ? ['stocked'] : []),
                    },
                ),
                // The shelf held no whole set: others bought it empty. Paste comes back one in 10 ticks.
                phase(wait, { ticks: 100 }, { name: 'restock', when: v => due(v) && v.lastDone('supplies') }),
            ];
        }),
        // Cured for good he answers a plain talk; a new run finds out by asking, once.
        raw(c => ({
            ...talk('razmire-wake', who('Afflicted(Razmire)', RAZMIRE), { ch: [THANKS], skip: true })(c)[0]!,
            when: v =>
                shopDue(v) &&
                !razmireUp(v) &&
                holySerum(v) === 0 &&
                (razmireHoly(v) || (v.count('razmire-sick') === 0 && (toTell(v) || oiled(v) || v.questDone(ID)))),
            counts: r => [r.status === 'done' ? 'razmire-holy' : 'razmire-sick'],
        })),
        raw(c => ({
            ...give('razmire-cure-holy', 'Afflicted(Razmire)', '^Serum 207\\(p\\)', RAZMIRE, undefined, {
                ch: [THANKS],
                skip: 4,
            })(c)[0]!,
            when: v => shopDue(v) && !razmireUp(v) && holySerum(v) > 0,
            counts: r => (r.status === 'done' ? ['razmire-holy'] : []),
        })),
        give(
            'razmire-cure',
            'Afflicted(Razmire)',
            '^Serum 207 \\(',
            RAZMIRE,
            [shopDue, not(razmireUp), holySerum.none, serum.some],
            { ch: [THANKS] },
        ),

        // ---- Ulsquire ----
        ...cured('ulsquire-remains', 'Ulsquire', all(toUlsquire, remains.some), []),
        ...cured('ulsquire-temple', 'Ulsquire', askTemple, ['about that temple', THANKS]),

        // ---- a log for the pyre ----
        op(
            'chop-log',
            'Dead tree',
            'Chop down',
            [3507, 3299, 6],
            [any(building, cremating), logs.none, '!Pyre logs', inv(/ axe$/i).some, not(pyreLaid), not(pyreReady)],
            { expect: 'you get some logs' },
        ),

        // ---- the walls ----
        raw(c =>
            phase(
                temple,
                {},
                {
                    name: 'repair',
                    when: v => c.stage.every(s => s(v)) && mayRepair(v) && v.inv(HAMMER) > 0 && !done99(v),
                    // the altar shows and the rite has not been done
                    until: v =>
                        !v.questDone(ID) &&
                        (unlit(v) || flaming(v)) &&
                        (cremating(v) || v.said(/allowed to light the holy fire altar/i, 5)),
                    counts: r => (r.code === 'pool-empty' ? ['pool-empty'] : []),
                    maxFails: 4,
                },
            ),
        ),
    ],
});

/** Sets to buy: what is left, a trip's worth, what the coins and the free slots take (the paste is one stack). */
export function tripSets(v: PlanView): number {
    const slots = v.free + v.inv(PLANK) + v.inv(BRICK) - (v.inv(PASTE) > 0 ? 0 : 1);
    return Math.max(1, Math.min(TRIP_SETS, setsLeft(v), Math.floor(slots / 2), Math.floor(v.coins / 300)));
}
