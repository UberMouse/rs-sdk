// The Waterfall Quest for an account that owns nothing and has 10 Hitpoints (conductor/docs/route-342k.md, Part I): no gear, no fight,
// Protect from Melee (Restless Ghost's 28,125 Prayer XP is level 47) through the three places that hunt it: Golrie's
// cellar, Glarial's tomb and the falls' dungeon. Everything there but the level 16 Skeleton Mages hits in melee
// (wiki/quests/waterfall-quest.md), so the runs go straight on under attack (`escape`).
// Starts anywhere on the mainland with the tutorial's Air and Water runes and 12 coins held, its 25 coins banked.
// The tomb refuses runes, so they are dropped at the tombstone and taken back within the 300 ticks a drop lies there.
// Runes that are gone (a start more than that after the drop, or any death) are bought again, with coins from Lumbridge's
// Men: the `again` steps. A death keeps the quest's stage and the runes already on the pillars.
import {
    all,
    any,
    bank,
    begun,
    cont,
    dialogOpen,
    down,
    drop,
    finished,
    go,
    held,
    inBox,
    item,
    just,
    not,
    op,
    posX,
    posZ,
    questSteps,
    did,
    raw,
    readJournal,
    saidPage,
    search,
    stage,
    staged,
    talk,
    task,
    up,
    upTo,
    use,
    who,
    written,
    type Cond,
    type If,
} from '@conductor/plans/lib/quest-steps';
import { phase, type PlanView } from '@conductor/lib/plan';
import { inArea } from '@conductor/lib/area';
import { mayTake } from '@conductor/lib/ground-owner';
import { place } from '@conductor/lib/places';
import { FIRST_COINS } from '@conductor/plans/first-coins';
import interact from '@conductor/tasks/interact';
import pickup from '@conductor/tasks/pickup';
import prayer from '@conductor/tasks/prayer';
import { shopping } from '@conductor/plans/lib/shelves';
import thieving from '@conductor/tasks/thieving';
import wait from '@conductor/tasks/wait';
import { exact } from '@conductor/lib/intents';
import { TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import { supplyCost } from '@conductor/plans/lib/supply';

const ID = 'waterfall';
const PROTECT = 'Protect from Melee' as const;
/** Going on under attack with the prayer flicked, so that it costs no points. */
const RUN = { escape: true, flick: PROTECT, handOver: true } as const;
const PROTECT_INDEX = 14;
const RUNES = ['Air rune', 'Earth rune', 'Water rune'];

const AMULET = exact("Glarial's amulet", 'it opens the way into the falls');
const URN = "Glarial's urn";
const PEBBLE = "Glarial's pebble";
const BOOK = 'Book on baxtorian';
const KEY = 'A key';

const surface = posZ.lt(6400);
const inCellar = inBox(2505, 2555, 9550, 9590);
const behindGate = inBox(2505, 2520, 9576, 9590);
const inTomb = inBox(2520, 2565, 9805, 9850);
const inFalls = inBox(2560, 2612, 9855, 9925);
const pillarRoom = inBox(2560, 2575, 9902, 9925);
const chaliceRoom = inBox(2596, 2612, 9898, 9925);
const onMountain = inBox(2816, 2880, 3424, 3530, 0);
const onIsland = inBox(2510, 2514, 3476, 3481);
const onIslet = inBox(2511, 2513, 3465, 3468);
const onLedge = inBox(2510, 2512, 3462, 3464);

const praying: Cond = v => v.state.prayers.activePrayers[PROTECT_INDEX] === true;
/** Too few for the falls, whose shadow spiders halve the points with each attack. */
const drained: Cond = v => v.state.prayers.prayerPoints < 40;
const runes =
    (n: number): Cond =>
    v =>
        RUNES.every(r => v.inv(r) >= n);
/** East of White Wolf Mountain, where a begun quest has no business but what a death lost. */
const east = all(surface, posX.gt(2880));
/** The falls' kit is not whole. */
const short = any('!Rope', not(runes(6)));
const BETTY = { npc: 'Betty', title: "Betty's Magic Emporium.", at: { x: 3012, z: 3259 } };
/** Betty was asked, and did not have all or was too dear: a rune costs 4 coins from a full shelf and 24 from an empty one. */
const scarce: Cond = v => v.runs('buy-runes') + v.runs('again-runes') > 0;
const missing = (v: PlanView, r: string) => Math.max(0, 6 - v.inv(r));
/** What the kit still costs: Ned's rope, and Betty's runes. The Air runes left over are in the bank. */
const kitCost = (v: PlanView) =>
    (v.inv('Rope') > 0 ? 0 : 15) +
    supplyCost(
        v,
        RUNES.filter(r => r !== 'Air rune' || v.timesDone('again-bank') > 0).map(r => ({ item: r, count: 6 })),
        BETTY,
    );
/** At the counter with the rope the coins come from Port Sarim's Man (`runeCoins`), not from Lumbridge again. */
const poor: Cond = v => v.inv('Coins') < kitCost(v) && !(scarce(v) && v.inv('Rope') > 0);
/** With the 5 coins of the next leg's Khali brew (fight-arena), which a full shelf's prices leave over. */
const shortOfRunes: Cond = v => scarce(v) && v.inv('Coins') < kitCost(v) + 5;
const TOMBSTONE = [2560, 3444] as const;
const atTombstone = { x: TOMBSTONE[0], z: TOMBSTONE[1], radius: 4 };
const runesLying = (v: PlanView) => v.state.groundItems.filter(g => RUNES.includes(g.name) && inArea(atTombstone, g));
/** Looks for the dropped runes in all, of up to 110 ticks each: they lie there for 300. */
const RUNE_LOOKS = 6;
/**
 * Two looks for the dropped runes and they are not there; or three, and none lying there may be taken: a player stands on
 * them, a rune is his, or the bot logged in again and cannot tell its own (`unseen`), which no wait clears.
 */
const runesGone = all(not(runes(6)), v => {
    const looks = v.runs('take-runes');
    const lying = runesLying(v);
    if (looks >= RUNE_LOOKS) return true;
    return looks >= 3 ? !lying.some(g => mayTake(v.state, g)) : looks === 2 && lying.length === 0;
});
/**
 * With another player about, a take is refused until the tile has been watched for 101 ticks (lib/hidden-drops.ts):
 * the runes outlast that. The giants there hit through a prayer run dry, so it is flicked for as long.
 */
const takeRunes = (v: PlanView) => {
    const lying = runesLying(v);
    return {
        area: atTombstone,
        items: RUNES.map(r => ({ item: r, count: 6 })),
        // the tomb's last attacker still reads as one for a few ticks up here
        ignoreAttackers: true,
        maxWaitTicks: lying.length > 0 ? 110 : 5,
        ...(praying(v) && lying.some(g => !mayTake(v.state, g)) ? { protect: PROTECT } : {}),
    } as const;
};
/**
 * Pillar `i` has its `rune`: it took or refused one in this run, or enough of the six are spent (the pillars fill in
 * order, so each rune spent is a pillar full from the first on, more when some were full before a death).
 */
const pillarFull = (v: PlanView, rune: string, i: number) => v.count(`${rune} on ${i}`) > 0 || v.inv(rune) < 6 - i;
const anyRune = any(...RUNES.map(held));
/** Hudon was spoken to (the raft's own dialog, or his), which the bookcase asks for. */
const hudon = any(saidPage(/maybe i could help|i'm fine alone/i), written(ID, /I found Hudon a short raft ride/));
const banked: Cond = v => v.timesDone('start-bank') > 0;
/** The book's reading is a stage, and Golrie's crate gives nothing before it. */
const readBook = any(
    just('read-book'),
    v => v.timesDone('read-book') > 0,
    written(ID, /I found a book in the tourist office/),
);

/** Coins for a scarce shelf's prices from the Man 22 tiles south of Betty. */
const runeCoins = (name: string, when: Cond) =>
    task(
        name,
        thieving,
        { npc: 'Man', area: { x: 3014, z: 3237, radius: 13 }, food: TUTORIAL_FOOD },
        [when, 'Rope', shortOfRunes],
        { until: not(shortOfRunes) },
    );
/** What a visit did not get is asked for again: an empty shelf gets a rune back every 10 ticks, and others want it too. */
const RUNES_AGAIN = { maxFails: 20, onFail: 'retry' } as const;
/** Where the runes go next: from another shop the way there is not back by Betty. */
const MOUNTAIN_FOOT = { x: 2874, z: 3430 };
const missingRunes = (v: PlanView) => ({
    npc: BETTY.npc,
    at: BETTY.at,
    buy: RUNES.filter(r => missing(v, r) > 0).map(r => ({ item: r, count: missing(v, r), minCount: 1 })),
});

const drinkIn = (name: string, x: number, z: number, when: If) =>
    op(name, 'Altar', '^Pray', [x, z], when, { skip: 2, flick: PROTECT });

/** Protect from Melee as the hostile place is entered; off once out of it. */
const protect = (name: string, on: boolean, when: If) =>
    task(name, prayer, on ? { on: [PROTECT], handOver: true } : { off: [PROTECT] }, when, { skip: 3 });

const PILLARS = [
    [2562, 9910, 2563],
    [2562, 9912, 2563],
    [2562, 9914, 2563],
    [2569, 9910, 2568],
    [2569, 9912, 2568],
    [2569, 9914, 2568],
] as const;

export default questSteps(ID, {
    name: 'waterfall-rush',
    description:
        'Waterfall Quest from nothing at 10 Hitpoints: Protect from Melee, no gear, runes dropped at the tomb.',
    requires: {
        'Prayer 43+ (Protect from Melee; Restless Ghost gives it)': v => v.level('Prayer') >= 43 || v.questDone(ID),
    },
    // with the 25 banked ones, for a rope (15) and two runes (8)
    needs: [{ item: 'Coins', count: FIRST_COINS }],
    needsUnless: any(begun(ID), 'Rope'),
    until: all(finished(ID), surface),
    fails: { retry: 3 },
    flags: {
        runes: any(runes(1), 'A key'),
        rope: 'Rope',
        hudon,
        book: BOOK,
        read: readBook,
        pebble: PEBBLE,
        amulet: AMULET,
        urn: URN,
        cellar: inCellar,
        tomb: inTomb,
        falls: inFalls,
    },
    steps: [
        cont('dialog', [dialogOpen, not(inFalls)], { skip: true, handOver: true }),
        // --- out, the quest done: the Chalice's flood is refused then, so the doors and the barrel ---
        stage(
            [finished(ID), not(surface)],
            // before the walk, not on it: the walk is one phase, and the giants and spiders by the key doors hit for 5
            protect('out-protect', true, not(praying)),
            go('out', { x: 2527, z: 3413, level: 0 }, undefined, {
                p: { flee: true, flick: PROTECT, met: [`quest:${ID}>=8`] },
            }),
        ),
        // --- the falls ---
        stage(
            [inFalls, not(finished(ID))],
            use('chalice', URN, 'Chalice of eternity', [2603, 9912, 1, 0], [URN, chaliceRoom, `!${AMULET}`], {
                ...RUN,
            }),
            stage(
                [pillarRoom, AMULET],
                protect('falls-off', false, praying),
                // a pillar short of a rune drops a boulder for 20; runes left over are those full pillars refused
                use(
                    'statue',
                    AMULET,
                    'Statue of Glarial',
                    [2565, 9915, 1, 0],
                    v => RUNES.every(r => PILLARS.every((_, i) => pillarFull(v, r, i))),
                    {
                        ...RUN,
                        expect: 'ground raises',
                    },
                ),
                // A rune a phase: a pillar refuses a rune it already has, so one half done gets only what it lacks.
                ...PILLARS.flatMap(([x, z, stand], i) =>
                    RUNES.map(rune =>
                        use(
                            `pillar-${i + 1}-${rune.split(' ')[0]!.toLowerCase()}`,
                            rune,
                            'Pillar',
                            [stand, z, 1, 0],
                            v => !pillarFull(v, rune, i),
                            {
                                on: [x, z],
                                ...RUN,
                                expect: 'You place the rune on the stand|You remember putting that type of rune',
                                // either line ends it with the rune on the pillar
                                counts: r => (r.status === 'done' ? [`${rune} on ${i}`] : []),
                            },
                        ),
                    ),
                ),
            ),
            protect('falls-on', true, [not(praying), not(pillarRoom), not(chaliceRoom)]),
            use('door2', KEY, 'Door', [2566, 9901, 1, 0], [KEY, inBox(2560, 2575, 9894, 9901)], {
                on: [2566, 9901],
                ...RUN,
                expect: 'you open the door and walk through',
            }),
            use('door1', KEY, 'Door', [2568, 9893, 1, 0], [KEY, posZ.le(9893)], {
                on: [2568, 9893],
                ...RUN,
                expect: 'you open the door and walk through',
            }),
            op('key-crate', 'Crate', '^Search$', [2588, 9888, 1, 0], `!${KEY}`, {
                on: [2589, 9888],
                ...RUN,
                expect: 'large key',
            }),
        ),
        // --- after a death, or the dropped runes gone: a new kit, from Lumbridge by Draynor to Port Sarim ---
        stage(
            [begun(ID), not(finished(ID)), east, short],
            protect('again-off', false, [praying, any(poor, posX.le(3104))]),
            // with no food it stands still for its Hitpoints when they are low
            task(
                'again-coins',
                thieving,
                { npc: 'Man', area: { x: 3222, z: 3218, radius: 10 }, food: TUTORIAL_FOOD },
                poor,
                {
                    until: not(poor),
                },
            ),
            protect('again-jail-on', true, [not(praying), posX.gt(3110)]),
            go('again-past-jail', { x: 3098, z: 3246, level: 0 }, posX.gt(3104), {
                tol: 3,
                p: { flee: true, flick: PROTECT },
            }),
            bank(
                'again-bank',
                place('bank:draynor-bank').area(4),
                {
                    keep: [...RUNES, 'Coins', 'Rope', ...TUTORIAL_FOOD, AMULET, URN, PEBBLE, BOOK, KEY],
                    take: [upTo('Coins', 70), upTo('Rope', 1), ...RUNES.map(r => upTo(r, 6))],
                },
                did('again-bank').none,
                { optionalItems: ['Coins', 'Rope', ...RUNES] },
            ),
            talk('again-rope', who('Ned', [3100, 3258, 3, 0]), '!Rope', { ch: ['some rope', 'sell me some rope'] }),
            runeCoins('again-rune-coins', not(runes(6))),
            raw(c =>
                shopping(
                    missingRunes,
                    { name: 'again-runes', when: staged(c, held('Rope')), ...RUNES_AGAIN },
                    MOUNTAIN_FOOT,
                ),
            ),
        ),
        // whole again: over the mountain with the prayer on
        go('again-foot', { x: 2874, z: 3430, level: 0 }, [begun(ID), not(finished(ID)), east, not(short)]),
        // From the book to the falls it stays on, flicked on the walks: hill giants (28) stand by the cellar's ladder and
        // moss giants (42) by the tombstone, and two hits kill 10 Hitpoints.
        // what is held shows the book was read too: after a restart the journal comes only further down
        protect('surface-on', true, [any(readBook, PEBBLE, AMULET, URN), surface, not(finished(ID)), not(praying)]),
        protect('surface-off', false, [surface, praying, banked, not(readBook), not(onMountain)]),
        stage(
            [AMULET, URN],
            stage(
                onLedge,
                op('ledge', 'Ledge', '^Open$', undefined, undefined, { on: [2511, 3464], expect: 'walk through' }),
            ),
            use('rope-tree', 'Rope', 'Dead tree', [2512, 3466], onIslet, { on: [2512, 3465], unreachable: true }),
            use('rope-rock', 'Rope', 'Rock', [2512, 3477], onIsland, {
                on: [2512, 3468],
                unreachable: true,
                // another player's rope hangs there for 8 ticks
                lone: true,
            }),
            raw(c =>
                phase(pickup, takeRunes, {
                    name: 'take-runes',
                    when: staged(c, surface, not(east), not(runes(6)), not(runesGone)),
                    onFail: 'retry',
                    // `runesGone` ends it first
                    maxFails: RUNE_LOOKS + 1,
                }),
            ),
            go('back-for-runes', { x: 3222, z: 3218, level: 0 }, [surface, not(east), runesGone], {
                tol: 4,
                p: { flee: true, flick: PROTECT },
            }),
            go('to-raft', { x: 2512, z: 3478, level: 0 }, [surface, not(onIsland), not(onIslet), not(onLedge)], {
                tol: 1,
                p: { flee: true, flick: PROTECT, met: [`quest:${ID}>=1`] },
            }),
        ),
        // --- Glarial's tomb ---
        stage(
            inTomb,
            protect('tomb-on', true, not(praying)),
            up('tomb-up', [2555, 9844], [AMULET, URN], { ...RUN }),
            op('tomb-urn', 'Tomb of glarial', '^Search$', [2541, 9811], [AMULET], {
                ...RUN,
                expect: 'take the urn|nothing of interest',
            }),
            op(
                'tomb-chest',
                '^Open chest$',
                '^Search$',
                [2530, 9845],
                v => v.state.nearbyLocs.some(l => l.name === 'Open chest'),
                {
                    ...RUN,
                    expect: 'small amulet',
                },
            ),
            // the lid changes a tick after the animation that ends `tomb-lid`
            task('tomb-lid-lifts', wait, { ticks: 2, inFight: true }, just('tomb-lid')),
            op('tomb-lid', 'Closed chest', '^Open$', [2530, 9845], undefined, { ...RUN }),
        ),
        stage(
            [PEBBLE, surface],
            // the giants here may be on the bot as it goes down: waited out, the prayer drains unflicked for the whole wait
            use('tombstone', PEBBLE, 'Tombstone of glarial', TOMBSTONE, not(anyRune), { ...RUN }),
            // walked to first: the drop is where the bot stands
            drop(
                'drop-runes',
                RUNES.map(r => ({ item: r, count: 1 })),
                [anyRune, inBox(2558, 2562, 3442, 3446)],
            ),
            drinkIn('altar-ardougne', 2616, 3309, [drained, not(just('to-tomb')), inBox(2505, 2660, 3100, 3322)]),
            go('to-tomb', { x: 2560, z: 3444, level: 0 }, undefined, { tol: 1, p: { flee: true, flick: PROTECT } }),
        ),
        // --- Golrie's cellar ---
        stage(
            inCellar,
            // before every walk in here: begun again with the pebble, the prayer is off among the hobgoblins
            protect('cellar-on', true, [not(praying), not(behindGate)]),
            stage(
                [PEBBLE, `!${KEY}`],
                up('cellar-up', [2533, 9556], not(behindGate), { ...RUN }),
                op('gate-out', 'Door', '^Open$', [2515, 9577], behindGate, { on: [2515, 9575], ...RUN }),
            ),
            stage(
                behindGate,
                // His script closes the dialog while it looks through the junk and as he takes the key, and any step
                // cancels it: stand still until its next page, or the pebble held and the key gone.
                task('golrie-junk', wait, { ticks: 8, inFight: true }, just('golrie', 'dialog'), {
                    until: any(dialogOpen, all(PEBBLE, `!${KEY}`)),
                }),
                task(
                    'golrie',
                    interact,
                    { target: 'npc', name: '^Golrie$', option: '^Talk-to$', escape: true, handOver: true },
                    KEY,
                ),
            ),
            use('gate-in', KEY, 'Door', [2515, 9575, 1, 0], [KEY, not(behindGate)], { on: [2515, 9575], ...RUN }),
            op('cellar-crate', 'Crate', '^Search$', [2548, 9566], undefined, {
                on: [2548, 9565],
                ...RUN,
                expect: 'large key',
            }),
        ),
        // Only here: by now every hostile place has had its prayer, and the stages above ride on what is held.
        readJournal(ID, 'almera'),
        stage([readBook, surface], down('cellar-down', [2533, 3156], undefined, { ...RUN })),
        // --- Hadley's house ---
        item('read-book', BOOK, '^Read$', [BOOK, surface, not(readBook)]),
        stage(
            [begun(ID), surface],
            search('bookcase', 'Bookcase', [2519, 3427, 1, 1], [hudon, not(onIsland)], {
                on: [2520, 3426],
                expect: 'Book on Baxtorian',
            }),
            op('swim', 'Rock', '^Swim', [2512, 3477], [onIsland, hudon], {
                on: [2512, 3468],
                unreachable: true,
                expect: 'washed downstream',
                lone: true,
            }),
            task(
                'hudon',
                interact,
                {
                    target: 'npc',
                    name: '^Hudon$',
                    option: '^Talk-to$',
                    unreachable: true,
                    at: { x: 2512, z: 3478, tolerance: 1 },
                },
                [onIsland, not(hudon)],
                { skip: 3 },
            ),
            go('to-hudon', { x: 2512, z: 3478, level: 0 }, not(onIsland), { tol: 1, p: { met: [`quest:${ID}>=1`] } }),
        ),
        // --- over White Wolf Mountain, whose wolves (25-38) kill 10 Hitpoints before Catherby ---
        stage(
            [not(finished(ID)), onMountain, runes(6)],
            protect('mountain-on', true, not(praying)),
            go('mountain', { x: 2809, z: 3441, level: 0 }, undefined, { p: { flee: true, flick: PROTECT } }),
        ),
        // --- the start: 25 coins from the bank, 2 Earth runes, food, a rope ---
        stage(
            not(begun(ID)),
            talk('almera', who('Almera', [2522, 3496, 2]), ['Rope', runes(6), posX.lt(2816)], {
                ch: ['How can I help'],
            }),
            go('mountain-foot', { x: 2874, z: 3430, level: 0 }, runes(6)),
            // Ned's rope is 15 coins and on the way; Aemad's is 100 ticks round by Ardougne
            runeCoins('rune-coins', banked),
            raw(c =>
                shopping(
                    missingRunes,
                    {
                        name: 'buy-runes',
                        when: staged(c, all(banked, held('Rope'), not(runes(6)))),
                        ...RUNES_AGAIN,
                    },
                    MOUNTAIN_FOOT,
                ),
            ),
            talk('rope', who('Ned', [3100, 3258, 3, 0]), [banked, '!Rope'], {
                ch: ['some rope', 'sell me some rope'],
            }),
            // the walk to the bank passes the jail, whose guards (26) took 4 of the 10 Hitpoints
            protect('jail-on', true, [not(praying), posX.gt(3110)]),
            go('past-jail', { x: 3098, z: 3246, level: 0 }, posX.gt(3104), {
                tol: 3,
                p: { flee: true, flick: PROTECT },
            }),
            bank('start-bank', place('bank:draynor-bank').area(4), {
                keep: ['Earth rune', 'Water rune', 'Coins', ...TUTORIAL_FOOD, 'Rope'],
                take: [upTo('Coins', 60), upTo('Air rune', 6)],
            }),
        ),
    ],
});
