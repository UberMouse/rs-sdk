// Heroes' Quest for the main account, in the Phoenix Gang (server/content/scripts/quests/quest_hero; quest id hero;
// wiki/quests/heros-quest.md), with a partner account in the Black Arm Gang (plans/heroes-quest-partner.ts, which must be
// played up to its wait in the Shrimp and Parrot before).
// Achietties, the Ice Queen's gloves, Straven, slime from Gerrant, the firebird on Entrana, Brimhaven (Alfonse, Charlie,
// the key from the partner, Grip shot through the arrow slit, a candlestick from the partner), Straven's armband, Taverley
// Dungeon (a harralander from the Chaos druids unless one is held, the Dusty key, the eel cooked on the spot), Achietties.
//
// The stage is read from the journal, the three things it asks for from the pack.
// Runes for the teleports are part of the kit: the Ice Queen's cave has no walk out, and every long way counts on them.
// Lost on the way and got again: gloves, slime, feather, armband (Straven has a spare), Dusty key. What a death takes of
// the kit comes from the bank again (`refit`, `bow`, `gear`): runes, coins, food, armour, Rune scimitar, a bow, arrows. With
// none there the plan does the rest and ends with a dead end by name (`no-runes`, `no-coins`, `no-food`, `no-bow`). The
// Miscellaneous key comes from the partner again; a candlestick lost once he has given Katrine his own does not. The wait
// for him is bounded: the plan then fails with code no-partner and can be run again any time later.
// Optional in the kit: a harralander, identified or not. With one the Chaos druids are passed by; without, one kill in 20
// drops it (98 to 1,649 ticks in the runs played).
import { nearestWay } from '@conductor/lib/walk-graph';
import { CONNECTORS, MAX_HOPS } from '@conductor/lib/connectors';
import { NO_ACCOUNT } from '@conductor/lib/account';
import { foodHeal, foodOf, FOODS, leastBite } from '@conductor/lib/food';
import { exact, PICKAXE } from '@conductor/lib/intents';
import { isTeleportRune, TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { stageStale } from '@conductor/lib/quest-stage';
import {
    ARDOUGNE_SOUTH,
    AT_PARROT,
    brimhavenDeck,
    canCast,
    CANDLESTICK,
    cast,
    FARE,
    heroAt,
    onKaramja,
    sailBack,
    toBrimhaven,
    holds,
    ID,
    inStoreRoom,
    KEY,
    SLIT,
    TRAVEL_KIT,
    travelLost,
} from '@conductor/plans/lib/heroes';
import {
    all,
    any,
    bank,
    begun,
    buy,
    type Cond,
    cont,
    dialogOpen,
    did,
    down,
    fight,
    fightFirst,
    fromBank,
    roomFor,
    get,
    go,
    inBox,
    inv,
    mix,
    not,
    op,
    open,
    questSteps,
    raw,
    ran,
    refitAll,
    stage,
    staged,
    started,
    talk,
    tally,
    task,
    up,
    upTo,
    use,
    wear,
    who,
} from '@conductor/plans/lib/quest-steps';
import { unequipAll } from '@conductor/plans/lib/phases';
import dustyKeyPlan, { inCell } from '@conductor/plans/dusty-key';
import { seesLoc } from '@conductor/plans/lib/quest-facts';
import firemaking from '@conductor/tasks/firemaking';
import { progressFlags } from '@conductor/plans/lib/quest-plan';
import handOver from '@conductor/tasks/hand-over';
import herblore from '@conductor/tasks/herblore';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import { type Phase, phase, type PlanView } from '@conductor/lib/plan';
import journal from '@conductor/tasks/journal';
import teleport from '@conductor/tasks/teleport';
import wait from '@conductor/tasks/wait';
import { PARTNER_NO_GAIN, partnerItemId, patience } from '@conductor/lib/partner';
import { exactName } from '@conductor/lib/util';
import { XP_RATE } from '@conductor/lib/xp-rate';

const MOVERS = ['grip-falls', 'achietties', 'straven-start', 'alfonse', 'charlie', 'grip', 'straven-armband'];
const toStraven = heroAt('hero_started');
const toAlfonse = heroAt('hero_phoenix_gangmember_spoken');
const toCharlie = heroAt('hero_phoenix_talked_alfonse');
const toGrip = heroAt('hero_phoenix_talked_charlie');
const gripDead = heroAt('hero_phoenix_killed_grip');
const rewarded = heroAt('hero_phoenix_obtained_armband');
const pastStraven = any(toAlfonse, toCharlie, toGrip, gripDead, rewarded);

const gloves = tally(v => v.inv('Ice gloves') + v.worn('Ice gloves'));
const feather = inv('Fire feather');
const LAVA_EEL = exact('Lava eel', 'Achietties asks for no other, and it is not to eat');
const eel = inv(LAVA_EEL);
const rawEel = inv('Raw lava eel');
const armband = inv("Thieves' armband");
const slime = inv('Blamish snail slime');
const oil = inv('Blamish oil');
const oilyRod = inv('Oily fishing rod');
const rod = inv('Fishing rod');
const bait = inv('Fishing bait');
const vial = inv('Vial of water');
const potion = inv('Unfinished potion');
const harralander = inv('Harralander');
/** Every unidentified herb is a "Herb"; the client tells them apart by id. */
const UNIDENTIFIED_HARRALANDER = 205;
const rightHerb: Cond = v => v.state.inventory.some(i => i.id === UNIDENTIFIED_HARRALANDER);
/** The other herbs, identified: of no use here. */
const CLEAN = /^(Guam leaf|Marrentill|Tarromin|Ranarr weed|Irit leaf|Avantoe|Kwuarm|Cadantine|Dwarf weed)$/;
/** One of each is enough. */
const ONE_OF = ['Harralander', 'Tinderbox', 'Logs'];
/**
 * What a pack too full for the druids' drops can spare, as `items` drops it: each kind of the unidentified herbs, the other
 * clean ones, all but one of what is needed once; with none of these the weakest bite of more than four.
 */
const surplus = (v: PlanView) => {
    const held = v.state.inventory;
    const count = (id: number) => held.filter(i => i.id === id).length;
    const kinds = (is: (name: string) => boolean) => [
        ...new Map(held.filter(i => is(i.name)).map(i => [i.id, i])).values(),
    ];
    const drops = [
        ...kinds(name => name === 'Herb' || CLEAN.test(name)).map(i => ({ ...i, count: count(i.id) })),
        ...kinds(name => ONE_OF.includes(name)).map(i => ({ ...i, count: count(i.id) - 1 })),
    ].filter(i => i.count > 0);
    const meals = held.filter(i => FOOD.includes(i.name));
    const bite = meals.length > 4 ? leastBite(meals) : undefined;
    if (!drops.length && bite) drops.push({ ...bite, count: 1 });
    return drops.map(i => ({ item: exactName(i.name).source, id: i.id, count: i.count }));
};
const dustyKey = inv('Dusty key');
const jailKey = inv('Jail key');
const miscKey = holds('misc_key');
const candlestick = holds('petecandlestick');
/** Everything the eel needs from Port Sarim. */
const tackle = any(eel.some, rawEel.some, all(bait.some, any(oilyRod.some, all(rod.some, any(oil.some, slime.some)))));

// Places.
const island = inBox(2800, 2879, 3328, 3400, 0);
const entranaDeck = inBox(2816, 2840, 3328, 3336, 1);
const phoenixCellar = inBox(3225, 3256, 9740, 9790);
const taverley = inBox(2814, 2970, 9660, 9860, 0);
const kitchen = inBox(2787, 2795, 3190, 3192, 0);
/** Behind the kitchen's wall panel: Mr Olbors' garden, and the store room beside Grip's cabinet. */
const behind = inBox(2780, 2786, 3188, 3199, 0);
const inside = any(kitchen, behind);
/**
 * No candlestick came: the partner has not got the keyring (he leaves one he is not sure of, and it lies for 200 ticks
 * only), or he lost the candlesticks in a death. He then offers a key, which ends the wait at once. Grip can be shot again,
 * so for each wait that came to nothing the bot goes back to the slit, until a kill of its own or AGAIN_TRIES tries: a
 * lure can fail, and another player's shot draws him away. Without a key it asks for one first, and after a wait for that
 * in vain for the candlestick again: what the partner holds it cannot see.
 */
const vain: Cond = v =>
    gripDead(v) && candlestick.none(v) && v.count('no-candlestick') > v.count('grip-over') + v.count('no-key');
const again: Cond = all(vain, miscKey.some);
const keyAgain: Cond = all(vain, miscKey.none);
const CANDLESTICK_TICKS = 1500;
const KEY_TICKS = 600;
/** What a try at the slit waits for Grip. */
const SHOT_TICKS = 300;
const AGAIN_TRIES = 12;
/** Seen from the slit, as Grip's fight is. */
const keyringLies: Cond = v => v.state.groundItems.some(g => g.id === partnerItemId('grip_keys'));
const gripFights: Cond = v => v.state.nearbyNpcs.some(n => n.name === 'Grip' && (n.inCombat || n.hp === 0));
const GRIP_HP = 25;
const XP_A_HIT = 4 * XP_RATE;
/** The last try at the slit killed Grip: the quest's stage says so of the first, the XP of all his Hitpoints of a later one. */
const shotGrip: Cond = v =>
    v.runs('grip-again') === 0 ? v.runs('grip') > 0 : v.count(`grip-shot-${v.runs('grip-again')}`) > 0;
/**
 * The partner takes the keyring for ours once the bot leaves the store room (heroes-quest-partner.ts). So it does not
 * leave while one lies there, or is about to, that is not of its own kill.
 */
const stays: Cond = all(inStoreRoom, not(shotGrip), any(keyringLies, gripFights));
const atSlit: Cond = v => v.x === SLIT.x && v.z === SLIT.z;

// The Ice Queen's caves: ladders between walled bits of mountain and cave, each on the walk from one landing only.
const iceCave = inBox(2810, 2885, 9895, 9990, 0);
const icePeak = inBox(2816, 2866, 3500, 3526, 0);
const reaches =
    (x: number, z: number): Cond =>
    v => {
        if (!iceCave(v) && !icePeak(v)) return false;
        const from = { x: v.x, z: v.z, level: v.floor };
        const beside = [
            { x: x - 1, z, level: 0 },
            { x: x + 1, z, level: 0 },
            { x, z: z - 1, level: 0 },
            { x, z: z + 1, level: 0 },
        ];
        return (
            nearestWay(from, beside, { account: NO_ACCOUNT, connectors: CONNECTORS, maxHops: MAX_HOPS }) !== undefined
        );
    };

/** Whatever heals, but for the eel he goes for. */
const FOOD = FOODS.filter(name => name !== LAVA_EEL);
const RUNES = { p: { spells: true as const } };
const VARROCK_EAST = { x: 3253, z: 3420, radius: 4 };
/** What the Entrana boat lets on board of what the plan carries. */
const ON_BOARD = [
    'Coins',
    'Ice gloves',
    'Fishing rod',
    'Fishing bait',
    'Oily fishing rod',
    'Blamish snail slime',
    'Blamish oil',
    'Unfinished potion',
    'Harralander',
    // an unidentified one
    'Herb',
    'Vial of water',
    'Dusty key',
    'Miscellaneous key',
    "Pete's candlestick",
    "Thieves' armband",
    LAVA_EEL,
    'Raw lava eel',
    'Tinderbox',
    'Logs',
];
const armed: Cond = v =>
    v.state.equipment.some(i => i.name !== 'Ice gloves') ||
    v.state.inventory.some(i => !ON_BOARD.includes(i.name) && !isTeleportRune(i.name));
const BOW = exact('Maple shortbow', 'the kit names it: a few shots at Grip want no better');
const ARROWS = exact('Steel arrow', 'the kit names them, for that bow: Grip has 25 Hitpoints');
const bow = tally(v => v.inv(BOW) + v.worn(BOW));
const arrows = tally(v => v.inv(ARROWS) + v.worn(ARROWS));
/** Something to shoot Grip with, or no more of it in the bank. */
const armedForGrip = all(bow.some, arrows.some);
const bankHasBow: Cond = v => (bow(v) > 0 || (v.bank(BOW) ?? 1) > 0) && (arrows(v) > 0 || (v.bank(ARROWS) ?? 1) > 0);
const SWORD = exact(
    'Rune scimitar',
    'what the account fights with by then: the kit names it, and a death fetches the same',
);
const sword = tally(v => v.inv(SWORD) + v.worn(SWORD));
/** Against the Blue dragons on the way to the eels; the game's name for the anti-dragon shield. */
const SHIELD = 'Dragonfire shield';
const shield = tally(v => v.inv(SHIELD) + v.worn(SHIELD));
const ARMOUR = exact(
    ['Adamant full helm', 'Adamant platebody', 'Adamant platelegs'],
    'what the account wears by then, and what ICE_FOOD was counted in',
);

const STRAVEN = who('Straven', [3246, 9781, 2, 0]);
const ACHIETTIES = who('Achietties', [2903, 3510, 3, 0]);
const LADDER = { on: [3244, 3383, 0] as const };
const forStraven = any(toStraven, all(gripDead, candlestick.some), all(rewarded, armband.none, eel.none));
const noPickaxe: Cond = v => v.held(PICKAXE) === 0;
const onMainland = not(any(island, entranaDeck, onKaramja, brimhavenDeck, taverley, phoenixCellar, iceCave, icePeak));
/** The Hitpoints the pack's food heals. */
const food = tally(v => FOOD.reduce((n, name) => n + v.inv(name) * foodHeal(name), 0));
/** The Hitpoints the Ice warriors on the way and the Ice Queen take of a bot in adamant: five or six Swordfish. */
const ICE_FOOD = 84;
/** Of any kind: a dozen of the least of it heals as much. */
const ICE_MEALS = Math.ceil(ICE_FOOD / Math.min(...FOOD.map(foodHeal)));
/** How many of the strongest in the pack heal that; more than it holds when they do not. */
const iceMeals = (v: PlanView) => {
    const bites = FOOD.flatMap(name => Array<number>(v.inv(name)).fill(foodHeal(name))).toSorted((a, b) => b - a);
    let healed = 0;
    const last = bites.findIndex(hp => (healed += hp) >= ICE_FOOD);
    return last < 0 ? Infinity : last + 1;
};
/** To the gloves only with the runes for the way back: the last cave has no walk out. */
const forGloves = all(gloves.none, feather.none, canCast('varrock'));
const toShoot = any(toAlfonse, toCharlie, toGrip, again);
/** Not without the bow while the bank has it. */
const forBow = all(toShoot, not(armedForGrip), bankHasBow);
/** Nothing to light the fire with: the eel is cooked in Varrock. */
const noFire = all(rawEel.some, any(inv('Tinderbox').none, inv('Logs').none), not(seesLoc('Fire', { within: 8 })));
/** Once a run, what the bank has of it. */
const ungeared = all(any(sword.none, shield.none), did('gear').none);
const allThree = all(feather.some, eel.some, armband.some);

/** What the plan takes along and no phase fetches again but the ones that bank by themselves. */
const KEEP = [...ON_BOARD, 'Fire feather', ...TELEPORT_KIT, ...FOOD, PICKAXE, SWORD, SHIELD, ...ARMOUR, BOW, ARROWS];
const wonGloves = any(gloves.some, feather.some);
/** `stash` is about to empty the pack for Entrana. */
const stashes = all(pastStraven, feather.none, gloves.some, armed);
const inShops = all(pastStraven, wonGloves, not(any(tackle, stashes, onKaramja, island)));
const forEel = all(rewarded, eel.none, rawEel.none, not(ungeared));
/** Gear about to be put on: its slots come free. */
const toWear = tally(v => [SWORD, SHIELD, ...ARMOUR].filter(i => v.worn(i) === 0 && v.inv(i) > 0).length);
const mixed = any(potion.some, oil.some, rightHerb, all(harralander.some, vial.some));
const room = roomFor({
    keep: KEEP,
    ahead: [
        [1, all(gloves.none, feather.none)],
        [1, all(gloves.none, feather.none, noPickaxe)],
        [1, all(pastStraven, feather.none, gloves.some, not(stashes), not(onKaramja))],
        [1, all(inShops, rod.none, oilyRod.none)],
        [1, all(inShops, bait.none)],
        [1, all(inShops, slime.none, oil.none, oilyRod.none)],
        // The key is gone, or stays, when the candlestick comes.
        [1, all(any(toAlfonse, toCharlie, toGrip), wonGloves, miscKey.none, not(any(stashes, island)))],
        [1, all(gripDead, candlestick.none)],
        [1, all(rewarded, armband.none, eel.none)],
        // The herb, the vial, the jail's key and the Dusty key; below, `room` sees to what the druids drop.
        [v => Math.max(0, 4 - toWear(v)), all(forEel, oilyRod.none, not(taverley))],
        [2, all(forEel, oilyRod.none, not(mixed), taverley, v => surplus(v).length === 0)],
        [v => Math.max(0, (dustyKey(v) > 0 ? 1 : 2) - toWear(v)), all(forEel, oilyRod.some)],
    ],
    // The Ice Queen takes six, and the dungeon some.
    food: FOOD,
    spare: v => (gloves(v) + feather(v) === 0 ? iceMeals(v) : rewarded(v) ? 4 : 2),
});
/** From where no bank is, and no other step leads to one. */
const boxedIn = any(iceCave, icePeak, taverley, island);

/** One Harralander in some twenty kills. */
const druids = (name: string, loot: string[], when: Cond) =>
    fight(name, 'Chaos druid', [2933, 9849, 8, 0], when, {
        p: { weapon: SWORD, skill: 'Strength', allowMaxed: true, food: FOOD, loot },
        until: v => rightHerb(v) || (harralander.some(v) && vial.some(v)) || v.free < 2,
        retryUnhurt: 3,
    });

/**
 * Grip, called to his cabinet by the partner. The circle ends on the slit's own row, z 3198: a shot at him a tile south
 * walks the bot off the slit, and the next try starts on it again.
 */
const shoot = (name: string, when: Cond | undefined, more: { retryUnhurt: number; counts?: Phase['counts'] }) =>
    fight(name, 'Grip', [2778, 3208, 11, 0], when ? all(atSlit, when) : atSlit, {
        p: {
            skill: 'Ranged',
            weapon: BOW,
            ammo: ARROWS,
            overFence: true,
            food: FOOD,
            kills: 1,
            respawnWaitTicks: SHOT_TICKS,
        },
        until: v => !atSlit(v) && !v.state.nearbyNpcs.some(n => n.name === 'Grip' && n.inCombat),
        ...more,
    });

const seesGrip: Cond = v => v.state.nearbyNpcs.some(n => n.name === 'Grip');
/**
 * Every one of his Hitpoints was the bot's, and he fell: no other player's shot was in it. A shot can draw the bot off the
 * slit, so it can take several tries: `grip-hit-<n>` is counted for each Hitpoint of his nth life the bot has seen.
 */
const shotAgain: Phase['counts'] = (r, v, now) => {
    if (!now) return [];
    const tries = now.runs('grip-again');
    const fell = r.status === 'done' && r.code === 'kills';
    // Out of sight before the try: another Grip than the one shot at before.
    const life = v.count('grip-life') + (seesGrip(v) ? 0 : 1);
    const hits = Math.floor((r.xpGained.Ranged ?? 0) / XP_A_HIT + 1e-6);
    const counted = [
        ...(seesGrip(v) ? [] : ['grip-life']),
        ...Array<string>(hits).fill(`grip-hit-${life}`),
        ...(fell || !seesGrip(now) ? ['grip-life'] : []),
    ];
    if (fell && v.count(`grip-hit-${life}`) + hits >= GRIP_HP) return [...counted, `grip-shot-${tries}`, 'grip-over'];
    return tries % AGAIN_TRIES === 0 ? [...counted, 'grip-over'] : counted;
};

const FLAGS = Object.entries({
    straven: toStraven,
    alfonse: toAlfonse,
    charlie: toCharlie,
    grip: toGrip,
    gripDead,
    rewarded,
    gloves: gloves.some,
    feather: feather.some,
    tackle,
    oil: oil.some,
    oilyRod: oilyRod.some,
    potion: potion.some,
    harralander: harralander.some,
    jailKey: jailKey.some,
    dustyKey: dustyKey.some,
    rawEel: rawEel.some,
    eel: eel.some,
    miscKey: miscKey.some,
    candlestick: candlestick.some,
    armband: armband.some,
});

export default questSteps(ID, {
    name: 'heroes-quest',
    description:
        "Heroes' Quest in the Phoenix Gang with a partner account in the Black Arm Gang (heroes-quest-partner, waiting in the Shrimp and Parrot): ice gloves, fire feather, thieves' armband, lava eel.",
    requires: {
        'Mining 50, Fishing 53, Cooking 53, Herblore 25, Ranged 30, Magic 51': v =>
            v.level('Mining') >= 50 &&
            v.level('Fishing') >= 53 &&
            v.level('Cooking') >= 53 &&
            v.level('Herblore') >= 25 &&
            v.level('Ranged') >= 30 &&
            v.level('Magic') >= 51,
    },
    fails: { retryUnhurt: 4 },
    noGain: PARTNER_NO_GAIN,
    // A shot at Grip that came to nothing leaves no trace: the number of tries shows the plan is not idle.
    deadEnds: {
        'no-runes': all(gloves.none, feather.none, not(canCast('varrock'))),
        'no-pickaxe': all(gloves.none, feather.none, noPickaxe),
        'no-food': all(gloves.none, feather.none, onMainland, food.lt(ICE_FOOD)),
        'no-bow': all(toShoot, not(armedForGrip)),
        'no-coins': all(any(toAlfonse, toCharlie, toGrip, gripDead), not(onKaramja), inv('Coins').lt(FARE)),
    },
    progress: v =>
        `${progressFlags(v, ID, FLAGS)}|${v.runs('grip')},${v.runs('grip-again')},${v.runs('candlestick')},${v.runs('take-key')}`,
    steps: [
        cont('dialog', dialogOpen, { skip: true }),
        fightFirst(ID),
        // The stage moves as he falls, some ticks after his last hitpoint.
        // The partner must see the keyring lie there before the bot leaves.
        task('grip-falls', wait, { ticks: 12 }, v => v.lastDone('grip', 'grip-again'), { until: keyringLies }),
        task('journal-read', journal, { quest: ID }, [started(ID), stageStale(ID, MOVERS)], { retry: 6 }),
        op('off-entrana-deck', 'Gangplank', /Cross/, undefined, entranaDeck, { on: [2834, 3333, 1] }),
        op('off-brimhaven-deck', 'Gangplank', /Cross/, undefined, brimhavenDeck, { on: [2774, 3234, 1] }),

        // --- the hideout under Varrock ---
        talk('straven-start', STRAVEN, [phoenixCellar, toStraven]),
        talk('straven-armband', STRAVEN, [phoenixCellar, forStraven, any(candlestick.some, v => v.free > 0)], {
            obtains: ["Thieves' armband"],
        }),
        up('hideout-up', [3244, 9782, 2], phoenixCellar),

        // --- done ---
        stage(
            all(allThree, not(inside)),
            cast('cast-falador', 'falador'),
            go('to-achietties', [2903, 3508], v => !v.within({ x: 2903, z: 3508, radius: 12 }), { tol: 4, ...RUNES }),
            talk('achietties-finish', ACHIETTIES),
        ),
        talk('achietties', ACHIETTIES, not(begun(ID)), {
            ch: ["I'm a hero, may I apply to join", "I'll start looking for all those things"],
        }),

        ...sailBack(all(not(inside), any(room.short, forBow))),
        // A death: Lumbridge, and all but three things of the pack lost.
        refitAll(
            [
                ...TRAVEL_KIT,
                [SWORD, 1],
                ...ARMOUR.map(piece => [piece, 1] as [string, number]),
                [PICKAXE, 1],
                ['Tinderbox', 1],
                ['Logs', 1],
            ],
            [onMainland, any(travelLost, all(gloves.none, feather.none, any(noPickaxe, sword.none)))],
            KEEP,
        ),
        fromBank(
            'achietties',
            {
                gloves: { item: 'Ice gloves', wanted: all(gloves.none, feather.none) },
                feather: { item: 'Fire feather', wanted: feather.none },
                // Gerrant gives no more slime while the bank holds any of the three.
                'oily-rod': { item: 'Oily fishing rod', wanted: all(eel.none, rawEel.none) },
                oil: { item: 'Blamish oil', wanted: not(tackle) },
                slime: { item: 'Blamish snail slime', wanted: not(tackle) },
                key: { item: 'Miscellaneous key', wanted: any(toCharlie, toGrip, all(gripDead, candlestick.none)) },
                candlestick: { item: "Pete's candlestick", wanted: gripDead },
                armband: { item: "Thieves' armband", wanted: rewarded },
                'raw-eel': { item: 'Raw lava eel', wanted: eel.none },
                eel: { item: LAVA_EEL, wanted: rewarded },
            },
            KEEP,
            [begun(ID), onMainland, not(allThree)],
        ),
        room.steps([onMainland, not(allThree)]),
        cast('back-for-room', 'ardougne', all(onKaramja, not(inside), room.short)),
        cast('out-for-room', 'varrock', all(boxedIn, room.short)),
        buy(
            'pickaxe',
            'Bob',
            { x: 3231, z: 3203 },
            [{ item: exact('Bronze pickaxe', 'any clears the rock slide, and it is the cheapest Bob has'), count: 1 }],
            [onMainland, gloves.none, feather.none, noPickaxe, inv('Coins').some, ran('pickaxe').none],
            { skip: 2 },
        ),

        // --- ice gloves ---
        bank(
            'ice-food',
            undefined,
            { take: [{ fill: foodOf(), count: ICE_MEALS }] },
            [onMainland, forGloves, not(noPickaxe), food.lt(ICE_FOOD), did('ice-food').none],
            { skip: 2 },
        ),
        stage(
            forGloves,
            ...ARMOUR.map(piece => wear(`${piece} for the ice`, [piece], v => v.inv(piece) > 0, { skip: 2 })),
            get('gloves', [2866, 9955, 12, 0], ['Ice gloves'], v =>
                v.state.groundItems.some(g => g.name === 'Ice gloves'),
            ),
            fight('ice-queen', 'Ice Queen', [2866, 9955, 10, 0], reaches(2866, 9953), {
                p: {
                    weapon: SWORD,
                    skill: 'Strength',
                    allowMaxed: true,
                    food: FOOD,
                    loot: ['Ice gloves'],
                    maxLevelGap: 60,
                },
                until: gloves.some,
                retryUnhurt: 3,
            }),
            // Wolves and Ice warriors on the way: the ladders are the way out of their fights.
            down('ice-down-3', [2859, 3518, 1], [icePeak, reaches(2859, 3519)], { on: [2859, 3519, 0], escape: true }),
            up('ice-up-2', [2857, 9918, 1], [iceCave, reaches(2857, 9917)], { on: [2857, 9917, 0], escape: true }),
            down('ice-down-2', [2827, 3511, 1], [icePeak, reaches(2827, 3510)], { on: [2827, 3510, 0], escape: true }),
            up('ice-up-1', [2824, 9908, 1], [iceCave, reaches(2824, 9907)], { on: [2824, 9907, 0], escape: true }),
            down('ice-down-1', [2847, 3513, 1], [icePeak, reaches(2848, 3513)], { on: [2848, 3513, 0], escape: true }),
            // The walk mines its way through the Rock slide at (2838,3517), with the pickaxe carried.
            go('rock-slide', [2846, 3514], [not(noPickaxe), food.ge(ICE_FOOD)], { tol: 2 }),
        ),
        task('out-of-ice-cave', teleport, { spell: 'varrock' }, iceCave),

        // --- Varrock: Straven, twice ---
        stage(
            [forStraven, not(inside)],
            cast('cast-varrock', 'varrock'),
            go('to-varrock', [3243, 3384], v => !v.within({ x: 3243, z: 3384, radius: 30 }), { tol: 4, ...RUNES }),
            down('hideout-down', [3243, 3382, 1], undefined, LADDER),
        ),

        // --- Port Sarim and Entrana ---
        stage(
            [pastStraven, feather.none, gloves.some, not(inside)],
            stage(
                island,
                get(
                    'feather',
                    [2847, 3386, 25, 0],
                    ['Fire feather'],
                    [v => v.worn('Ice gloves') > 0, v => v.state.groundItems.some(g => g.name === 'Fire feather')],
                ),
                wear('gloves-on', ['Ice gloves'], v => v.worn('Ice gloves') === 0),
                // It falls some ticks after the bird's last hitpoint.
                task('feather-falls', wait, { ticks: 8 }, v => v.lastDone('fire-bird'), {
                    until: v => v.state.groundItems.some(g => g.name === 'Fire feather'),
                    skip: true,
                }),
                fight('fire-bird', 'Entrana Fire Bird', [2847, 3386, 20, 0], undefined, {
                    p: { kills: 1, skill: 'Strength', allowMaxed: true, foodless: true },
                    retryUnhurt: 4,
                }),
            ),
            stage(
                armed,
                cast('cast-to-stash', 'varrock'),
                raw(c =>
                    unequipAll(
                        'strip',
                        staged(c, v => v.state.equipment.length > 0 && v.free >= v.state.equipment.length),
                    ),
                ),
                bank('stash', VARROCK_EAST, { keep: [...ON_BOARD, ...TELEPORT_KIT] }),
            ),
        ),
        stage(
            [pastStraven, not(tackle), not(inside), not(island), not(onKaramja)],
            cast('cast-to-port-sarim', 'falador'),
            buy(
                'tackle',
                'Gerrant',
                { x: 3013, z: 3223 },
                [
                    { item: 'Fishing rod', count: 1 },
                    { item: 'Fishing bait', count: 20 },
                ],
                any(bait.none, all(rod.none, oilyRod.none)),
            ),
            talk('slime', who('Gerrant', [3013, 3223, 4, 0]), [slime.none, oil.none, oilyRod.none], {
                ch: ['I want to find out how to catch a lava eel'],
                obtains: ['Blamish snail slime'],
            }),
        ),
        talk(
            'entrana-out',
            who('Monk of Entrana', [3047, 3236, 2]),
            [pastStraven, feather.none, gloves.some, not(island), not(inside)],
            {
                ch: ['Yes, okay'],
                p: { travels: true },
            },
        ),

        // --- Brimhaven ---
        stage(
            any(toAlfonse, toCharlie, toGrip, all(gripDead, candlestick.none)),
            cast('back-for-the-bow', 'ardougne', all(onKaramja, forBow)),
            stage(
                [not(onKaramja), any(not(toShoot), armedForGrip, bankHasBow)],
                cast('to-ardougne-bank', 'ardougne', not(armedForGrip)),
                bank(
                    'bow',
                    ARDOUGNE_SOUTH,
                    {
                        keep: [...ON_BOARD, 'Fire feather', ...TELEPORT_KIT],
                        take: [upTo(BOW, 1), upTo(ARROWS, 60), { fill: foodOf(), count: 4 }],
                    },
                    [toShoot, not(armedForGrip)],
                ),
                ...toBrimhaven,
            ),
            talk('alfonse', who('Alfonse the waiter', [2793, 3187, 3, 0]), toAlfonse, { ch: ['Do you sell Gherkins'] }),
            // The panel and the kitchen door are on no walk's map.
            task('stay-at-slit', wait, { ticks: 220 }, [stays, gripDead, not(again)], { until: not(stays) }),
            op('panel-back', 'Wall', 'Push', [2786, 3190, 1], [behind, any(all(gripDead, not(again)), miscKey.none)], {
                on: [2787, 3190, 0],
            }),
            open(
                'kitchen-out',
                'Door',
                [2788, 3190, 1],
                [kitchen, any(all(gripDead, not(again)), all(toGrip, miscKey.none))],
                {
                    on: [2788, 3189, 0],
                },
            ),
            stage(
                not(inside),
                task(
                    'candlestick',
                    handOver,
                    { area: AT_PARROT, get: [...CANDLESTICK], waitTicks: CANDLESTICK_TICKS },
                    [gripDead, not(vain)],
                    {
                        skip: patience(CANDLESTICK_TICKS),
                        // A full pack says nothing of the partner.
                        counts: r => (r.status === 'done' || r.code === 'pack-full' ? [] : ['no-candlestick']),
                    },
                ),
                task(
                    'take-key',
                    handOver,
                    { area: AT_PARROT, get: [...KEY], waitTicks: KEY_TICKS },
                    [any(toCharlie, toGrip, keyAgain), miscKey.none],
                    {
                        skip: patience(KEY_TICKS),
                        counts: (r, v) =>
                            r.status !== 'done' && r.code !== 'pack-full' && gripDead(v) ? ['no-key'] : [],
                    },
                ),
                open('kitchen-in', 'Door', [2788, 3188, 1], any(toCharlie, toGrip, again), { on: [2788, 3189, 0] }),
            ),
            talk('charlie', who('Charlie the cook', [2790, 3191, 3, 0]), [kitchen, toCharlie], {
                ch: ["I'm looking for a gherkin", "I want to steal Scarface Pete's candlesticks"],
            }),
            stage(
                [any(toGrip, again), miscKey.some],
                op('panel', 'Wall', 'Push', [2787, 3190, 1], kitchen, { on: [2787, 3190, 0] }),
                use('store-room', 'Miscellaneous key', 'Door', [2781, 3196, 1], [behind, not(inStoreRoom)], {
                    on: [2781, 3197, 0],
                }),
                wear('bow-on', [BOW, ARROWS], v => v.worn(BOW) === 0),
                go('to-slit', [SLIT.x, SLIT.z], [inStoreRoom, not(atSlit)], { tol: 0 }),
                shoot('grip', toGrip, { retryUnhurt: patience(SHOT_TICKS) }),
                shoot('grip-again', undefined, { retryUnhurt: patience(SHOT_TICKS), counts: shotAgain }),
            ),
        ),

        // --- Taverley Dungeon: the eel ---
        stage(
            [rewarded, eel.none, armband.some],
            stage(
                noFire,
                cast('cast-to-range', 'varrock'),
                use('cook-range', 'Raw lava eel', 'Range', [3237, 3403, 3], undefined, { obtains: [LAVA_EEL] }),
            ),
            stage(
                not(taverley),
                cast('cast-to-gear', 'varrock', ungeared),
                bank(
                    'gear',
                    VARROCK_EAST,
                    {
                        keep: [...ON_BOARD, 'Fire feather', ...TELEPORT_KIT],
                        take: [
                            upTo(SWORD, 1),
                            upTo(SHIELD, 1),
                            ...ARMOUR.map(a => upTo(a, 1)),
                            { fill: foodOf(), count: 6 },
                            upTo('Tinderbox', 1),
                            upTo('Logs', 1),
                            upTo('Vial of water', 1),
                        ],
                    },
                    ungeared,
                ),
                cast('cast-to-taverley', 'falador'),
                go('to-taverley', [2884, 3396], v => !v.within({ x: 2884, z: 3396, radius: 25 }), { tol: 4, ...RUNES }),
            ),
            wear('gear-on', [SWORD], v => v.worn(SWORD) === 0),
            // What the bank had of it.
            ...[SHIELD, ...ARMOUR].map(piece => wear(`${piece} on`, [piece], v => v.inv(piece) > 0, { skip: 2 })),
            // It never burns to nothing: a burnt one is the same Lava eel.
            use('cook', 'Raw lava eel', 'Fire', undefined, [rawEel.some, seesLoc('Fire', { within: 8 })], {
                obtains: [LAVA_EEL],
            }),
            task('fire', firemaking, { logs: 'Logs', count: 1, area: { x: 2889, z: 9770, radius: 6 } }, rawEel.some, {
                retry: 6,
            }),
            stage(
                oilyRod.none,
                mix('oil-rod', 'Blamish oil', 'Fishing rod', 'Oily fishing rod', oil.some),
                mix('oil', 'Blamish snail slime', 'Unfinished potion', 'Blamish oil', potion.some),
                mix('potion', 'Harralander', 'Vial of water', 'Unfinished potion', [harralander.some, vial.some]),
                task('identify', herblore, { mode: 'clean', herbs: ['harralander'] }, rightHerb, { skip: true }),
                raw(c =>
                    phase(items, v => ({ drop: surplus(v) }), {
                        name: 'room',
                        when: staged(c, not(rightHerb), v => v.free < 2 && surplus(v).length > 0),
                        onFail: 'retry',
                        maxFails: 3,
                    }),
                ),
                druids('druids-vial', ['Herb', 'Vial of water'], vial.none),
                druids('druids', ['Herb'], vial.some),
            ),
            raw(c =>
                dustyKeyPlan.phases.map(p => ({
                    ...p,
                    when: staged(c, any(all(dustyKey.none, oilyRod.some), inCell), p.when ?? (() => true)),
                })),
            ),
            // The spots lie behind the gate the Dusty key opens; the Blue dragons beside it breathe fire.
            // He goes on casting by himself; the cast again is for a spot that moved.
            task('fish', wait, { ticks: 100 }, v => v.lastDone('eel'), { until: rawEel.some, skip: true }),
            task(
                'eel',
                interact,
                {
                    target: 'npc',
                    name: '^Fishing spot$',
                    option: '^Bait$',
                    expect: 'cast out your line|attempt to catch an eel',
                    at: { x: 2889, z: 9767, level: 0, tolerance: 2 },
                },
                oilyRod.some,
                { until: rawEel.some, retry: 8 },
            ),
        ),
    ],
});
