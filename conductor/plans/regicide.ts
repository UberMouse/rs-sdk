// Regicide (server/content/scripts/quests/quest_regicide; id regicide, varp regicide_quest 0..14, 15 done).
// Start: Underground Pass done, Agility 56, Crafting 10, Mining 10. The king's messenger finds the bot by himself, 400 to
// 1,200 ticks after a login that finds the Pass done; without a new login he never comes.
// Two trips through the Pass to Isafdar: the first to the camp of King Tyras, home with everything the bomb is made of;
// the second with the bomb. Between them Falador (furnace) and Rimmington (still).
// Iron Man safe: the barrel, tar, sulphur and limestone are the forest's own, the rabbit the bot's own kill. A death
// leaves the bot in Lumbridge with the quest where it was; each thing lost is fetched or made again.
import { shortRunes, TELEPORTS } from '@conductor/actions/teleport';
import { fishHealing, leastFood } from '@conductor/lib/food';
import { exact, PICKAXE } from '@conductor/lib/intents';
import { FOREST, inIsafdar, pitExit } from '@conductor/lib/isafdar';
import { journalReadBlocker } from '@conductor/lib/journal-memory';
import { configId } from '@conductor/lib/packs';
import { place } from '@conductor/lib/places';
import { inCavern } from '@conductor/lib/pass-cavern';
import { inPit, passSection } from '@conductor/lib/pass-map';
import { phase, type PlanView } from '@conductor/lib/plan';
import { stageIn } from '@conductor/lib/quest-stage';
import { COAL_BEATS } from '@conductor/lib/regicide-still';
import { bankAt, topUp } from '@conductor/plans/lib/phases';
import { heldId } from '@conductor/plans/lib/quest-facts';
import { dressUp, eatUp, keepSlot, kitRoom, readFirst } from '@conductor/plans/lib/quest-moves';
import {
    all,
    any,
    bank,
    type Cond,
    did,
    drop,
    fight,
    get,
    give,
    inBox,
    inCombat,
    just,
    mix,
    not,
    op,
    questSteps,
    ran,
    raw,
    said,
    stage,
    staged,
    started,
    talk,
    task,
    toCond,
    use,
    who,
    wieldBest,
    within,
} from '@conductor/plans/lib/quest-steps';
import { GIFT } from '@conductor/plans/underground-pass';
import { count } from '@conductor/plans/lib/view';
import { beat, story } from '@conductor/plans/lib/story';
import { against, armourFor } from '@conductor/plans/lib/weapon';
import bankTask from '@conductor/tasks/bank';
import isafdar from '@conductor/tasks/isafdar';
import journal from '@conductor/tasks/journal';
import still from '@conductor/tasks/regicide-still';
import teleport from '@conductor/tasks/teleport';
import travel from '@conductor/tasks/travel';
import pass from '@conductor/tasks/underground-pass';
import wait from '@conductor/tasks/wait';

const ID = 'regicide';
const FOOD = [...fishHealing(9), ...exact(['Stew', 'Bread'], 'what Koftik gives in the Pass')];
const BOW = exact('Willow shortbow', 'the bridge needs any bow, shot once a trip');
const ARROW = exact('Bronze arrow', 'any arrow is lit for the bridge; the cheapest one');
const RABBIT = exact('Cooked rabbit', 'the guard at the catapult eats nothing else');
const PENDANT = exact('Crystal pendant', "Lord Iorwerth's own");
const FOOD_COUNT = 12;
const MELEE = against('regicide_old_camp_guard');
/** The longest the king's messenger is away after a login, and a little more. */
const MESSENGER_TICKS = 1_250;

const obj = (name: string): number => {
    const id = configId('obj', name);
    if (id === undefined) throw new Error(`no obj ${name}`);
    return id;
};
const FALADOR_BANK = place('bank:falador-east-bank').area(4);
const [BOMB, FUSED] = ['regicide_barrel_lid', 'regicide_barrel_lid_fused'].map(obj) as [number, number];

// --- where the bot is ---
const here = (v: PlanView) => ({ level: v.floor, x: v.x, z: v.z });
const inPass: Cond = v => inCavern(here(v)) || inPit(here(v)) || passSection(here(v)) !== undefined;
/** The two caves of the Well of Voyage: Koftik's behind the temple door, and the one it leads to. */
const firstWell = inBox(2000, 2020, 4700, 4720, 1);
const secondWell = inBox(2304, 2350, 9610, 9640, 0);
/** In Isafdar, its pits included. */
const forest: Cond = v => inIsafdar(here(v)) || pitExit(here(v)) !== undefined;
/** Where the bot is shown the end of Tyras; it is put back beside the catapult. */
const scene = inBox(2300, 2330, 4540, 4615, 0);
const onTheWay = any(inPass, firstWell, secondWell, scene);
const outside = not(any(onTheWay, forest));

// --- the stage: the journal as read at the start, and what this run has done since ---
const MOVERS: string[] = [];
const from = (first: Parameters<typeof stageIn<'regicide'>>[1]) => stageIn(ID, first, 'regicide_complete');
/** How long a messenger stays: one who has no business with the bot is another player's, and is left alone for that long. */
const MESSENGER_STAYS = 300;
const strangers: Cond = v =>
    v.state.recentDialogs.some(
        d => v.state.tick - d.tick < MESSENGER_STAYS && /no business with you/i.test(d.text.join(' ')),
    );
/** The bot's own: he speaks to it by himself, so one met beside a stranger's needs no asking. */
const kingsMan: Cond = v => !strangers(v) && v.state.nearbyNpcs.some(n => n.name === 'Kings messenger');
const summoned = any(started(ID), "King's message");
/** Ticks since the client logged in, as far as it can tell: its clock runs on through a new login, which says so. */
const loggedInFor = (v: PlanView) =>
    v.state.tick -
    Math.max(0, ...v.state.gameMessages.filter(m => m.text === 'Welcome to RuneScape.').map(m => m.tick));
/** The login starts his time, and only one that finds the Pass done: in the session that did it he never comes. */
const noMessenger: Cond = v => !summoned(v) && !kingsMan(v) && loggedInFor(v) >= MESSENGER_TICKS;
const sent = any(from('regicide_spoken_lathas'), did('lathas').some);
const metScouts = any(from('regicide_spoken_scouts'), said(/You should speak with Lord Iorwerth/));
const metIorwerth = any(from('regicide_spoken_iorwerth'), did('iorwerth').some);
const shown = any(from('regicide_shown_pendant'), did('pendant-shown').some);
const tracks = any(from('regicide_found_footprints'), did('tracks').some);
const wayKnown = any(from('regicide_spoken_tracker2'), did('tracker-way').some);
const journalOfGuard = from('regicide_defeated_guard');
/** A kill the journal has not yet been asked about, which the end of the fight holds shut: another player may have dealt the most damage. */
const guardUnread: Cond = v => v.timesDone('guard') + v.timesDone('camp-guard') > v.timesDone('journal-guard');
const guardDead = any(journalOfGuard, guardUnread);
const campFound = from('regicide_entered_camp');
const tyrasDead = any(from('regicide_killed_tyras'), all(did('catapult').some, not(heldId(FUSED))));
/** The letter, not the stage: Arianwyn and the king both want it, and Lord Iorwerth has another when it is lost. */
const reported = toCond('Iorwerths message');
const metArianwyn = any(from('regicide_spoken_arianwyn'), said(/Deliver your message, act normal/));

// --- what the bomb is made of: a thing is behind once it, or what it went into, is held ---
const bomb = any(heldId(FUSED), tyrasDead);
const sealed = any(bomb, heldId(BOMB));
const naphtha = any(sealed, 'Barrel of naphtha', 'Naphtha mix');
const tar = any(naphtha, 'Barrel of coal-tar');
/** The quicklime goes in first, the sulphur seals the barrel. */
const limeIn = any(sealed, heldId(obj('regicide_barrel_naphtha_quicklime_mix')));
const limeDust = any(limeIn, 'Pot of quicklime');
const lime = any(limeDust, 'Quicklime');
const sulphurDust = any(sealed, 'Ground sulphur');
const cloth = any(bomb, 'Cloth');
/** The rabbit is cooked before the bomb is made: a bomb in the forest without one is for a guard who eats already, unless he says otherwise. */
const eatsAlready: Cond = v =>
    inIsafdar(here(v)) && heldId(FUSED)(v) && v.inv(RABBIT) === 0 && !said(/Don't mess with that/)(v);
const rabbitGiven = any(tyrasDead, did('rabbit-given').some, eatsAlready);
const rabbit = any(rabbitGiven, RABBIT);
/** How many one hunt brings: from Cooking 34 on it never burns; below that a spare or two go with it. */
const rabbits = (v: PlanView) => (v.level('Cooking') >= 34 ? 1 : 3);
/** The journal reads the same before and after the book: the book, or what only its owner makes, tells. */
const book = any(tyrasDead, 'Big book of bangs', lime, naphtha);

// --- places in the forest ---
interface Spot {
    x: number;
    z: number;
    within: number;
}
const SPOTS = {
    iorwerth: { x: 2205, z: 3254, within: 5 },
    loom: { x: 2198, z: 3251, within: 4 },
    rabbits: { x: 2208, z: 3197, within: 7 },
    tracker: { x: 2256, z: 3149, within: 4 },
    tar: { x: 2262, z: 3129, within: 3 },
    tracks: { x: 2241, z: 3151, within: 3 },
    ambush: { x: 2230, z: 3149, within: 6 },
    /** Before the gap in the wood that leads to the camp. */
    campGate: { x: 2188, z: 3171, within: 3 },
    /** Past the gap in the wood: the squeeze through it is what counts. */
    camp: { x: 2188, z: 3168, within: 3 },
    rocks: { x: 2324, z: 3269, within: 5 },
    catapult: { x: 2183, z: 3186, within: 4 },
} satisfies Record<string, Spot>;
type PlaceName = keyof typeof SPOTS;
const places = Object.fromEntries(
    Object.entries(SPOTS).map(([name, s]) => [
        name,
        all(within(s.x, s.z, s.within, 0), v => FOREST.same(here(v), { level: 0, x: s.x, z: s.z })),
    ]),
) as Record<PlaceName, Cond>;

const IORWERTH = who('Lord Iorwerth', [2205, 3252, 3]);
const TRACKER = who('Elf Tracker', [2257, 3149, 3]);
const LATHAS = who('King Lathas', [2578, 3293, 3, 1]);
const PROTECT = {
    prayers: ['Protect from Melee', 'Ultimate Strength', 'Incredible Reflexes'] as string[],
    flick: 'Protect from Melee',
    foodless: true,
} as const;

const GUARD_FIGHT = {
    skill: 'Strength',
    allowMaxed: true,
    food: FOOD,
    eatBelow: 0.45,
    kills: 1,
    maxLevelGap: 40,
    ...PROTECT,
} as const;
const guardHere = all(within(2230, 3149, 15), v =>
    v.state.nearbyNpcs.some(n => n.name === 'Tyras guard' && n.distance <= 12),
);
/**
 * He lies in wait once in an account's life, for 500 ticks: after a death, a long way round or another player's kill nobody
 * is there. The camp's own gate has another.
 */
const ambushEmpty = all(ran('ambush-look').some, not(guardHere));
/** The camp's own guard on the bot already, as after a restart: he is fought before anyone looks elsewhere. */
const guardAtGate = all(within(2188, 3173, 9), inCombat, v =>
    v.state.nearbyNpcs.some(n => n.name === 'Tyras guard' && n.distance <= 3),
);

/** The first trip: to the camp of Tyras, and all that only the forest gives for the bomb. */
const scouting = story<PlaceName>(places, [
    // they come 20 to 30 ticks after the bot is in the forest's east; what cut their talk short, a new way in calls them again
    beat<PlaceName>(
        'idris',
        any(metScouts, did('idris').some),
        'iorwerth',
        task('idris', wait, { ticks: 6 }, [], { until: metScouts, retry: 2 }),
    ),
    beat<PlaceName>(
        'idris-again',
        metScouts,
        'tracker',
        task('idris-again', wait, { ticks: 45, orFail: true }, [], { until: metScouts, retry: 2 }),
    ),
    beat<PlaceName>('iorwerth', metIorwerth, 'iorwerth', talk('iorwerth', IORWERTH)),
    beat<PlaceName>('barrel', any(tar, 'Barrel'), 'iorwerth', get('barrel', [2206, 3258, 4], ['Barrel'], { retry: 3 })),
    beat<PlaceName>(
        'cloth',
        cloth,
        'loom',
        use('cloth', 'Ball of wool', 'Loom', undefined, { on: [2198, 3249], retry: 3 }),
    ),
    beat<PlaceName>(
        'raw-rabbit',
        // what is left after a burn is cooked before another trip: the same one that `materials` asks for
        any(rabbit, 'Raw rabbit'),
        'rabbits',
        fight('raw-rabbit', 'Rabbit', [2207, 3197, 8, 0], {
            p: { skill: 'Strength', allowMaxed: true, loot: ['Raw rabbit'], onFull: 'continue' },
            until: v => v.inv('Raw rabbit') >= rabbits(v),
            retryUnhurt: 3,
        }),
    ),
    // he helps nobody without a token of his lord's, and his lord gives none before he has refused
    beat<PlaceName>('tracker', any(shown, PENDANT, did('tracker').some), 'tracker', talk('tracker', TRACKER)),
    beat<PlaceName>('pendant', any(shown, PENDANT), 'iorwerth', talk('pendant', IORWERTH)),
    beat<PlaceName>('pendant-shown', shown, 'tracker', talk('pendant-shown', TRACKER)),
    beat<PlaceName>(
        'tracks',
        tracks,
        'tracks',
        op('tracks', 'Tracks', 'Follow', undefined, { on: [2240, 3150], retry: 3 }),
    ),
    beat<PlaceName>('tracker-way', wayKnown, 'tracker', talk('tracker-way', TRACKER)),
    beat<PlaceName>('tar', tar, 'tar', use('tar', 'Barrel', 'Tar', undefined, { on: [2263, 3127], retry: 3 })),
    beat<PlaceName>(
        'sulphur',
        any(sulphurDust, 'Sulphur'),
        'tar',
        op('sulphur', 'Sulphur', 'Take', undefined, { expect: 'break off a piece', retry: 3 }),
    ),
    beat<PlaceName>(
        'ambush-look',
        any(guardDead, guardHere, guardAtGate, ran('ambush-look').some),
        'ambush',
        task('ambush-look', wait, { ticks: 6 }, [], { until: guardHere, skip: 2 }),
    ),
    beat<PlaceName>(
        'guard',
        any(guardDead, guardAtGate, ambushEmpty),
        'ambush',
        fight('guard', 'Tyras guard', [2228, 3147, 8, 0], { p: GUARD_FIGHT, retryUnhurt: 3 }),
    ),
    beat<PlaceName>(
        'camp-guard',
        guardDead,
        'campGate',
        // the gap in the wood sends out a guard of its own as long as none has been killed
        op('camp-gate', 'Dense forest', 'Enter', undefined, [not(just('camp-gate')), not(guardAtGate)], {
            on: [2187, 3169],
            expect: 'I remember you',
            escape: true,
            handOver: true,
            retry: 4,
        }),
        fight('camp-guard', 'Tyras guard', [2188, 3173, 7, 0], { p: GUARD_FIGHT, retryUnhurt: 4 }),
    ),
    beat<PlaceName>(
        'camp',
        campFound,
        'camp',
        task('camp', wait, { ticks: 4 }, just('walk')), // the squeeze shows its end before the quest has moved on
        task('camp-seen', journal, { quest: ID }, [], { retry: 2 }),
    ),
    beat<PlaceName>('book', book, 'iorwerth', talk('book', IORWERTH)),
    beat<PlaceName>(
        'limestone',
        any(lime, 'Limestone'),
        'rocks',
        op('limestone', 'Pile of Rock', 'Mine', undefined, { expect: 'You manage to mine', escape: true, retry: 8 }),
    ),
]);
const scouted: Cond = v => scouting.next(v) === '';

/** The bomb, in the order of the way: the bank and the furnace of Falador, Rimmington. */
const NEAR_FURNACE = [2974, 3368, 2] as const;
const making = story<PlaceName>(places, [
    beat<PlaceName>('quicklime', lime, undefined, use('quicklime', 'Limestone', 'Furnace', NEAR_FURNACE, { retry: 3 })),
    beat<PlaceName>(
        'lime-dust',
        limeDust,
        undefined,
        mix('lime-dust', 'Pestle and mortar', 'Quicklime', 'Pot of quicklime'),
    ),
    beat<PlaceName>(
        'sulphur-dust',
        sulphurDust,
        undefined,
        mix('sulphur-dust', 'Pestle and mortar', 'Sulphur', 'Ground sulphur'),
    ),
    beat<PlaceName>(
        'rabbit',
        rabbit,
        undefined,
        use('rabbit', 'Raw rabbit', 'Range', [2970, 3207, 4], { expect: 'nicely cooked|burn the rabbit', retry: 4 }),
    ),
    beat<PlaceName>('naphtha', naphtha, undefined, task('naphtha', still, {}, [], { retry: 2 })),
    beat<PlaceName>('lime-in', limeIn, undefined, mix('lime-in', 'Pot of quicklime', 'Barrel of naphtha')),
    beat<PlaceName>('sulphur-in', sealed, undefined, mix('sulphur-in', 'Ground sulphur', 'Naphtha mix')),
    beat<PlaceName>('fuse', bomb, undefined, mix('fuse', 'Cloth', 'Barrel bomb')),
]);
const made: Cond = v => making.next(v) === '';
const materials = all(tar, cloth, any(lime, 'Limestone'), any(sulphurDust, 'Sulphur'), any(rabbit, 'Raw rabbit'));

/** The second trip: the bomb. */
const killing = story<PlaceName>(places, [
    // he forgets his meal when the bot squeezes through the wood beside him: it is given on the spot
    beat<PlaceName>(
        'rabbit-given',
        rabbitGiven,
        'catapult',
        give('rabbit-given', 'Tyras guard', RABBIT, [2182, 3185, 2], { retry: 3 }),
    ),
    beat<PlaceName>(
        'catapult',
        tyrasDead,
        'catapult',
        use('catapult', { id: FUSED }, 'Catapult', undefined, { on: [2185, 3183], retry: 5 }),
    ),
    beat<PlaceName>('report', reported, 'iorwerth', talk('report', IORWERTH)),
]);
const killed: Cond = v => killing.next(v) === '';

// --- which trip, and the way there ---
const trip = (v: PlanView) => (materials(v) && book(v) ? killing : scouting);
const nextSpot = (v: PlanView): Spot | undefined => {
    const next = trip(v).placeOf(v);
    return next && SPOTS[next];
};
const placeAhead: Cond = v => {
    const next = trip(v).placeOf(v);
    return next !== undefined && !places[next](v);
};
/** Out for the scouting trip, or for the second with the bomb made. */
const bound = all(sent, any(not(scouted), all(made, not(killed))));

/** One in four shots at the bridge misses at Ranged 25, and there are no more arrows in there. */
const ARROWS = 10;
const PASS_KIT = ['Tinderbox', 'Rope', 'Spade'];
const food = (v: PlanView) => FOOD.reduce((n, f) => n + v.inv(f), 0);
/** Bare hands win no fight in there, and a death takes the weapon. */
const armed: Cond = v => v.held(MELEE) > 0;
/** No way in with fewer. */
const LEAST_FOOD = 6;
const packed: Cond = v =>
    PASS_KIT.every(i => v.inv(i) > 0) &&
    v.state.inventory.some(i => /bow$/i.test(i.name)) &&
    count(v, /arrow$/i) >= ARROWS &&
    food(v) >= LEAST_FOOD;
const PASS_TAKE = [topUp(BOW, 1), topUp(ARROW, ARROWS), ...PASS_KIT.map(i => topUp(i, 1))];
/**
 * Home from the forest is by teleport only: a cast to Falador (law, 3 air, water) and one to Ardougne (2 law, 2 water),
 * with one more of the first, for a run that ends under attack is teleported away by the runner.
 */
const RUNES = [topUp('Law rune', 4), topUp('Air rune', 6), topUp('Water rune', 4)];
const canCast =
    (spell: keyof typeof TELEPORTS): Cond =>
    v =>
        shortRunes(v.state, TELEPORTS[spell]).length === 0;
/** All of the way in, and the cast home: nothing in the forest pays for one. */
const passKit = all(packed, canCast('ardougne'));
const wool: Cond = v => cloth(v) || v.inv('Ball of wool') >= 4;
const pick = any(lime, 'Limestone', (v: PlanView) => v.state.inventory.some(i => /pickaxe$/i.test(i.name)));
/** All that a bank stop between the trips leaves in the pack. */
const BENCH_TOOLS = ['Pestle and mortar', 'Pot', 'Coal'];
const MATERIALS = [
    'Barrel of coal-tar',
    'Barrel of naphtha',
    'Naphtha mix',
    'Barrel bomb',
    'Limestone',
    'Quicklime',
    'Pot of quicklime',
    'Sulphur',
    'Ground sulphur',
    'Cloth',
    'Raw rabbit',
    RABBIT,
    'Big book of bangs',
    ...BENCH_TOOLS,
];
const coal: Cond = v => naphtha(v) || v.inv('Coal') >= COAL_BEATS.length;
/** The forest has given all there is to take before the bomb is made, or a new rabbit for the range. */
const goingHome = all(forest, scouted, book, materials, any(not(bomb), all(not(rabbit), 'Raw rabbit')));
const KIT_KEEPS = [
    ...MATERIALS,
    ...PASS_KIT,
    BOW,
    ARROW,
    PENDANT,
    'Barrel',
    'Ball of wool',
    'Law rune',
    'Air rune',
    'Water rune',
    "King's message",
    'Iorwerths message',
];
/** A trip for something lost has no use for the seven coal and the tools: the bench fetches them again. */
const kitKeeps = (v: PlanView) => (scouted(v) ? KIT_KEEPS : KIT_KEEPS.filter(i => !BENCH_TOOLS.includes(i)));
const kitSlots = (v: PlanView) =>
    [...PASS_KIT, 'Law rune', 'Air rune', 'Water rune', BOW, ARROW].filter(i => v.inv(i) === 0).length +
    (scouted(v) ? 0 : (pick(v) ? 0 : 1) + (cloth(v) ? 0 : Math.max(0, 4 - v.inv('Ball of wool')))) +
    Math.max(0, LEAST_FOOD - food(v));
const benchReady = all(any(all(limeDust, sulphurDust), 'Pestle and mortar'), any(limeDust, 'Pot'), coal);
const cast = (name: string, spell: 'falador' | 'ardougne', when: Cond) =>
    task(name, teleport, { spell }, when, { retry: 5 });

export default questSteps(ID, {
    name: 'regicide',
    description:
        "Regicide to done: the king's messenger, King Lathas, through the Pass to Isafdar, Lord Iorwerth and his tracker, the camp of Tyras, the barrel bomb, the catapult, Arianwyn, King Lathas. Reads the quest journal.",
    requires: {
        'Underground Pass done': v => v.questDone('upass'),
        'Agility 56 for the dense forest': v => v.level('Agility') >= 56,
        'Crafting 10 for the fuse': v => v.level('Crafting') >= 10,
        'Mining 10 for the limestone': v => v.level('Mining') >= 10,
        'Magic 51 for the teleports': v => v.level('Magic') >= 51,
    },
    bankNeeds: [
        { item: BOW, unless: killed },
        { item: ARROW, count: ARROWS, unless: killed },
        ...PASS_KIT.map(item => ({ item, unless: killed })),
        { item: leastFood(12), count: LEAST_FOOD, label: 'food', unless: killed },
        { item: 'Law rune', count: 2, unless: killed },
        { item: 'Water rune', count: 2, unless: killed },
        { item: /pickaxe$/i, label: 'a pickaxe', unless: pick },
        { item: 'Ball of wool', count: 4, unless: cloth },
        { item: 'Pestle and mortar', unless: all(limeDust, sulphurDust) },
        { item: 'Pot', unless: limeDust },
        { item: 'Coal', count: COAL_BEATS.length, unless: naphtha },
        { item: 'Rope', count: 3, label: 'Rope (every way in takes one: a third after a death)', optional: true },
    ],
    needsUnless: any(forest, onTheWay),
    deadEnds: { 'new-login': noMessenger, 'no-weapon': all(outside, not(armed), v => v.bank(MELEE) === 0) },
    fails: { retry: 3 },
    flags: {
        sent,
        scouts: metScouts,
        way: wayKnown,
        guard: guardDead,
        camp: campFound,
        book,
        materials,
        bomb,
        tyras: tyrasDead,
        reported,
    },
    steps: readFirst(
        ID,
        MOVERS,
        task(
            'journal-guard',
            journal,
            { quest: ID },
            [guardUnread, not(journalOfGuard), v => journalReadBlocker(v.state) === null, not(inCombat)],
            { retry: 3 },
        ),
        task('shot', wait, { ticks: 30 }, just('catapult'), { until: scene, retry: 2 }),
        task('scene', wait, { ticks: 80 }, scene, { until: not(scene), retry: 2 }),
        // --- the end ---
        cast('home', 'ardougne', all(killed, forest)),
        task('to-arianwyn', wait, { ticks: 60 }, [reported, outside, not(metArianwyn), within(2588, 3299, 3, 0)], {
            until: metArianwyn,
            retry: 2,
        }),
        raw(c =>
            phase(
                travel,
                { to: { x: 2588, z: 3299 }, tolerance: 1 },
                {
                    name: 'arianwyn',
                    when: staged(c, reported, outside, not(metArianwyn)),
                    onFail: 'retry',
                    maxFails: 3,
                },
            ),
        ),
        talk('lathas-end', LATHAS, [reported, metArianwyn, outside]),
        // --- the start ---
        // Sir Jerro's Prayer potion from the Pass is for Legends' Quest
        task('bank-gift', bankTask, { deposit: [{ item: GIFT }] }, [outside, GIFT, not(killed)], { skip: 2 }),
        kitRoom(
            kitKeeps,
            kitSlots,
            all(
                outside,
                not(noMessenger),
                not(killed),
                any(all(not(scouted), not(all(passKit, wool, pick))), all(made, not(passKit))),
            ),
        ),
        ...dressUp([MELEE, ...armourFor('regicide_old_camp_guard')], [outside, not(killed), not(noMessenger)]),
        raw(c =>
            bankAt(
                'kit',
                undefined,
                v => ({
                    take: [
                        ...PASS_TAKE,
                        topUp('Ball of wool', 4),
                        ...(pick(v) ? [] : [PICKAXE]),
                        ...RUNES,
                        { fill: leastFood(12), count: FOOD_COUNT },
                    ],
                }),
                staged(c, outside, not(noMessenger), not(scouted), not(killed), not(all(passKit, wool, pick))),
                { onFail: 'retry', maxFails: 2, optionalItems: [BOW, ARROW] },
            ),
        ),
        // he looks for the bot, but stops for good on a tile aslant from it
        talk('messenger-here', who('Kings messenger', [2578, 3296, 8]), [not(summoned), kingsMan], {
            retry: 5,
        }),
        task(
            'messenger',
            wait,
            v => ({ ticks: Math.max(1, MESSENGER_TICKS - loggedInFor(v)) }),
            [not(summoned), not(noMessenger), within(2578, 3293, 8)],
            {
                until: any(summoned, kingsMan),
                retry: 1,
            },
        ),
        raw(c =>
            phase(
                travel,
                { to: { x: 2578, z: 3296 }, tolerance: 4 },
                {
                    name: 'to-castle',
                    when: staged(c, not(summoned), not(noMessenger), outside),
                    onFail: 'retry',
                    maxFails: 3,
                },
            ),
        ),
        talk('lathas', LATHAS, [summoned, not(sent), outside]),
        drop('scroll', ["King's message"], all("King's message", sent)),
        // --- the bomb ---
        cast('to-falador', 'falador', all(goingHome, canCast('falador'))),
        // the furnace is a walk away then
        cast('home-first', 'ardougne', all(goingHome, not(canCast('falador')))),
        // nothing in the forest makes up for a lost fuse or pickaxe
        cast('for-the-kit', 'ardougne', all(forest, sent, not(all(wool, pick)), canCast('ardougne'))),
        bank(
            'bench',
            FALADOR_BANK,
            {
                keep: [...MATERIALS, 'Law rune', 'Air rune', 'Water rune'],
                take: [
                    topUp('Pestle and mortar', 1),
                    topUp('Pot', 1),
                    topUp('Coal', COAL_BEATS.length),
                    ...RUNES,
                    { fill: leastFood(12), count: 3 },
                ],
            },
            [outside, scouted, lime, not(made), not(benchReady)],
            { retry: 2 },
        ),
        ...making.steps.map(s => stage(all(outside, scouted), s)),
        cast(
            'to-ardougne',
            'ardougne',
            all(outside, made, not(killed), v => v.x < 3100 && v.x > 2850),
        ),
        bank(
            'kit-again',
            undefined,
            { take: [...PASS_TAKE, ...RUNES, { fill: leastFood(12), count: FOOD_COUNT }] },
            [outside, made, not(killed), not(passKit)],
            { retry: 2, optionalItems: [BOW, ARROW] },
        ),
        // --- the way in: the Pass, its temple and the Well of Voyage ---
        op('enter', 'Cave entrance', 'Enter', [2434, 3315, 2], [bound, passKit, armed, outside], {
            on: [2433, 3313],
            retry: 3,
        }),
        wieldBest('wield', MELEE, [any(inPass, forest), not(v => passSection(here(v)) === 'bridge')], { retry: 2 }),
        eatUp('eat', FOOD, 40, 60, [any(inPass, forest), not(v => passSection(here(v)) === 'bridge'), not(inCombat)]),
        ...keepSlot('slot', FOOD, any(inPass, forest)),
        op('temple-door', 'Door', 'Open', undefined, [inPass, within(2145, 4647, 3, 1)], {
            on: [2143, 4647],
            retry: 4,
        }),
        raw(c =>
            phase(
                pass,
                { to: 'platforms', spot: { x: 2145, z: 4647, level: 1 } },
                {
                    name: 'pass',
                    when: staged(c, inPass),
                    onFail: 'retry',
                    maxFails: 3,
                },
            ),
        ),
        op('voyage', 'Well', '^Climb', undefined, firstWell, { on: [2008, 4711], retry: 4 }),
        op('cave-exit', 'Cave Exit', 'Exit', [2314, 9623, 2], secondWell, { on: [2312, 9623], retry: 4 }),
        // --- in the forest ---
        raw(c =>
            phase(
                isafdar,
                v => {
                    const { x, z, within: near } = nextSpot(v)!;
                    return { spot: { x, z }, within: Math.max(1, near - 2), dense: wayKnown(v), scouts: !metScouts(v) };
                },
                { name: 'walk', when: staged(c, forest, placeAhead), onFail: 'retry', maxFails: 4 },
            ),
        ),
        stage(v => trip(v) === scouting, ...scouting.steps),
        stage(v => trip(v) === killing, ...killing.steps),
    ),
});
