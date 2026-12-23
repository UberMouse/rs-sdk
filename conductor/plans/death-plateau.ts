// Death Plateau (server/content/scripts/quests/quest_death, id death; varps death_equiproom 0-70 and death_map).
// The quest tab shows none/started/done only, so stages ride on held items, position and the dialog history.
//   Denulth (2896,3528) starts it -> Eohric (castle, upstairs 2902,3565) -> Harold's bedroom (upstairs in the Toad and
//   Chicken inn, door 2906,3543 knocks) -> Eohric again -> Asgarnian ale (the inn bar) -> Harold: the ale and the dice
//   game (bet 1000; a win over Harold's gold gives the IOU) -> read the IOU (Combination) -> five Stone balls (ground
//   at 2893,3561-3565) used on the Stone mechanisms, blue/yellow/red/purple/green in the order the Combination gives.
//   Saba (cave, entrance 2857,3578) -> Tenzing (hut 2820,3556, front door knocks) -> Dunstan (2919,3574) -> Denulth
//   (certificate) -> Dunstan (certificate + Iron bar + Climbing boots = Spiked boots) -> Tenzing (boots, 10 Bread,
//   10 Trout) -> Secret way map -> walk the secret path north-east of the hut -> Denulth (map + Combination).
// Start save: lib:death-plateau-start (Burthorpe, 5000 coins, 10 Bread, 10 Trout, 1 Iron bar, scimitar worn).
// Restart-safe: progress is read from held items, position, the dialog and message history and the quest journal; run
// counts only gate the shopping before the quest and the journal read.
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import { exact, PICKAXE } from '@conductor/lib/intents';
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    raw,
    all,
    any,
    buy,
    type Cond,
    floor,
    get,
    go,
    inBox,
    inv,
    item,
    not,
    op,
    posX,
    posZ,
    questSteps,
    ran,
    refit,
    readJournal,
    said,
    started,
    talk,
    task,
    total,
    use,
    who,
    within,
    written,
} from '@conductor/plans/lib/quest-steps';
import { HUT_WAY, SECRET_PATH } from '@conductor/plans/lib/secret-path';
import bank from '@conductor/tasks/bank';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import mining from '@conductor/tasks/mining';
import smithing from '@conductor/tasks/smithing';
import prayer from '@conductor/tasks/prayer';
import shop from '@conductor/tasks/shop';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';
import { atStall, EAST_OF_STALL, STALL, stallFull } from '@conductor/plans/knights-99';
import { BREAD, CLIMBING_BOOTS, STALL_FOOD, TROUT } from '@conductor/plans/lib/named';

/** What the stall gives besides Bread. */
const OTHER_LOOT = STALL_FOOD.filter(i => i !== BREAD);

const ID = 'death';
const on = started(ID);
const notStarted: Cond = v => v.quest(ID) === 'none';
const coins = inv('Coins');

// --- places ---
const haroldsRoom = inBox(2905, 2906, 3535, 3543, 1);
const bar = inBox(2902, 2910, 3534, 3541, 0);
const hut = inBox(2815, 2822, 3552, 3559, 0);
const cave = all(posX.lt(2400), posZ.gt(4000));
const northSide = any(inBox(-Infinity, 2822, 3563, 3612, 0), inBox(2812, 2872, 3585, 3612, 0));

// --- what is behind: held items, the dialog and message markers, and the quest journal, which outlives a restart
//     (stages only go up) ---
const says = (re: RegExp) => written(ID, re);
const noItem = (...names: string[]) => total(...names.map(n => inv(n))).none;
const toCombination = any('Iou', 'Combination');
// The early talks chain: each marker implies the earlier ones, so one that slid out of the ~20-page dialog history is
// still known. The ale is handed over in the first game's conversation; later games follow a lost bet.
/** The coins after the ale: the 5000 of the start save less its 2 gp. */
const START_COINS = 4998;
const aleGiven = any(
    'Asgarnian ale',
    toCombination,
    said(/hit the spot/i),
    says(/bought the guard a drink/),
    // not after a death, which takes the coins too
    all(coins.lt(START_COINS), ran('refit').none),
);
const eohricAgain = any(
    said(/open up after a drink|got in trouble a few times/i),
    says(/buy the guard a drink/),
    aleGiven,
);
const haroldAsked = any(said(/don't want to talk about it/i), says(/wouldn't talk to me/), eohricAgain);
const eohricAsked = any(said(/Harold is staying at the/i), says(/Eohric said that/), haroldAsked);
const gambling = all(eohricAgain, not(toCombination));
/** Harold owes the IOU: he writes another when the account has neither it nor the Combination. */
const iouGiven = says(/gambled with the guard until/);
const unlocked = any(said(/equipment room door has unlocked/i), says(/unlocked the door/));
const sabaDone = any(
    said(/Where does this Sherpa live|it can't be far as he used/i),
    says(/there is a sherpa living|found the sherpa's house/),
    CLIMBING_BOOTS,
    'Spiked boots',
    'Certificate',
    'Secret way map',
);
const smithyDeal = any(
    said(/on one condition|have a deal/i),
    says(/Dunstan will help me|given Dunstan the certificate/),
    'Certificate',
    'Spiked boots',
    'Secret way map',
);
/** Dunstan has the certificate; the boots are still his to spike. */
const certGiven = any(said(/You give Dunstan the certificate/i), says(/given Dunstan the certificate/));
/** Tenzing has asked for the spikes and handed over his boots, which a death takes. */
const bootsGiven = says(/found the sherpa's house/);
const scouted = any(
    said(/no trolls on the secret path|trolls haven't found the path/i),
    says(/I have found another way up/),
);

const askTenzing = all(
    on,
    sabaDone,
    noItem(CLIMBING_BOOTS, 'Spiked boots', 'Certificate', 'Secret way map'),
    not(smithyDeal),
    not(bootsGiven),
);
/** Tenzing has the three; he gives the map in the same talk, and again when that was cut short or a death took it. */
const paid = any(said(/You give Tenzing the loaves/i), says(/gave Tenzing the ten loaves/));
const payTenzing = all(on, any(all('Spiked boots', inv(BREAD).ge(10), inv(TROUT).ge(10)), paid), '!Secret way map');
/** What Tenzing wants is still to be brought. */
const unpaid = all('!Secret way map', not(paid), not(scouted));
/** He gives another pair, but only once Dunstan has the certificate. */
const lostBoots = all(on, certGiven, unpaid, noItem(CLIMBING_BOOTS, 'Spiked boots'));

const MISSILES = 'Protect from Missiles';
const missiles = (v: PlanView) => prayerActive(v.state, prayerIndex(MISSILES) ?? -1);
const prayerPoints = (v: PlanView) => v.state.skills.find(k => k.name === 'Prayer')?.level ?? 0;
/** East of this on the secret path the Thrower Trolls are within a few tiles of their throwing range. */
const EXPOSED_X = 2842;
/** The path's waypoint (2836,3601): where the walk back leaves the exposed stretch. */
const PATH_CLEAR = 6;

// --- what the bank was short of, before the quest starts or after a death ---
const supplied = any(
    all(notStarted, ran('supplies').some),
    // the coins spent on them come after the dice
    all(on, ran('refit').some, unpaid, any('Combination', unlocked)),
);
const needIron = all(supplied, '!Iron bar', '!Spiked boots');
const needTrout = all(supplied, inv(TROUT).lt(10));
const needRawTrout = all(needTrout, total(inv(TROUT), inv('Raw trout')).lt(10));
const LEFTOVERS = /^(Raw salmon|Salmon|Iron ore|Feather|Fly fishing rod)$|pickaxe$/i;
const KEPT = [
    'Coins',
    TROUT,
    'Iron bar',
    BREAD,
    'Law rune',
    'Air rune',
    'Water rune',
    'Combination',
    CLIMBING_BOOTS,
    'Spiked boots',
    'Certificate',
];
const IRON_MINE = { x: 2980, z: 3240, radius: 14 };
const FURNACE = { x: 2975, z: 3368, radius: 5 };
const TROUT_RIVER = { x: 3239, z: 3248, radius: 10 };
const COOKING_POT = { x: 3232, z: 3238, radius: 5 };

// Up to `count` held in all: the supplies bank runs again (the coins are topped up after a purchase).
const topUp = (name: string, count: number) => ({ item: name, count, upTo: true, fillTo: { items: [name], count } });

const DENULTH = who('Denulth', [2896, 3526, 2]);
const EOHRIC = who('Eohric', [2902, 3565, 2, 1]);
const HAROLD = who('Harold', [2905, 3539, 2, 1]);
const DUNSTAN = who('Dunstan', [2919, 3573, 2]);
// No spot: the door closes behind the bot and a walk into the hut knocks again; the talk starts from the door tile.
const TENZING = { npc: '^Tenzing$' };

// Harold's gold is 100 plus what he has won, i.e. 100 + (START_COINS - coins), and a win beats it for the IOU only with a
// bet above it: one band of coins held per bet. More than START_COINS held: the plain 1000 bet.
const BETS = [
    { bet: 101, min: START_COINS, max: START_COINS },
    { bet: 202, min: START_COINS - 101, max: START_COINS - 1 },
    { bet: 404, min: START_COINS - 303, max: START_COINS - 102 },
    { bet: 808, min: START_COINS - 707, max: START_COINS - 304 },
    { bet: 1000, min: 1000, max: START_COINS - 708 },
    { bet: 1000, min: START_COINS + 1, max: 1e9 },
];

// The Stone balls, their mechanism tiles and the z of their own spawn (x 2893).
const BALLS = [
    { colour: 'blue', id: 3110, x: 2894, z: 3562, spawnZ: 3564 },
    { colour: 'yellow', id: 3111, x: 2895, z: 3562, spawnZ: 3561 },
    { colour: 'red', id: 3109, x: 2894, z: 3563, spawnZ: 3565 },
    { colour: 'purple', id: 3112, x: 2895, z: 3563, spawnZ: 3563 },
    { colour: 'green', id: 3113, x: 2895, z: 3564, spawnZ: 3562 },
];
type Ball = (typeof BALLS)[number];
const holds =
    (b: Ball): Cond =>
    v =>
        v.state.inventory.some(i => i.id === b.id);
const placed = (b: Ball) => (v: PlanView) => v.state.groundItems.some(g => g.id === b.id && g.x === b.x && g.z === b.z);

const haroldsDoor = (name: string, when: Cond) =>
    // From the 1-wide hall north of the bedroom doors (z 3544); the stairs up land in the room at (2914,3542).
    op(name, 'Door', 'Open', [2906, 3544, 1, 1], when, { on: [2906, 3543, 1] });

export default questSteps(ID, {
    name: 'death-plateau',
    spells: false, // on foot until a cast here has been played (conductor/docs/plans.md)
    description:
        'Death Plateau: Denulth, Eohric, Harold (ale, dice for the IOU), the stone-ball door puzzle, Saba, Tenzing, Dunstan (spiked boots), the secret path, Denulth.',
    // The story markers (they only go up); the gambling and walking cycles do not count.
    flags: {
        eohric: eohricAsked,
        harold: haroldAsked,
        eohric2: eohricAgain,
        ale: aleGiven,
        unlocked,
        saba: sabaDone,
        smithy: smithyDeal,
        scouted,
        boots: any('Spiked boots', 'Secret way map'),
    },
    dialog: true,
    // What only the bank gives: the stake.
    bankNeeds: [{ item: 'Coins', count: 5000 }],
    needsUnless: v => v.quest(ID) !== 'none',
    steps: [
        readJournal(ID, 'start'),
        // After a death: the stake for the dice, or what Tenzing and Dunstan still have to get.
        refit(
            { x: 2946, z: 3369, radius: 5 },
            [
                ['Coins', 5000],
                [BREAD, 10],
                [TROUT, 10],
                ['Iron bar', 1],
            ],
            [
                on,
                unpaid,
                any(
                    inv(TROUT).lt(10),
                    all('!Iron bar', '!Spiked boots'),
                    all(not(toCombination), not(iouGiven), coins.lt(1000)),
                ),
            ],
        ),
        // The dice game's stake, the trout Tenzing takes and the iron bar Dunstan spikes the boots with, from the bank before the
        // quest starts (they are used up on the way, so a resumed run must not fetch them again).
        task(
            'supplies',
            bank,
            {
                kit: [
                    { item: 'Coins', count: 5000 },
                    // a Falador Teleport, when the bank holds the runes, and the pickaxe an Iron bar may need
                    { item: '^Law rune$', count: 1, optional: true },
                    { item: '^Air rune$', count: 3, optional: true },
                    { item: '^Water rune$', count: 1, optional: true },
                    { item: PICKAXE, count: 1, optional: true },
                ],
                withdraw: [topUp(TROUT, 10), topUp('Iron bar', 1), topUp('Fly fishing rod', 1), topUp('Feather', 30)],
            },
            // again only once nothing is left to buy or make: a shop trip must not send the bot back after each coin
            [notStarted, any(ran('supplies').none, all(coins.lt(5000), 'Iron bar', inv(TROUT).ge(10)))],
            // without the runes the way is walked; what the bank lacks of the Trout and the bar is made below
            {
                optionalItems: ['Law rune', 'Air rune', 'Water rune', TROUT, 'Iron bar', 'Fly fishing rod', 'Feather'],
            },
        ),
        // No leg of the route guarantees Dunstan's Iron bar: one not banked is mined at Rimmington and smelted at
        // Falador (a smelt fails half the time, so three ores are mined).
        buy(
            'pickaxe',
            'Bob',
            { x: 3232, z: 3203, level: 0 },
            [{ item: exact('Bronze pickaxe', 'the cheapest Bob sells, for three ores'), count: 1 }],
            [needIron, inv('Iron ore').none, v => v.held(PICKAXE) === 0],
        ),
        task('mine-iron', mining, { rock: 'iron', onFull: 'stop', area: IRON_MINE }, [needIron, inv('Iron ore').none], {
            until: inv('Iron ore').ge(3),
        }),
        task('smelt-iron', smithing, { mode: 'smelt', bar: 'iron', area: FURNACE }, [needIron, inv('Iron ore').some], {
            until: inv('Iron bar').some,
        }),
        // Nor Tenzing's ten cooked Trout: what is short is lured and cooked at Lumbridge (Fishing 20, Cooking 15).
        buy(
            'fishing-gear',
            'Gerrant',
            { x: 3013, z: 3225, level: 0 },
            [
                { item: 'Fly fishing rod', count: 1 },
                { item: 'Feather', count: 30 },
            ],
            [needRawTrout, any(inv('Fly fishing rod').none, inv('Feather').none)],
        ),
        task('lure-trout', fishing, { method: 'lure', onFull: 'stop', area: TROUT_RIVER }, needRawTrout, {
            until: total(inv(TROUT), inv('Raw trout')).ge(10),
        }),
        task('cook-trout', cooking, { food: 'Raw trout', area: COOKING_POT, dropBurnt: true }, [
            needTrout,
            inv('Raw trout').some,
        ]),
        // What the making left behind would crowd out Tenzing's bread.
        task('clear-made', bank, { depositAllExcept: KEPT }, [
            supplied,
            any('Iron bar', 'Spiked boots'),
            inv(TROUT).ge(10),
            v => v.state.inventory.some(i => LEFTOVERS.test(i.name)),
        ]),
        // The bread earlier legs banked: from the bank stood in, before the walk north.
        task(
            'banked-bread',
            bank,
            { withdraw: [topUp(BREAD, 10)] },
            [notStarted, '!Bread', (v: PlanView) => (v.bank(BREAD) ?? 0) > 0],
            { optionalItems: [BREAD] },
        ),
        // A long way off the bot casts Falador Teleport when it holds the runes and it is the shorter way.
        go('to-denulth', { x: 2897, z: 3530, level: 0 }, [notStarted, not(within(2897, 3530, 60))], {
            tol: 5,
            p: { spells: true },
        }),
        // What is short of the ten bread Tenzing takes, until he has: the Ardougne baker's stall sells them (12 gp). It holds
        // ten, one back in 100 ticks, and the square is full of players: each visit takes what is there or waits for a loaf,
        // and where others are quicker the rest is stolen from the stall beside him, as knights-99 steals its food.
        raw(c => {
            const short = all(...c.stage, on, any('Combination', unlocked), inv(BREAD).lt(10), unpaid);
            const steals = (v: PlanView) => short(v) && (v.count('no-bread') > 0 || v.coins < 120);
            return [
                phase(
                    items,
                    v => ({
                        drop: OTHER_LOOT.filter(i => v.inv(i) > 0).map(i => ({ item: i, count: v.inv(i) })),
                    }),
                    {
                        name: 'drop-cakes',
                        when: v => steals(v) && v.free === 0 && OTHER_LOOT.some(i => v.inv(i) > 0),
                    },
                ),
                phase(
                    travel,
                    {
                        to: { x: EAST_OF_STALL.x, z: EAST_OF_STALL.z, level: 0 },
                        tolerance: EAST_OF_STALL.radius,
                        flee: true,
                    },
                    { name: 'to-stall', when: v => steals(v) && !atStall(v) },
                ),
                phase(
                    interact,
                    { target: 'loc', name: "^Baker's stall$", option: '^Steal', tile: STALL, escape: true },
                    { name: 'steal-bread', when: v => steals(v) && stallFull(v), onFail: 'retry', maxFails: 20 },
                ),
                phase(
                    wait,
                    { ticks: 100, orFail: true },
                    { name: 'stall-refill', when: steals, until: v => stallFull(v) },
                ),
                phase(
                    shop,
                    v => ({
                        npc: 'Baker',
                        at: { x: 2656, z: 3314, level: 0 },
                        buy: [{ item: BREAD, count: 10 - v.inv(BREAD), minCount: 1 }],
                    }),
                    {
                        name: 'buy-bread',
                        when: short,
                        onFail: 'continue',
                        counts: r => (r.status === 'failed' ? ['no-bread'] : []),
                    },
                ),
            ];
        }),
        // From Lumbridge, after a death: the steps below walk from Burthorpe.
        go('back-to-burthorpe', { x: 2897, z: 3530, level: 0 }, [on, floor(0), not(cave), posX.ge(3000)], { tol: 5 }),

        // --- the end ---
        talk('finish', DENULTH, [on, 'Secret way map', 'Combination', scouted, not(northSide), posX.ge(2878)]),
        // The way between the hut and Burthorpe that is known to work (cave loop): a talk walking it direct sticks at (2864,3567).
        go(
            'to-burthorpe',
            { x: 2880, z: 3556 },
            [on, scouted, 'Secret way map', not(northSide), floor(0), posX.lt(2878), posZ.lt(3600)],
            {
                tol: 2,
                p: { waypoints: HUT_WAY.toReversed() },
            },
        ),
        // --- the secret path: out by the stile, north along the corridor x=2817 and the cliff edge to the zone at
        //     (2864..2871,3608..3615), and straight back. The troll camp (z<=3600, x 2851-2876) lies south of the path
        //     behind cliffs; a plain travel to the zone could route through it, so every leg has waypoints.
        op('stile-out', 'Stile', 'Climb-over', [2817, 3564, 1], [on, scouted, northSide, posZ.lt(3568)]),
        // The path's east end passes the Thrower Trolls' reach: Protect from Missiles is on there only, both ways. Off
        // and on are a tile apart, and each walk ends clear of that tile, so neither undoes the other.
        task('missiles-on', prayer, { on: [MISSILES] }, [
            on,
            any('Secret way map', scouted),
            northSide,
            posX.ge(EXPOSED_X - 1),
            not(missiles),
            v => v.level('Prayer') >= 40 && prayerPoints(v) > 0,
        ]),
        task('missiles-off', prayer, { off: [MISSILES] }, [northSide, posX.lt(EXPOSED_X - 1), missiles]),
        go('path-back-east', SECRET_PATH[PATH_CLEAR]!, [on, scouted, northSide, posX.ge(EXPOSED_X - 1)], {
            tol: 1,
            p: { waypoints: SECRET_PATH.toReversed().slice(1, -PATH_CLEAR - 1) },
        }),
        go('path-back', { x: 2817, z: 3566 }, [on, scouted, northSide, posX.lt(EXPOSED_X - 1), posZ.ge(3568)], {
            tol: 1,
            p: { waypoints: SECRET_PATH.toReversed().slice(-PATH_CLEAR - 1) },
        }),
        go(
            'path-near',
            { x: EXPOSED_X, z: 3605 },
            [on, 'Secret way map', not(scouted), northSide, posX.lt(EXPOSED_X - 1)],
            {
                tol: 1,
                p: { waypoints: SECRET_PATH.slice(1, -3) },
            },
        ),
        go(
            'path-forth',
            { x: 2865, z: 3609 },
            [on, 'Secret way map', not(scouted), northSide, posX.ge(EXPOSED_X - 1)],
            {
                tol: 1,
                p: { waypoints: [...SECRET_PATH.slice(-3, -1), { x: 2859, z: 3609 }] },
            },
        ),
        op('stile-in', 'Stile', 'Climb-over', [2817, 3561, 1], [on, 'Secret way map', not(scouted), not(northSide)]),

        // --- Tenzing's boots, spiked by Dunstan for Denulth's certificate ---
        talk('tenzing-give', TENZING, [payTenzing, hut]),
        talk('tenzing-boots', TENZING, [lostBoots, hut]),
        op('hut-door', 'Door', 'Open', [2824, 3555, 1], [any(askTenzing, payTenzing, lostBoots), not(hut), not(cave)], {
            on: [2822, 3555],
        }),
        talk('dunstan-spikes', DUNSTAN, [on, any('Certificate', all(certGiven, CLIMBING_BOOTS))]),
        talk('denulth-cert', DENULTH, [
            on,
            smithyDeal,
            not(certGiven),
            '!Certificate',
            any(CLIMBING_BOOTS, bootsGiven),
            '!Spiked boots',
            unpaid,
        ]),
        talk('dunstan-deal', DUNSTAN, [on, any(CLIMBING_BOOTS, bootsGiven), not(smithyDeal)]),
        talk('tenzing-start', TENZING, [askTenzing, hut], { ch: ['get those for you'] }),
        op('cave-out', 'Cave Exit', '^Enter$|^Exit$|^Leave$', [2268, 4752, 2], [cave, sabaDone]),
        talk('saba', who('Saba', [2270, 4758, 2]), [cave, not(sabaDone)], { ch: ['another way up Death Plateau'] }),
        op(
            'cave-in',
            'Cave Entrance',
            'Enter',
            [2857, 3576, 1],
            [on, 'Combination', unlocked, not(sabaDone), not(cave)],
        ),

        // --- the stone-ball puzzle ---
        ...BALLS.map(b =>
            use(`place-${b.colour}`, { id: b.id }, 'Stone Mechanism', [2896, b.z, 1], [holds(b), not(placed(b))], {
                on: [b.x, b.z],
                skip: 6,
            }),
        ),
        // Each colour is taken from its own spawn tile: a circle of radius 2 around (2891, z) holds that ball alone (the next
        // spawn is 2.2 away, the placed balls at x>=2894 are out). A ball respawns at once, so a pick by count could return a
        // colour already placed.
        ...BALLS.map(b =>
            get(
                `ball-${b.colour}`,
                [2891, b.spawnZ, 2, 0],
                ['Stone ball'],
                [on, 'Combination', not(unlocked), not(holds(b)), not(placed(b))],
            ),
        ),
        item('read-iou', 'Iou', 'Read', 'Iou', { expect: 'found the combination' }),

        // --- Harold ---
        talk('harold-again', HAROLD, [haroldsRoom, gambling, iouGiven]),
        ...BETS.map(({ bet, min, max }, i) =>
            talk(`gamble-${i}`, HAROLD, [haroldsRoom, gambling, coins.ge(min), coins.le(max)], {
                ch: ['gamble'],
                p: {
                    amount: bet,
                    press: { component: 'death_dice:com_28', ready: 'Your roll', until: 'You (win|lose)' },
                },
            }),
        ),
        haroldsDoor('door-gamble', all(gambling, aleGiven, not(haroldsRoom))),
        go('to-bar', { x: 2906, z: 3539, level: 0 }, [gambling, not(aleGiven), not(haroldsRoom), not(bar)], { tol: 2 }),
        task('ale', shop, { npc: 'Tostig', buy: [{ item: 'Asgarnian ale', count: 1 }] }, [
            gambling,
            not(aleGiven),
            bar,
        ]),
        talk('eohric-2', EOHRIC, [on, haroldAsked, not(eohricAgain)]),
        haroldsDoor('door-duty', all(on, eohricAsked, not(haroldAsked), not(haroldsRoom))),
        talk('harold-duty', HAROLD, [on, eohricAsked, not(haroldAsked), haroldsRoom], { ch: ['on duty last night'] }),
        talk('eohric-1', EOHRIC, [on, not(eohricAsked)], { ch: ['guard that was on'] }),
        talk('start', DENULTH, notStarted, { ch: ['quests for me', 'perhaps I could try'] }),
    ],
});
