// Underground Pass (server/content/scripts/quests/quest_upass; id upass, varp upass 0..9, 10 done).
// Start: Biohazard done, Ranged 25 (King Lathas asks for the base level), Thieving 50 (the two cages past the ledge).
// The way through is the underground-pass task's, from any section to any later one; this plan says where the next act
// is, and does it. Iron Man safe: all it picks up is the quest's own spawns and the drops of its own kills. A death
// leaves the bot in Lumbridge with the quest where it was: it takes a new kit and walks in again (the orbs, the
// unicorn and the offerings stay done), and Nilhoof gives a lost doll again.
import { fishHealing, leastFood } from '@conductor/lib/food';
import { exact } from '@conductor/lib/intents';
import { journalReadBlocker } from '@conductor/lib/journal-memory';
import { configId } from '@conductor/lib/packs';
import { inCavern, sameGround } from '@conductor/lib/pass-cavern';
import { inPit, type PassSection, passSection } from '@conductor/lib/pass-map';
import { phase, type PlanView } from '@conductor/lib/plan';
import { stageIs, stageIn } from '@conductor/lib/quest-stage';
import { exactName } from '@conductor/lib/util';
import { topUp } from '@conductor/plans/lib/phases';
import { heldId } from '@conductor/plans/lib/quest-facts';
import { dressUp, eatUp, keepSlot, kitRoom, makeRoom, readFirst } from '@conductor/plans/lib/quest-moves';
import {
    all,
    any,
    bank,
    begun,
    type Cond,
    did,
    fight,
    inCombat,
    mix,
    not,
    op,
    posZ,
    questSteps,
    ran,
    raw,
    rep,
    said,
    search,
    staged,
    talk,
    task,
    use,
    useEach,
    who,
    wieldBest,
    written,
} from '@conductor/plans/lib/quest-steps';
import { beat, story } from '@conductor/plans/lib/story';
import { count } from '@conductor/plans/lib/view';
import { against, armourFor } from '@conductor/plans/lib/weapon';
import iban from '@conductor/tasks/iban';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import journal from '@conductor/tasks/journal';
import pickup from '@conductor/tasks/pickup';
import talkTask from '@conductor/tasks/talk';
import pass from '@conductor/tasks/underground-pass';
import wait from '@conductor/tasks/wait';

const ID = 'upass';
/** Fish from the bank, and what the crate, Sir Jerro and Nilhoof hand out. */
const FOOD = [
    ...fishHealing(9),
    ...exact(['Meat pizza', '1/2 meat pizza', 'Meat pie', 'Half a meat pie'], 'what the paladins and Nilhoof give'),
];
const BOW = exact('Willow shortbow', 'the bridge needs any bow, shot once');
const ARROW = exact('Bronze arrow', 'any arrow is lit for the bridge; the cheapest one');
/** What the last fights have no use for. */
const SPARE = [BOW, ARROW, 'Spade', 'Super attack(3)', 'History of iban'];
/**
 * What the pack holds at Iban's doors that nothing after him needs: Koftik leads the bot out to the entrance. The last four are of
 * Regicide's kit, which takes them from the bank again.
 */
const DONE_WITH = [
    'Super attack(3)',
    'Restore potion(3)',
    'History of iban',
    'Amulet of doomion',
    'Amulet of othanian',
    'Amulet of holthion',
    'Piece of railing',
    'Dwarf brew',
    'Bucket',
    'Tinderbox',
    'Spade',
    ARROW,
    BOW,
];
/** The food that stays for Iban's bolts while there is anything else to drop. */
const IBAN_FOOD = 6;
/** The pack's food at the start, with room for the four orbs: what the paladins, the demons and four falls on the grid took in the runs. */
const FOOD_COUNT = 18;
const MELEE = against('doomion');
const FIGHT = { skill: 'Strength', allowMaxed: true, food: FOOD, eatBelow: 0.45, kills: 1 } as const;
/** All of them hit with their hands only. Flicked, the prayer costs no points. */
const PROTECT = {
    prayers: ['Protect from Melee', 'Ultimate Strength', 'Incredible Reflexes'] as string[],
    flick: 'Protect from Melee',
    foodless: true,
} as const;

/**
 * Sir Jerro's gift is seven slots and falls to the ground without them. Its two pies and the Prayer potion stay, and
 * what the cavern hands out after it took up to ten slots more in the runs.
 */
const GIFT_SLOTS = 11;
/** The fish that must be left when some are dropped for it: a bot that fell little has more than it will eat. */
const GIFT_FOOD = 9;
/** The kind of fish to drop for the gift, held often enough. */
const fishToSpare = (v: PlanView) => FOOD.find(f => v.inv(f) >= GIFT_SLOTS - v.free + GIFT_FOOD);
/** Regicide's first bank visit puts it away. */
export const GIFT = exact('Prayer potion(2)', 'Sir Jerro gives this one');
const GIFT_SPARE = exact(['Attack potion(2)', 'Stew', 'Bread'], 'Sir Jerro gives these');

const obj = (name: string): number => {
    const id = configId('obj', name);
    if (id === undefined) throw new Error(`no obj ${name}`);
    return id;
};
const ORBS = ['caveorb1', 'caveorb2', 'caveorb3', 'caveorb4'].map(obj);
const BADGES = ['paladinbadge1', 'paladinbadge2', 'paladinbadge3'].map(obj);
const [ROBE_TOP, ROBE_BOTTOM] = ['zamrobetop', 'zamrobebottom'].map(obj) as [number, number];

// --- the stage: the journal as last read, or what the place itself proves ---
/** The phases that can move the quest's stage: the journal is read again after each. */
export const MOVERS = ['lathas', 'koftik', 'boulder', 'nilhoof', 'doll', 'altar', 'lathas-end'];
const here = (v: PlanView) => ({ level: v.floor, x: v.x, z: v.z });
const at =
    (...sections: PassSection[]): Cond =>
    v =>
        sections.includes(passSection(here(v))!);
const inside: Cond = v => inCavern(here(v)) || inPit(here(v)) || passSection(here(v)) !== undefined;
const cavern: Cond = v => inCavern(here(v));
/** Where Iban's fall throws the bot: a cave whose way out is Koftik. */
const outCave = all(posZ.ge(9600), posZ.le(9615), v => v.x >= 2430 && v.x <= 2495);

/**
 * Lathas's errand is a bit beside the stage, and the stage moves only at Koftik: after a login the quest tab may show
 * the quest red again. So he is asked at most once a run, and the cave is tried after that.
 */
const sent = any(begun(ID), did('lathas').some);
const metKoftik = stageIn(ID, 'upass_spoken_koftik', 'upass_confronted_iban');
const orbsBurnt = any(did('burn').some, stageIn(ID, 'upass_entered_second_area', 'upass_defeated_iban'));
const unicornDead = any(stageIn(ID, 'upass_killed_unicorn', 'upass_defeated_iban'), at('ruins', 'temple'), cavern);
const doorOpen = any(stageIn(ID, 'upass_entered_main_area', 'upass_defeated_iban'), cavern);
const metNilhoof = stageIn(ID, 'upass_spoken_nilhoof', 'upass_defeated_iban');
const hasDoll = stageIn(ID, 'upass_found_doll', 'upass_defeated_iban');
/** The cave he throws the bot into proves it too: a journal read in his last words is a stage behind. */
const ibanDead = any(stageIs(ID, 'upass_defeated_iban'), outCave, did('koftik-out').some);

// --- the doll's four parts: rubbed in this run, or in the journal ---
const bloodWritten = written(ID, /killed the huge blood-drinking spider/);
/** A kill whose blood the journal has not yet been asked about: another player may have dealt the most damage. */
const bloodUnread: Cond = v => v.timesDone('kalrag') > v.timesDone('journal-blood');
const blood = any(ibanDead, bloodWritten, bloodUnread);
const dove = any(ibanDead, did('dove-in').some, written(ID, /found some dove bones/));
const ashes = any(ibanDead, did('ashes-in').some, written(ID, /rubbed some of the ash/));
const shadow = any(ibanDead, did('shadow-in').some, written(ID, /doll now has Iban's shadow/));
const amulet = (name: string) => any(shadow, "Iban's shadow", name);

// --- the offerings at the well by the skull door ---
const thrown = any(doorOpen, did('offerings').some, said(/^You hear a click from nearby/));
/**
 * What is in the flames only the skull door tells after a restart: neither the stage nor the journal moves with it. On
 * its side of the unicorn's doors without a horn, that one may be in: the door is asked first, once.
 */
const hornless = all(at('temple'), not(any(thrown, 'Unicorn horn')));
const badge = (n: 0 | 1 | 2) => any(thrown, heldId(BADGES[n]!));

const robeOn =
    (id: number): Cond =>
    v =>
        v.state.equipment.some(i => i.id === id);
const robes = (id: number) => any(robeOn(id), heldId(id));
/** Iban lets in his followers only, in their two robes and nothing else. */
const overdressed: Cond = v => v.state.equipment.some(i => i.id !== ROBE_TOP && i.id !== ROBE_BOTTOM);
const dressed: Cond = v => v.state.equipment.length === 2 && robeOn(ROBE_TOP)(v) && robeOn(ROBE_BOTTOM)(v);

// --- places: where an act is, and how near is near enough ---
interface Place {
    to: PassSection;
    spot?: { x: number; z: number; level: 0 | 1 };
    within?: number;
}
const cavernSpot = (x: number, z: number, level: 0 | 1 = 1, within = 3): Place => ({
    to: 'platforms',
    spot: { x, z, level },
    within,
});
const PLACES = {
    traps: { to: 'traps' },
    flatRock: { to: 'traps', spot: { x: 2383, z: 9668, level: 0 }, within: 14 },
    boulder: { to: 'boulder' },
    /** The unicorn's cage: out of sight from where the pipe comes out. */
    cage: { to: 'ruins', spot: { x: 2376, z: 9610, level: 0 }, within: 8 },
    paladins: { to: 'temple', spot: { x: 2423, z: 9719, level: 0 }, within: 14 },
    /** The unicorn's doors, on the temple's side. */
    tunnel: { to: 'temple', spot: { x: 2371, z: 9667, level: 0 }, within: 6 },
    offerings: { to: 'temple', spot: { x: 2374, z: 9717, level: 0 }, within: 4 },
    nilhoof: cavernSpot(2315, 9805, 0, 5),
    brewery: cavernSpot(2318, 9802, 0, 14),
    cat: cavernSpot(2131, 4601, 1, 5),
    witch: cavernSpot(2158, 4567),
    holthion: cavernSpot(2132, 4553, 1, 8),
    doomion: cavernSpot(2134, 4564, 1, 8),
    othainian: cavernSpot(2122, 4561, 1, 8),
    shadow: cavernSpot(2135, 4578),
    tomb: cavernSpot(2357, 9798, 0),
    kalrag: cavernSpot(2355, 9907, 0, 10),
    dove: cavernSpot(2134, 4701),
    disciples: cavernSpot(2154, 4646, 1, 9),
    temple: cavernSpot(2145, 4647),
} satisfies Record<string, Place>;
type PlaceName = keyof typeof PLACES;
/** The witch's house: its door is in the east wall, and the walk stops outside it. */
const WITCH_HOUSE = { x0: 2154, x1: 2157, z0: 4565, z1: 4567 };
const inHouse: Cond = v =>
    v.floor === 1 && v.x >= WITCH_HOUSE.x0 && v.x <= WITCH_HOUSE.x1 && v.z >= WITCH_HOUSE.z0 && v.z <= WITCH_HOUSE.z1;
const catGone = any(hasDoll, did('cat-out').some, inHouse);
/** Past the temple's own doors, on the way to the altar. */
const inTemple: Cond = v => v.floor === 1 && v.x >= 2133 && v.x <= 2143 && v.z >= 4639 && v.z <= 4656;

const standsAt = (p: Place): Cond => {
    const target = p.spot;
    if (!target) return at(p.to);
    return v => {
        const me = here(v);
        if (Math.max(Math.abs(me.x - target.x), Math.abs(me.z - target.z)) > (p.within ?? 3)) return false;
        return p.to === 'platforms' ? sameGround(me, target) : passSection(me) === p.to;
    };
};
const walkTo = ({ to, spot }: Place) => ({ to, ...(spot && { spot }) });
const places = Object.fromEntries(Object.entries<Place>(PLACES).map(([name, p]) => [name, standsAt(p)])) as Record<
    PlaceName,
    Cond
>;

const LATHAS = who('King Lathas', [2578, 3293, 3, 1]);
const loot = (...names: string[]) => ({ loot: names, onFull: 'continue', lootMakeRoom: 'eat' }) as const;

/** An orb that lies open: they share a name, so each is taken by its tile. Spiders bite there, and the bot goes on. */
const orb = (n: 1 | 2 | 3, x: number, z: number) =>
    beat<PlaceName>(
        `orb-${n + 1}`,
        any(orbsBurnt, heldId(ORBS[n]!)),
        'traps',
        task(
            `orb-${n + 1}`,
            pickup,
            v => ({
                area: { x, z, radius: 2 },
                items: [{ item: 'Orb of light', count: v.inv('Orb of light') + 1, tiles: [{ x, z }] }],
                ignoreAttackers: true,
            }),
            [],
            { retry: 4 },
        ),
    );
/** A paladin: he stands with two others, and only the one attacked fights. */
const paladin = (n: 0 | 1 | 2, name: string) =>
    beat<PlaceName>(
        `paladin-${n + 1}`,
        badge(n),
        'paladins',
        fight(`paladin-${n + 1}`, name, [2424, 9719, 14, 0], {
            p: { ...FIGHT, ...PROTECT, ...loot("Paladin's badge") },
            retry: 3,
        }),
    );
const demon = (place: 'holthion' | 'doomion' | 'othainian', name: string, drops: string) =>
    beat<PlaceName>(
        place,
        amulet(drops),
        place,
        fight(place, name, [PLACES[place].spot!.x, PLACES[place].spot!.z, 9, 1], {
            p: { ...FIGHT, ...PROTECT, ...loot(drops), lone: true, respawnWaitTicks: 120 },
            retry: 3,
        }),
    );

const tale = story<PlaceName>(places, [
    // the furthest one brings the bot beside the flat rock
    orb(3, 2416, 9698),
    orb(2, 2385, 9685),
    orb(1, 2386, 9677),
    beat<PlaceName>(
        'flat-rock',
        any(orbsBurnt, heldId(ORBS[0]!), said(/hear it resetting after a few seconds/)),
        'flatRock',
        // a disarm that fails (6% here) says so in no way the phase can wait for beside its dialog
        rep('flat-rock', 4, name =>
            op(name, 'Flat rock', 'Search', undefined, {
                on: [2382, 9668],
                ch: ["Yes, I'll give it a go"],
                retry: 3,
            }),
        ),
    ),
    beat<PlaceName>(
        'burn',
        orbsBurnt,
        'traps',
        raw(c =>
            phase(
                talkTask,
                v => ({
                    use: {
                        items: ORBS.filter(id => heldId(id)(v)).map(id => ({ id })),
                        onLoc: '^Furnace$',
                        tile: { x: 2454, z: 9682 },
                    },
                    at: { x: 2453, z: 9681, tolerance: 2 },
                }),
                { name: 'burn', when: staged(c), onFail: 'retry', maxFails: 3 },
            ),
        ),
    ),
    beat<PlaceName>(
        'railing',
        any(unicornDead, 'Piece of railing'),
        'boulder',
        op('railing', 'Cage', 'Search', undefined, {
            on: [2397, 9605],
            expect: 'loose railing|find nothing',
            retry: 3,
        }),
    ),
    beat<PlaceName>(
        'boulder',
        unicornDead,
        'boulder',
        task(
            'boulder',
            interact,
            {
                target: 'npc',
                name: '^Boulder$',
                use: { item: '^Piece of railing$' },
                expect: 'heard something breaking',
            },
            [],
            { retry: 3 },
        ),
    ),
    beat<PlaceName>(
        'skull-door',
        any(not(hornless), ran('skull-door').some),
        undefined,
        task('skull-door', pass, { to: 'platforms' }, [], { skip: 2 }),
    ),
    beat<PlaceName>(
        'back-for-horn',
        not(hornless),
        'tunnel',
        op('back-for-horn', 'Tunnel', '^Pass-through$', undefined, { on: [2371, 9665], retry: 4 }),
    ),
    beat<PlaceName>(
        'horn',
        any(doorOpen, thrown, 'Unicorn horn'),
        'cage',
        search('horn', 'Smashed cage', undefined, { on: [2371, 9603], retry: 3 }),
    ),
    // once, and only before the skull door opens: food, and the Prayer potion(2) that Legends' Quest wants
    beat<PlaceName>(
        'paladin-gift',
        any(
            doorOpen,
            thrown,
            ran('paladin-gift').ge(2),
            did('paladin-gift').some,
            GIFT,
            ...BADGES.map(heldId),
            v => v.free < GIFT_SLOTS && !fishToSpare(v),
        ),
        'paladins',
        task(
            'gift-room',
            items,
            v => ({ drop: [{ item: exactName(fishToSpare(v)!).source, count: GIFT_SLOTS - v.free }] }),
            [v => v.free < GIFT_SLOTS],
            { skip: 2 },
        ),
        talk('paladin-gift', who('Sir Jerro', [2424, 9719, 14, 0]), { skip: 2 }),
    ),
    beat<PlaceName>(
        'gift-spare',
        any(doorOpen, not(any(...GIFT_SPARE))),
        undefined,
        task(
            'gift-spare',
            items,
            v => ({ drop: GIFT_SPARE.filter(i => v.inv(i) > 0).map(item => ({ item: exactName(item).source })) }),
            [],
            { skip: 2 },
        ),
    ),
    paladin(1, 'Sir Carl'),
    paladin(0, 'Sir Jerro'),
    paladin(2, 'Sir Harry'),
    beat<PlaceName>(
        'offerings',
        thrown,
        'offerings',
        useEach('offerings', [...BADGES.map(id => ({ id })), 'Unicorn horn'], 'Well', undefined, {
            on: [2373, 9718],
            retry: 3,
        }),
    ),
    beat<PlaceName>('nilhoof', metNilhoof, 'nilhoof', talk('nilhoof', who('Nilhoof', [2315, 9806, 3]))),
    beat<PlaceName>(
        'brew',
        any(ashes, "Iban's ashes", 'Dwarf brew', said(/^You pour the strong alcohol/)),
        'brewery',
        use('brew', 'Bucket', 'Barrel', [2327, 9801, 2], { on: [2327, 9799], retry: 3 }),
    ),
    beat<PlaceName>(
        'cat',
        any(catGone, 'Witches cat'),
        'cat',
        task('cat', interact, { target: 'npc', name: '^Witches cat$', option: '^Pick-up$' }, [], { retry: 5 }),
    ),
    beat<PlaceName>(
        'cat-out',
        catGone,
        'witch',
        use('cat-out', 'Witches cat', 'Door', undefined, {
            on: [2158, 4566],
            expect: 'takes the cat inside|busy playing',
            retry: 3,
        }),
    ),
    beat<PlaceName>(
        'witch-door',
        any(hasDoll, inHouse),
        'witch',
        op('witch-door', 'Door', 'Open', undefined, { on: [2158, 4566], expect: 'busy talking to the cat', retry: 3 }),
    ),
    beat<PlaceName>(
        'doll',
        hasDoll,
        undefined,
        op('doll', 'Chest', '^(Open|Search)$', undefined, {
            on: [2157, 4564],
            expect: 'Inside you find a book',
            retry: 4,
        }),
    ),
    beat<PlaceName>(
        'doll-again',
        any('Doll of iban', ibanDead),
        'nilhoof',
        talk('doll-again', who('Nilhoof', [2315, 9806, 3]), { retry: 3 }),
    ),
    demon('holthion', 'Holthion', 'Amulet of holthion'),
    demon('doomion', 'Doomion', 'Amulet of doomion'),
    demon('othainian', 'Othainian', 'Amulet of othanian'),
    beat<PlaceName>(
        'shadow',
        any(shadow, "Iban's shadow"),
        'shadow',
        // A demon back from the dead follows the bot here: it opens the chest under its blows.
        op('shadow', 'Chest', 'Open', undefined, {
            on: [2136, 4578],
            expect: 'strange dark liquid',
            escape: true,
            handOver: true,
            retry: 5,
        }),
    ),
    beat<PlaceName>('shadow-in', shadow, undefined, mix('shadow-in', "Iban's shadow", 'Doll of iban')),
    beat<PlaceName>(
        'pour',
        any(ashes, "Iban's ashes", said(/^You pour the strong alcohol/)),
        'tomb',
        use('pour', 'Dwarf brew', 'Tomb', undefined, { on: [2356, 9800], retry: 3 }),
    ),
    beat<PlaceName>(
        'burn-tomb',
        any(ashes, "Iban's ashes"),
        'tomb',
        use('burn-tomb', 'Tinderbox', 'Tomb', undefined, {
            on: [2356, 9800],
            expect: 'ashes of Iban|find nothing',
            retry: 3,
        }),
    ),
    beat<PlaceName>('ashes-in', ashes, undefined, mix('ashes-in', "Iban's ashes", 'Doll of iban')),
    beat<PlaceName>(
        'kalrag',
        blood,
        'kalrag',
        fight('kalrag', 'Kalrag', [2356, 9911, 10, 0], {
            p: { ...FIGHT, ...PROTECT, lone: true, respawnWaitTicks: 120, handOver: true },
            retry: 3,
        }),
    ),
    beat<PlaceName>(
        'dove',
        any(dove, "Iban's dove"),
        'dove',
        op('dove', 'Cage', 'Search', undefined, {
            on: [2134, 4702],
            expect: 'bites into your arm|gauntlets protect',
            handOver: true,
            retry: 4,
        }),
    ),
    beat<PlaceName>('dove-in', dove, undefined, mix('dove-in', "Iban's dove", 'Doll of iban')),
    beat<PlaceName>(
        'disciple',
        any(ibanDead, all(robes(ROBE_TOP), robes(ROBE_BOTTOM))),
        'disciples',
        task(
            'make-room',
            items,
            v => ({ drop: SPARE.filter(i => v.inv(i) > 0).map(item => ({ item: exactName(item).source })) }),
            [v => v.free < 6, v => SPARE.some(i => v.inv(i) > 0)],
            { retry: 2 },
        ),
        fight('disciple', 'Iban disciple', [2154, 4647, 9, 1], {
            // with PROTECT the fight is taken on without food as well
            p: { ...FIGHT, ...PROTECT, ...loot('Robe of zamorak') },
            until: all(robes(ROBE_TOP), robes(ROBE_BOTTOM)),
            retry: 4,
        }),
    ),
    beat<PlaceName>(
        'altar',
        ibanDead,
        undefined,
        task('altar', iban, {}, inTemple, { retry: 3 }),
        eatUp('before-iban', FOOD, 60, 70, places.temple),
        ...makeRoom(
            'undress-room',
            { slots: v => v.state.equipment.length, food: FOOD, leave: IBAN_FOOD, also: DONE_WITH },
            [places.temple, overdressed],
        ),
        task('undress', items, { unequip: ['all'] }, [places.temple, overdressed], { retry: 2 }),
        task(
            'robes',
            items,
            {
                equip: [
                    { name: '^Robe of zamorak$', id: ROBE_TOP },
                    { name: '^Robe of zamorak$', id: ROBE_BOTTOM },
                ],
            },
            [places.temple, not(dressed)],
            { retry: 2 },
        ),
        op('temple-door', 'Door', 'Open', undefined, [places.temple, dressed], { on: [2143, 4647], retry: 4 }),
    ),
]);

/** The next act needs a walk through the Pass to its place. */
const walkNext: Cond = v => {
    const place = tale.placeOf(v);
    return place !== undefined && !places[place](v);
};
const altarNext = tale.isNext('altar');

/** The kit that takes a bot in: the bridge, the rope swing, the cell and the brew for the tomb need all of it. */
const KIT = ['Tinderbox', 'Rope', 'Spade', 'Bucket'];
const bow = (v: PlanView) => v.state.inventory.some(i => /bow$/i.test(i.name));
/** One in four shots at the bridge misses at Ranged 25, and there are no more arrows in there. */
const ARROWS = 10;
const arrows = (v: PlanView) => count(v, /arrow$/i) >= ARROWS;
/** No fight in there is won with bare hands, and a death takes the weapon. */
const armed: Cond = v => v.held(MELEE) > 0;
/** No way in with fewer. */
const LEAST_FOOD = 6;
const foodHeld = (v: PlanView) => FOOD.reduce((n, f) => n + v.inv(f), 0);
const kitReady: Cond = v => KIT.every(i => v.inv(i) > 0) && bow(v) && arrows(v) && foodHeld(v) >= LEAST_FOOD;
const KIT_KEEPS = [...KIT, BOW, ARROW, 'Doll of iban', GIFT];
const kitSlots = (v: PlanView) =>
    KIT.filter(i => v.inv(i) === 0).length +
    (bow(v) ? 0 : 1) +
    (arrows(v) ? 0 : 1) +
    Math.max(0, LEAST_FOOD - foodHeld(v));

export default questSteps(ID, {
    name: 'underground-pass',
    description:
        'Underground Pass to done: King Lathas, Koftik, the orbs, the unicorn, three paladins, Nilhoof, the witch, the four parts of the doll, Iban, Koftik, King Lathas. Reads the quest journal.',
    requires: {
        'Ranged 25 for King Lathas, unless begun': any(begun(ID), v => v.level('Ranged') >= 25),
        'Prayer 43 for Protect from Melee': v => v.level('Prayer') >= 43,
        'Thieving 50 for the cages': v => v.level('Thieving') >= 50,
        'Biohazard done': v => v.questDone('biohazard'),
    },
    bankNeeds: [
        { item: BOW, unless: ibanDead },
        { item: ARROW, count: ARROWS, unless: ibanDead },
        ...KIT.map(item => ({ item, unless: ibanDead })),
        { item: leastFood(12), count: LEAST_FOOD, label: 'food', unless: ibanDead },
        { item: 'Rope', count: 2, label: 'Rope (every way in takes one: this one after a death)', optional: true },
        ...[BOW, 'Tinderbox', 'Spade'].map(item => ({
            item,
            count: 2,
            label: `${typeof item === 'string' ? item : 'bow'} (a second: a full pack may drop it at Iban's doors, and Regicide wants one)`,
            optional: true,
        })),
    ],
    needsUnless: inside,
    deadEnds: { 'no-weapon': all(not(inside), not(armed), v => v.bank(MELEE) === 0) },
    fails: { retry: 3 },
    flags: {
        burnt: orbsBurnt,
        unicorn: unicornDead,
        door: doorOpen,
        nilhoof: metNilhoof,
        doll: hasDoll,
        parts: any(blood, dove, ashes, shadow),
        iban: ibanDead,
    },
    steps: readFirst(
        ID,
        MOVERS,
        // the spiders by Kalrag hold the journal shut: it is read once the bot is out of their reach
        task(
            'journal-blood',
            journal,
            { quest: ID },
            [
                bloodUnread,
                not(bloodWritten),
                not(places.kalrag),
                v => journalReadBlocker(v.state) === null,
                not(inCombat),
            ],
            { retry: 3 },
        ),
        // --- the end: out with Koftik, and the king ---
        talk('lathas-end', LATHAS, [ibanDead, not(inside), not(outCave)]),
        task('thrown-out', wait, { ticks: 30 }, [ibanDead, cavern], { until: outCave, retry: 3 }),
        op('koftik-out', 'Cave', 'Enter', [2441, 9607, 2], [ibanDead, outCave], { on: [2438, 9607], retry: 4 }),
        op('leave', 'Underground Pass Exit', 'Leave', undefined, [ibanDead, at('entrance')], {
            on: [2496, 9713],
            retry: 3,
        }),
        // nothing to throw: out again, and Nilhoof has another
        op('temple-out', 'Door', 'Open', undefined, [inTemple, not(ibanDead), not('Doll of iban')], {
            on: [2143, 4647],
            retry: 4,
        }),
        // --- the start: the kit, the king, the tracker ---
        kitRoom(() => KIT_KEEPS, kitSlots, [not(inside), not(ibanDead), not(kitReady)]),
        ...dressUp([MELEE, ...armourFor('doomion')], [not(inside), not(ibanDead)]),
        bank(
            'kit',
            undefined,
            {
                take: [
                    topUp(BOW, 1),
                    topUp(ARROW, ARROWS),
                    ...KIT.map(i => topUp(i, 1)),
                    { fill: leastFood(12), count: FOOD_COUNT },
                ],
            },
            [not(inside), not(ibanDead), not(kitReady)],
            { retry: 2, optionalItems: [BOW, ARROW] },
        ),
        talk('lathas', LATHAS, not(sent)),
        op(
            'koftik',
            'Cave entrance',
            'Enter',
            [2434, 3315, 2],
            [sent, not(metKoftik), not(ibanDead), not(inside), armed],
            {
                ch: ["I'll take my chances"],
                on: [2433, 3313],
                retry: 3,
            },
        ),
        op('enter', 'Cave entrance', 'Enter', [2434, 3315, 2], [metKoftik, not(inside), any(armed, ibanDead)], {
            on: [2433, 3313],
            retry: 3,
        }),
        // --- in the Pass ---
        wieldBest('wield', MELEE, [inside, not(at('bridge')), not(altarNext), not(ibanDead)], { retry: 2 }),
        eatUp('eat', FOOD, 40, 60, [inside, not(at('bridge')), not(inCombat)]),
        // the paladins' beat makes its own room, and leaves a hurt bot its fish
        ...keepSlot('slot', FOOD, [inside, not(ibanDead), not(places.paladins), not(altarNext)]),
        op('leave-witch', 'Door', 'Open', undefined, [inHouse, hasDoll], { on: [2158, 4566], retry: 4 }),
        raw(c =>
            phase(pass, v => walkTo(PLACES[tale.placeOf(v)!]), {
                name: 'walk',
                when: staged(c, inside, not(ibanDead), not(inHouse), not(inTemple), walkNext),
                onFail: 'retry',
                maxFails: 3,
            }),
        ),
        raw(c =>
            phase(pass, () => walkTo(PLACES.temple), {
                name: 'to-temple',
                when: staged(c, altarNext, not(inTemple), not(places.temple)),
                onFail: 'retry',
                maxFails: 3,
            }),
        ),
        ...tale.steps,
    ),
});
