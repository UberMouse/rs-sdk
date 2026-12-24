// The Fremennik Trials (quest id viking; server/content/scripts/quests/quest_viking). Seven trials give one council vote
// each (Brundt wants 7): Swensen's maze, Manni's drinking contest (cheat route), Olaf's lyre, Thorvald's Koschei (unarmed,
// the fourth form's killing blow is a fake death that still counts), Peer's riddle house, Sigmund's trading chain and
// Sigli's Draugen (stub: needs the locate task).
// One round: the kit from the Seers' bank, every start and the whole of Sigmund's asking in Rellekka, the forest (branch,
// Lalli, the Draugen), Askeladden (rock and note), the trade goods back round the town, Lalli's stew, Seers (wheel, keg),
// home past the workman and the altar, the stage and the contest, and Peer last: his deposit banks the whole pack and what
// is worn for nothing, and both his house and Thorvald's arena want a bot with neither.
// The pack is all lost with a death, and the bank must hold what is left to do a second time, or the plan ends naming all it
// lacks (SUPPLIES). A route banks these spares: 5,300 Coins, a Tinderbox, a Beer, a Knife, an axe, a Raw shark, an Onion, a
// Potato, a Cabbage, a weapon (bare hands do), and 8 fish (none are needed while there is Prayer).
// Where the plan stands is what it has done in this run (`did`), what the pack holds, and after a restart the journal.
import { FOODS } from '@conductor/lib/food';
import { AXE, exact } from '@conductor/lib/intents';
import { findFood } from '@conductor/lib/interrupts';
import { levelAtLeast, phase, type PlanNeed, type PlanView } from '@conductor/lib/plan';
import { fishLeft, healsAfterDeath, toHeal } from '@conductor/plans/lib/after-death';
import { topUp, type Who, type Withdraw } from '@conductor/plans/lib/phases';
import { heldId, prayerPoints, seesNpc } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    type Banked,
    inBankInstead,
    takeBanked,
    bank,
    begun,
    type Cond,
    cont,
    dialogOpen,
    did,
    down,
    drop,
    fight,
    floor,
    get,
    give,
    go,
    type If,
    inBox,
    inCombat,
    inv,
    item,
    journalKnown,
    just,
    mix,
    not,
    one,
    op,
    open,
    packed,
    posX,
    posZ,
    questSteps,
    raw,
    staged,
    ran,
    readJournal,
    rep,
    said,
    stack,
    stage,
    type Step,
    talk,
    tally,
    task,
    total,
    unsaid,
    up,
    use,
    who,
    wieldBest,
    within,
    written,
} from '@conductor/plans/lib/quest-steps';
import { against } from '@conductor/plans/lib/weapon';
import eatTask from '@conductor/tasks/eat';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';
import combolock from '@conductor/tasks/combolock';
import locate from '@conductor/tasks/locate';

const ID = 'viking';

const VEG = ['Onion', 'Potato', 'Cabbage'];
const WEAPON = against('viking_draugen');
/** What the goop of Peer's house leaves in the pack. */
const HERRING = exact('Herring', "left over from Peer's goop, and thrown away");
const FOOD = { best: 'food' } as const;

const inMaze = inBox(2621, 2689, 9901, 10059);
const inArena = all(floor(2), posZ.gt(10000));
// Where the bot stands to talk to each.
const brundt = who('Brundt the Chieftain', [2659, 3669, 3]);
const manni = who('Manni the Reveller', [2660, 3673, 3]);
const olaf = who('Olaf the Bard', [2673, 3683, 3]);
const swensen = who('Swensen the Navigator', [2646, 3660, 3]);
const thorvald = who('Thorvald the Warrior', [2666, 3693, 3]);
const peer = who('Peer the Seer', [2634, 3668, 3]);
const sigmund = who('Sigmund The Merchant', [2641, 3680, 3]);
const sailor = who('Sailor', [2629, 3693, 3]);
const yrsa = who('Yrsa', [2625, 3675, 3]);
const skul = who('Skulgrimen', [2663, 3694, 3]);
const fisher = who('Fisherman', [2641, 3699, 3]);
const thora = who('Thora the Barkeep', [2662, 3673, 3], { option: '^talk[ -]?to$' });
const askeladden = who('Askeladden', [2658, 3660, 3]);
const sigli = who('Sigli the Huntsman', [2660, 3653, 3]);
const lalli = who('Lalli', [2770, 3622, 3]);
const SEERS_BANK = { x: 2727, z: 3493, radius: 4 };
const DRAUGEN = { x: 2695, z: 3625 };
const HUNT_TILES = 112;
/** The forest east of the town, on the lake's side of the river: every spot of the Draugen but the southern is a short walk. */
const FOREST = [2690, 3630] as const;
const KOSCHEI = 'Koschei the deathless';
const MERCHANT = ['Merchant'];

const says = (re: RegExp) => written(ID, re);
/** What the elder of that title says of himself in the journal: the trial begun, or won. */
const trial = (title: string, ...starts: string[]) => {
    const won = says(new RegExp(`I now have the ${title}'s vote`));
    return { on: any(...starts.map(x => did(x).some), says(new RegExp(`The ${title} will vote for me`)), won), won };
};
const navigator = trial('Navigator', 'start-swensen', 'start-swensen-later');
const merchant = trial('Merchant', 'start-sigmund');
const hunter = trial('Hunter', 'start-sigli', 'start-sigli-later');
const seer = trial('Seer', 'start-peer', 'start-peer-later');
const warrior = trial('Warrior', 'start-thorvald', 'start-thorvald-later');
const reveller = trial('Reveller', 'start-manni', 'start-manni-later');
const bard = trial('Bard', 'start-olaf', 'start-olaf-later');

/** The talisman with the Draugen bound in it: the same name as before, another item. */
const BOUND = 3696;
const absorbed = heldId(BOUND);
const draugenHere = seesNpc('The Draugen');
const draugenIdle = seesNpc('The Draugen', 3);
const mazeDone = any(navigator.won, did('maze-exit').some, said(/finished my maze|genuinely impressed/i));
const koscheiDone = any(warrior.won, said(/warrior'?s trial|warriors trial/i));
const bardDone = any(bard.won, did('olaf-play').some, said(/completed the Bard's Trial/i));
const contestDone = any(reveller.won, said(/completed the Revellers' trial/i));
const flowerGiven = any(merchant.won, did('chain-sigmund').some);
const hunterDone = any(hunter.won, did('sigli-finish').some, did('sigli-finish-later').some);
const trading = all(merchant.on, not(flowerGiven));
const talisman = inv("Hunters' talisman");
const hunting = all(hunter.on, not(hunterDone), not(absorbed), talisman.some);
const lyreAny = stack(/^(Unstrung lyre|Lyre|Enchanted lyre)$/);
const vegGone = all(...VEG.map(x => `!${x}`));
const rock = inv('Pet rock');
const ARENA = [2671, 10098, 25, 2] as const;
/**
 * He comes 20 to 70 ticks after the climb down, and shows no hitpoints for 7 to 40 ticks after each change of form (over 30
 * seen): `combat` takes him for dead then, and adds up what it waits in one fight.
 */
const BARE = { skill: 'Strength', allowMaxed: true, respawnWaitTicks: 250, maxLevelGap: 400 } as const;
const PROTECT = 'Protect from Melee';
const MIGHT = 'Ultimate Strength';
const AIM = 'Incredible Reflexes';
/**
 * Hitpoints under which Koschei's first three forms are fought behind the prayer: two of his hits over half of what the bot
 * has, where the low-HP guard takes a bot without food out of the arena.
 */
const guardedAt = (v: PlanView) => Math.floor(v.hp.max / 2) + 8;
const guarded: Cond = v => v.hp.current < guardedAt(v);
/** Too few to stand at the guard's line for the length of the fight. */
const weak: Cond = v => v.hp.current < Math.floor(v.hp.max / 2) + 3;
const hurt: Cond = v => v.hp.current < v.hp.max * 0.9;
const fed = tally(v => v.held(FOOD));
/** The fourth form, which cannot be beaten, says so as it comes; a restart knows it by its id (viking_enemy4). */
const lastForm = any(
    said(/hold back no longer/i),
    seesNpc(KOSCHEI, undefined, n => n.id === 1293),
);
/** A Koschei somebody has hit: one that stands there whole is another player's, or left from an earlier visit. */
const hisHits = seesNpc(KOSCHEI, undefined, n => n.maxHp !== null);
/** The fourth form fights: its hitpoints show. Not another player's: the bot's own has drained its prayer. */
const struck = all(
    prayerPoints.none,
    seesNpc(KOSCHEI, undefined, n => n.maxHp === 255),
);
/** The bot's own Koschei in his fourth form. */
const his = (v: PlanView) => v.state.nearbyNpcs.find(n => n.name === KOSCHEI && n.maxHp === 255);
const onHisTile: Cond = v => his(v)?.x === v.state.player?.worldX && his(v)?.z === v.state.player?.worldZ;
/** Whose ten ticks it is of the two walks of the last stand. */
const turnOf = (v: PlanView) => Math.floor(v.state.tick / 10) % 2;
const KOSCHEI_FIGHTS = ['koschei-fight', 'koschei-guarded', 'koschei-strike'];
const forms = all(inArena, not(koscheiDone));

/**
 * Begins an elder's trial. While Sigmund's trade is on each of them first asks what the talk is about; before and after
 * it they do not.
 */
const begin = (name: string, npc: Who, ch: string[], want: If): Step[] => [
    talk(name, npc, all(trading, want), { ch: ['becoming a Fremennik', ...ch] }),
    talk(`${name}-later`, npc, all(not(trading), want), { ch }),
];

// ---- Peer's house (levels 0 and 2 of the footprint x 2628..2639, z 3659..3667), told apart by what the pack holds ----
const house = (level: number) => inBox(2628, 2639, 3659, 3666, level);
const upstairs = house(2);
const nearPeerDoor = inBox(2625, 2641, 3667, 3674, 0);
const peerDone = any(
    inArena,
    seer.won,
    did('peer-exit').some,
    said(/solved my puzzle so quickly|unlock the door with your key/i),
);
const peerStarted = any(seer.on, inArena);
/** Anything Peer's house does not hand out: it lets nobody in with it. */
const HOUSE = /disk|herring|goop|vase|frozen key|seers' key|bucket|jug/i;
const burdened: Cond = v => v.state.equipment.length > 0 || v.state.inventory.some(i => !HOUSE.test(i.name));
const disk = inv('Red disk');
const wood = inv('Wooden disk');
const herring = inv('Red herring');
const goop = inv('Sticky red goop');
const lid = inv('Vase lid');
const vase = inv('Vase');
const vaseWater = inv('Vase of water');
const sealed = inv('Sealed vase');
const iceKey = inv('Frozen key');
const seerKey = inv("Seers' key");
const emptyBucket = inv('Empty bucket');
const fullBucket = inv('Full bucket');
const bucket2 = inv('2/5ths full bucket');
const bucket4 = inv('4/5ths full bucket');
const emptyJug = inv('Empty jug');
const fullJug = inv('Full jug');
const jug2 = inv('2/3rds full jug');
const anyJug = stack(/ jug$/);
const anyBucket = stack(/ bucket$/);
const afterLid = total(lid, sealed, iceKey, seerKey).some;
// The water leg is finished once the vase exists (or anything after it).
const waterDone = total(vase, vaseWater, sealed, iceKey, seerKey).some;
const dry = not(waterDone);
/**
 * A head whose disk is in the mural says so: a restart does not know, and a disk put in is not given again. The first one put
 * in counts as the unicorn's (viking_peer.rs2).
 */
const redSet = said(/hole in this unicorn head/i);
const woodSet = said(/hole in this bull head/i);
const muralFull = all(redSet, woodSet);
const wantEast = any(
    seerKey.some,
    all(lid.none, not(afterLid), any(disk.ge(2), muralFull, all(disk.some, any(redSet, woodSet)))),
);
/** The mural is used from (2634,3663), the west end of the east room. */
const east0 = all(house(0), posX.ge(2634));
// A visible loc at that tile that offers Open and nothing else of an opened one (Search, Shut, Close): a closed
// cupboard or chest. Stale copies of the loc at the same tile are tolerated.
const closed =
    (x: number, z: number): Cond =>
    v => {
        const here = v.state.nearbyLocs.filter(l => l.x === x && l.z === z && l.level === v.state.player?.level);
        return (
            here.some(l => l.options.some(o => /^Open$/i.test(o))) &&
            !here.some(l => l.options.some(o => /^(Search|Shut|Close)$/i.test(o)))
        );
    };
// A loc on level 2 at (x, z), the bot standing at (sx, sz).
type Loc2 = readonly [x: number, z: number, sx: number, sz: number];
const use2 = (name: string, it: string, loc: string, [x, z, sx, sz]: Loc2, w: If) =>
    use(name, it, loc, [sx, sz, 1, 2], w, { on: [x, z, 2] });
const op2 = (name: string, loc: string, option: string, [x, z, sx, sz]: Loc2, w: If, skip?: number) =>
    op(name, loc, option, [sx, sz, 1, 2], w, { on: [x, z, 2], ...(skip ? { skip } : {}) });

// Sigmund's chain, back: each NPC takes the item the last one gave and hands over the next.
const SWAPS: [step: string, npc: Who, gives: string][] = [
    ['chain-sailor', sailor, 'Fremennik ballad'],
    ['chain-olaf', olaf, 'Sturdy boots'],
    ['chain-yrsa', yrsa, 'Fiscal statement'],
    ['chain-brundt', brundt, 'Hunters map'],
    ['chain-sigli', sigli, 'Custom bow string'],
    ['chain-skul', skul, 'Unusual fish'],
    ['chain-fisher', fisher, 'Sea fishing map'],
    ['chain-swensen', swensen, 'Weather forecast'],
    ['chain-peer', peer, "Warriors' contract"],
    ['chain-thorvald', thorvald, 'Champions token'],
    ['chain-manni', manni, 'Legendary cocktail'],
    ['chain-thora', thora, 'Promissory note'],
];
// Sigmund's chain, forward, in the order the server asks for it: who is asked, and the words of the journal that name what
// they want. Asking leaves no item; a later one's words in the journal say that the earlier ones were asked too.
const ASKS: [step: string, npc: Who, wants?: RegExp][] = [
    ['ask-sailor', sailor],
    ['ask-olaf', olaf, /looking for some new boots/],
    ['ask-yrsa', yrsa, /looking for a tax reduction/],
    ['ask-brundt', brundt, /map of new hunting grounds/],
    ['ask-sigli', sigli, /custom bowstring/],
    ['ask-skul', skul, /rare inedible fish/],
    ['ask-fisher', fisher, /map of fishing spots/],
    ['ask-swensen', swensen, /looking for a weather forecast/],
    ['ask-peer', peer, /warrior to be his bodyguard/],
    ['ask-thorvald', thorvald, /looking for a champions token/],
    ['ask-manni', manni, /looking for a legendary cocktail/],
    ['ask-thora', thora, /wants is some money/],
];
const asked = (i: number): Cond =>
    any(...ASKS.slice(i).flatMap(([name, , wants]) => [did(name).some, ...(wants ? [says(wants)] : [])]));
/** The goods of the trades back: with one in hand Askeladden has been paid. */
const goods = any(...SWAPS.map(([, , gives]) => gives), 'Exotic flower');

// The maze: a portal chain. Local tile (x,z) in map square 41_156 is world (2624+x, 9984+z); `from` is where the
// previous portal lands.
const PORTALS: [step: string, x: number, z: number, fromX: number, fromZ: number][] = [
    ['maze-p7', 2666, 10029, 2668, 10026],
    ['maze-p6', 2656, 10037, 2653, 10035],
    ['maze-p5', 2630, 10023, 2630, 10028],
    ['maze-p4', 2665, 10018, 2667, 10015],
    ['maze-p3', 2656, 10004, 2651, 10004],
    ['maze-p2', 2639, 10015, 2642, 10017],
    ['maze-p1', 2631, 10002, 2631, 10004],
];

/** Every trial but Peer's and Thorvald's is over: the pack may go to the bank. */
const packSpent = all(flowerGiven, hunterDone, bardDone, contestDone);
const noFleece = not(any('Golden fleece', 'Golden wool'));
/** The rock went into the stew and Lalli has not been asked for the fleece since. */
const stewReady: Cond = v => v.timesDone('stew-rock') > v.timesDone('olaf-fleece');
const askedLalli = total(did('olaf-lalli'), did('olaf-fleece')).some;
/** In the stew, as far as this run knows; what an earlier one put in only Lalli knows, by giving the fleece. */
const stewed = (veg: string) => did(`stew-${veg.toLowerCase()}`).some;
const vegReady = all(...VEG.map(x => any(x, stewed(x))));

// ---- what the unfinished trials still take, item by item: after a restart or a death it is fetched again ----
const LOW_KEG = 'Low alcohol keg';
const KEG = 'Keg of beer';
/** Manni saw it: nothing burns in the pipe. A restart does not know, and the swap itself tells. */
const caught = all(said(/Thinking of cheating my test|find some way to distract/i), did('keg-pipe').none);
/** The keg swapped in this run is drunk: the vote is a few ticks behind it. */
const drunk = all(did('keg-swap').some, total(did('keg-drink'), did('keg-drink-later')).some, `!${KEG}`);
const kegAhead = all(not(contestDone), not(drunk), not(just('keg-drink', 'keg-drink-later')), any(LOW_KEG, `!${KEG}`));
const bangAhead = all(
    kegAhead,
    did('keg-pipe').none,
    '!Lit strange object',
    any(`!${LOW_KEG}`, caught, 'Strange object', 'Beer'),
);
const lyreAhead = all(not(bardDone), lyreAny.none);
const stewAhead = all(
    not(bardDone),
    noFleece,
    not(any('Lyre', 'Enchanted lyre')),
    any(lyreAny.none, all(rock.none, askedLalli, not(stewReady))),
);
/** Whether the Draugen is still to be met: its fight needs Prayer or fish, and Hitpoints over the low-HP guard's line. */
const huntAhead = all(not(hunterDone), not(absorbed));
const FISH = 8;
/** What is fetched, when the pack lacks it for what is left to do, and what the pack and the bank must hold of it together. */
const SUPPLIES: { take: Withdraw | Withdraw[]; when: Cond; need: Omit<PlanNeed, 'when'> }[] = [
    {
        take: topUp('Coins', 5300),
        when: all(not(flowerGiven), not(goods), inv('Coins').lt(5000)),
        need: { item: 'Coins', count: 5300 },
    },
    {
        take: topUp('Coins', 300),
        when: all(kegAhead, `!${LOW_KEG}`, inv('Coins').lt(250)),
        need: { item: 'Coins', count: 300 },
    },
    { take: one('Tinderbox'), when: all(bangAhead, '!Tinderbox'), need: { item: 'Tinderbox' } },
    { take: one('Beer'), when: all(bangAhead, '!Strange object', '!Beer'), need: { item: 'Beer' } },
    { take: one('Knife'), when: all(lyreAhead, '!Knife'), need: { item: 'Knife' } },
    {
        take: AXE,
        when: all(lyreAhead, '!Branch', v => v.held(AXE) === 0),
        need: { item: AXE, label: 'axe' },
    },
    {
        take: one('Raw shark'),
        when: all(not(bardDone), '!Enchanted lyre', '!Raw shark'),
        need: { item: 'Raw shark' },
    },
    ...VEG.map(x => ({
        take: one(x),
        when: all(stewAhead, `!${x}`, not(stewed(x))),
        need: { item: x },
    })),
    {
        take: WEAPON,
        when: all(huntAhead, v => v.held(WEAPON) === 0),
        need: { item: WEAPON, label: 'weapon', optional: true },
    },
    {
        // Every visit takes fish where none is held.
        take: [],
        when: all(huntAhead, fed.none, any(weak, prayerPoints.none)),
        need: { item: FOOD, label: 'food', optional: true },
    },
];
const lacking = (v: PlanView) => SUPPLIES.filter(({ when }) => when(v));
/** The journal is read, or this run began the quest: only then does the plan know what is left to do. */
const known = journalKnown(ID, 'brundt-start');
/** The kit is fetched before Peer's house, never out of the maze. */
const kitDue = all(known, not(peerStarted), not(inMaze));
const strung = any('Lyre', 'Enchanted lyre');
const fleeceDue = all(bard.on, not(bardDone), noFleece, not(strung));
const contestOn = all(reveller.on, not(contestDone), not(drunk));
/** A restart knows by the journal that all were asked; the goods in the bank save a second 5,000 coins. */
const goodsDue = all(trading, not(goods));
const goodsBanked = all(asked(ASKS.length - 1), did('ask-thora').none);
const askedInVain = (...names: string[]) => total(...names.map(did)).some;
const PIECES: Banked[] = [
    [
        "Hunters' talisman",
        all(hunter.on, not(hunterDone), talisman.none),
        askedInVain('sigli-again', 'sigli-again-later'),
    ],
    ['Pet rock', all(fleeceDue, rock.none, not(stewReady)), askedInVain('olaf-rock', 'olaf-rock-later')],
    ['Golden fleece', fleeceDue, askedInVain('olaf-fleece')],
    ['Golden wool', fleeceDue],
    ['Branch', all(bard.on, lyreAhead, '!Branch')],
    ['Unstrung lyre', all(bard.on, lyreAhead)],
    ['Lyre', all(bard.on, not(bardDone), not(strung))],
    ['Enchanted lyre', all(bard.on, not(bardDone), '!Enchanted lyre')],
    [LOW_KEG, all(contestOn, `!${LOW_KEG}`)],
    // refused on the table, not only taken by another player
    [KEG, all(contestOn, `!${KEG}`), ran('keg-beer').ge(2)],
    ...[...SWAPS.map(([, , gives]) => gives), 'Exotic flower'].map((x): Banked => [x, goodsDue, goodsBanked]),
];
const beforeLyre = all(bard.on, not(bardDone), lyreAny.none);

const WOLF = { skill: 'Strength' as const, allowMaxed: true, food: [...FOODS], eatBelow: 0.4, kills: 1 };
/** Its every hit is melee: behind the flicked prayer it takes nothing, with fish or without (at 42 of 76 without, refused before). */
const draugenFight = (name: string, w: Cond) =>
    fight(name, 'The Draugen', [DRAUGEN.x, DRAUGEN.z, HUNT_TILES], w, {
        skip: 8,
        p: {
            skill: 'Strength',
            allowMaxed: true,
            special: true,
            food: [...FOODS],
            eatBelow: 0.3,
            foodless: true,
            prayers: [PROTECT, MIGHT],
            flick: PROTECT,
            kills: 1,
        },
    });
const huntFailed: Cond = v => v.lastFailed('draugen-locate', 'draugen-locate-b', 'draugen-locate-c');

export default questSteps(ID, {
    name: 'fremennik-trials',
    description:
        "The Fremennik Trials in one round from the Seers' bank: starts and Sigmund's asking, forest and Draugen, trades back, lyre and keg by Seers, stage and contest, then Peer's house and Koschei.",
    fails: { retry: 4 },
    maxIdlePhases: 14,
    healAtBank: healsAfterDeath([fishLeft(10, 3)]),
    bankNeeds: SUPPLIES.map(({ need, when }) => ({ ...need, when: all(kitDue, when) })),
    requires: {
        ...levelAtLeast('woodcutting', 40),
        ...levelAtLeast('crafting', 40),
        ...levelAtLeast('fletching', 25),
    },
    // The quest tab, the trials' milestones and the items that show progress.
    flags: {
        maze: mazeDone,
        koschei: koscheiDone,
        draugen: absorbed,
        peer: peerDone,
        vase: waterDone,
        seerkey: seerKey.some,
        lyre: 'Enchanted lyre',
        fleece: 'Golden fleece',
        rock: rock.some,
        stewed: vegGone,
        asked: asked(ASKS.length - 1),
        flower: flowerGiven,
        bard: bardDone,
        contest: contestDone,
        ...Object.fromEntries(ASKS.map(([name], i) => [name, asked(i)])),
        ...Object.fromEntries(SWAPS.map(([name, , gives]) => [name, gives])),
    },
    steps: [
        raw(toHeal),
        readJournal(ID, 'brundt-start'),
        // ---- in the arena: Koschei with bare hands, whatever else is known (a restart in the fight cannot open the journal) ----
        stage(
            inArena,
            up('koschei-exit', [2672, 10099, 1, 2], koscheiDone),
            // Koschei leaves with a log-out, and comes only to one who climbs down.
            up(
                'koschei-again',
                [2672, 10099, 1, 2],
                [
                    forms,
                    any(
                        // A restart in the empty arena does not wait for him either.
                        all(not(seesNpc(KOSCHEI)), did('koschei-enter').none),
                        all(not(hisHits), v => v.lastFailed(...KOSCHEI_FIGHTS)),
                        all(prayerPoints.none, not(lastForm), guarded),
                    ),
                ],
                { skip: 6 },
            ),
            // A fight given up with him still there (see BARE) is taken up again.
            task('koschei-rise', wait, { ticks: 6, inFight: true }, [
                forms,
                hisHits,
                not(struck),
                v => v.lastFailed(...KOSCHEI_FIGHTS),
            ]),
            // The fourth form cannot be beaten: its last blow is no death and wins the trial. It hits for at most 1 a tick, so
            // what the first three take off the bot is time saved: they are fought unguarded down to `guardedAt`, the low-HP guard's
            // line being half of what the bot has. The end of the third drains the prayer; then there is only the loss to wait for.
            fight('koschei-fight', KOSCHEI, ARENA, [forms, any(prayerPoints.some, not(lastForm)), not(guarded)], {
                until: any(guarded, struck),
                skip: 12,
                p: { ...BARE, prayers: [MIGHT, AIM], flick: MIGHT },
            }),
            fight('koschei-guarded', KOSCHEI, ARENA, [forms, prayerPoints.some, guarded], {
                until: struck,
                skip: 12,
                p: { ...BARE, prayers: [PROTECT, MIGHT], flick: PROTECT },
            }),
            // It hits back only once it is hit, and shows its 255 hitpoints with that.
            fight('koschei-strike', KOSCHEI, ARENA, [forms, lastForm, prayerPoints.none, not(struck)], {
                until: struck,
                skip: 6,
                p: BARE,
            }),
            // Not a fight: under half its hitpoints the bot would be taken out of the arena, and never lose. A walk that is there
            // stands and takes the hits, and gives up after 15 ticks: so two take turns. Each goes to the tile he stands on (he
            // steps aside): a walk to where the bot is takes over no fight, and behind a pillar he does not follow.
            ...[0, 1].map(turn =>
                raw(c =>
                    phase(
                        travel,
                        v => {
                            const { x, z } = his(v) ?? { x: 2671, z: 10098 };
                            return { to: { x, z, level: 2 }, tolerance: 0, flee: true, minFood: 0 };
                        },
                        {
                            name: `koschei-last-${turn}`,
                            when: staged(c, forms, struck, v => turnOf(v) === turn),
                            // Taken from the fight as it goes, not once the low-HP guard has ended it.
                            atOnce: () => true,
                            settle: false,
                            until: any(
                                not(inArena),
                                all(v => turnOf(v) !== turn, not(onHisTile)),
                            ),
                            onFail: 'continue',
                            maxFails: 40,
                        },
                    ),
                ),
            ),
        ),
        // Cut off in a fight, a restart cannot open the journal: the fight is finished first, and nothing else is done on a
        // guess.
        stage(
            not(known),
            cont('unread-talk', dialogOpen, { skip: 6 }),
            draugenFight('draugen-met', draugenHere),
            fight('wolf-met', 'Wolf', [2690, 3625, HUNT_TILES], [inCombat, seesNpc('Wolf', 3)], {
                skip: 4,
                p: WOLF,
            }),
            task('unread', wait, { ticks: 10, inFight: true }, [], { skip: 12 }),
        ),
        // The walker cannot plan from an upper floor: climb down the wheel house's ladder first.
        down('seers-down', [2715, 3470, 1, 1], [floor(1), within(2712, 3471, 8, 1), '!Golden fleece']),
        // ---- the kit, all of it in one visit ----
        bank(
            'kit',
            SEERS_BANK,
            v =>
                begun(ID)(v)
                    ? {
                          take: [
                              ...takeBanked(PIECES, v),
                              ...lacking(v).flatMap(({ take }) => take),
                              ...(fed.none(v) ? [{ fill: FOOD, count: FISH }] : []),
                          ],
                      }
                    : {
                          keep: [],
                          take: [
                              { item: 'Coins', count: 5300 },
                              ...one('Tinderbox', 'Beer', 'Knife', 'Raw shark', ...VEG),
                              AXE,
                              WEAPON,
                              { fill: FOOD, count: FISH },
                          ],
                      },
            // Again for what a restart finds missing, but not for ever: a bank short of it fails the visit.
            [did('kit').lt(4), kitDue, any(v => lacking(v).length > 0, inBankInstead(PIECES))],
            { retry: 3 },
        ),
        wieldBest('wield', WEAPON, [not(peerStarted)], { retry: 2 }),
        // ---- Rellekka: every start, and the round of asking ----
        talk('brundt-start', brundt, not(begun(ID)), {
            ch: ['any quests', 'Yes, I am interested', 'I want to become'],
            retry: 6,
        }),
        // Yrsa's shop door (2627,3675) is not one the walker opens: open it once she shows but cannot be reached.
        open(
            'yrsa-door',
            'Door',
            [2628, 3675],
            [
                seesNpc('Yrsa', undefined, x => x.reachable === false),
                within(2627, 3675, 6, 0),
                any(all(asked(1), not(asked(2))), 'Fiscal statement'),
            ],
            { on: [2627, 3675], skip: 8 },
        ),
        // The Navigator's house door is not one the walker opens either: from the road (z >= 3663).
        open(
            'swensen-door',
            'Door',
            [2646, 3664],
            [
                floor(0),
                not(just('swensen-door')),
                not(inMaze),
                not(inBox(2644, 2651, 3657, 3662)),
                any(all(asked(6), not(asked(7))), all(asked(7), not(mazeDone)), 'Sea fishing map'),
            ],
            { on: [2645, 3663], skip: 8 },
        ),
        stage(
            [begun(ID), not(flowerGiven), not(goods)],
            talk('start-sigmund', sigmund, not(merchant.on), { ch: ['^Yes$'] }),
            ...ASKS.flatMap(([name, npc], i) => [
                ...(name === 'ask-yrsa' ? begin('start-olaf', olaf, ['^Yes$'], not(bard.on)) : []),
                ...(name === 'ask-skul' ? begin('start-sigli', sigli, ['Draugen', '^Yes$'], not(hunter.on)) : []),
                ...(name === 'ask-peer'
                    ? [
                          ...begin('start-swensen', swensen, ['^Yes$'], [not(navigator.on), not(inMaze)]),
                          stage(
                              [navigator.on, any(inMaze, not(mazeDone))],
                              up('maze-exit', [2665, 10038], within(2665, 10038, 3, 0), { on: [2665, 10037] }),
                              ...PORTALS.map(([portal, x, z, fromX, fromZ]) =>
                                  op(portal, 'Portal', 'Use', [x, z + 1, 2], [inMaze, within(fromX, fromZ, 7, 0)], {
                                      on: [x, z],
                                  }),
                              ),
                              down(
                                  'maze-enter',
                                  [2644, 3658],
                                  [not(inMaze), not(all(within(2649, 3661, 3, 0), mazeDone))],
                                  {
                                      on: [2644, 3657],
                                  },
                              ),
                          ),
                      ]
                    : []),
                ...(name === 'ask-thora' ? begin('start-manni', manni, ['^Yes$'], not(reveller.on)) : []),
                talk(name, npc, not(asked(i)), { ch: MERCHANT, retry: 6 }),
            ]),
        ),
        // ---- the forest: the Draugen while the bot walks there anyway, the branch, Lalli ----
        stage(
            [hunting, begun(ID)],
            // The Draugen can stand idle beside the bot (flagged in combat, so `combat` will not pick it): walk off so it follows and attacks.
            go(
                'draugen-lure',
                [2660, 3640],
                [not(inCombat), draugenIdle, ran('draugen-fight').some, not(within(2660, 3640, 6, 0))],
                { tol: 3, skip: 6 },
            ),
            go(
                'draugen-lure-b',
                [2690, 3630],
                [not(inCombat), draugenIdle, ran('draugen-fight').some, within(2660, 3640, 6, 0)],
                { tol: 3, skip: 6 },
            ),
            // The dead Draugen lies in view for some ticks before the talisman binds it: no second fight is begun for it.
            task('draugen-bound', wait, { ticks: 8 }, just('draugen-fight', 'draugen-fight-b'), {
                until: absorbed,
                skip: 4,
            }),
            // White wolves of the forest: whatever has hold of the bot is finished before the next talk.
            fight('wolf-fight', 'Wolf', [2640, 3630, 60], [inCombat, not(draugenHere), seesNpc('Wolf', 3)], {
                skip: 4,
                p: WOLF,
            }),
            rep('draugen-fight', 2, name => draugenFight(name, draugenHere)),
            // The hunt starts from the forest: from the town the hints lead up the west bank of the river, and there is no way
            // over within the walks a hop allows (six failures in a row).
            go(
                'draugen-forest',
                FOREST,
                [not(draugenHere), floor(0), posZ.ge(3640), ran('draugen-locate').none, ran('draugen-locate-b').none],
                { tol: 3, skip: 3 },
            ),
            // A hunt that failed goes on from the other side of what stopped it: the ledge at z 3600, which hops only pace
            // along, or the river.
            go('draugen-south', [2700, 3562], [not(draugenHere), huntFailed, inBox(2650, 2745, 3601, 3626, 0)], {
                tol: 3,
                skip: 3,
            }),
            go('draugen-reset', FOREST, [not(draugenHere), huntFailed, floor(0), not(within(...FOREST, 14, 0))], {
                tol: 3,
                skip: 3,
            }),
            rep('draugen-locate', 3, name =>
                task(
                    name,
                    locate,
                    {
                        // Long hops: the way round the ledge at (2671,3600) is 48 tiles, which short ones refuse (190 ticks lost there).
                        step: 24,
                        item: "^Hunters' talisman$",
                        option: '^Locate$',
                        stop: 'Draugen is here',
                        target: 'The Draugen',
                        // A butterfly until then (viking_draugen_safe), seen for more than half of a hunt.
                        guise: 1280,
                        // Over its spots (each loose by 20) and the 40 tiles it wanders: on the edge the hunt fails.
                        area: { ...DRAUGEN, radius: HUNT_TILES },
                        // Found after 2 to 58: one that paces along a ledge is stopped to go round it.
                        maxHops: 40,
                    },
                    not(draugenHere),
                    { skip: 6 },
                ),
            ),
        ),
        stage(
            [begun(ID), bard.on, not(bardDone)],
            op('olaf-branch', 'Swaying tree', 'Cut-branch', [2738, 3638, 3], [beforeLyre, '!Branch']),
            mix('olaf-craft', 'Knife', 'Branch', 'Unstrung lyre', 'Branch'),
            // After a restart the stew may be made: then she gives the fleece at once, and asks nothing.
            talk('olaf-lalli', lalli, ['Unstrung lyre', noFleece, rock.none, did('olaf-lalli').none, not(stewReady)], {
                ch: [{ maybe: 'Other human' }],
            }),
        ),
        // A talisman lost, bound or not, Sigli gives anew (viking_hunter.rs2).
        ...begin('sigli-again', sigli, [], [hunter.on, not(hunterDone), not(absorbed), talisman.none]),
        // ---- back in town: Sigli's vote beside Askeladden, the rock and the note, the trades round ----
        talk('sigli-finish', sigli, [hunter.on, not(hunterDone), absorbed, trading], {
            ch: ['becoming a Fremennik'],
            skip: 4,
        }),
        talk('sigli-finish-later', sigli, [hunter.on, not(hunterDone), absorbed, not(trading)], { skip: 4 }),
        talk(
            'olaf-rock',
            askeladden,
            [bard.on, not(bardDone), 'Unstrung lyre', noFleece, vegReady, not(stewReady), rock.none, trading],
            {
                ch: ['becoming a Fremennik'],
            },
        ),
        talk('olaf-rock-later', askeladden, [
            bard.on,
            not(bardDone),
            'Unstrung lyre',
            noFleece,
            vegReady,
            not(stewReady),
            rock.none,
            not(trading),
        ]),
        talk('chain-askeladden', askeladden, [trading, asked(ASKS.length - 1), not(goods), inv('Coins').ge(5000)], {
            ch: [...MERCHANT, '^Yes$'],
        }),
        ...SWAPS.map(([name, npc, gives]) => talk(name, npc, gives, { ch: MERCHANT, skip: 6 })),
        talk('chain-sigmund', sigmund, 'Exotic flower'),
        // ---- Lalli's stew, the fleece, Seers: the wheel and the keg ----
        stage(
            [bard.on, not(bardDone)],
            ...VEG.map(x => use(`stew-${x.toLowerCase()}`, x, "Lalli's Stew", [2771, 3623, 2], [rock.some, x])),
            use('stew-rock', 'Pet rock', "Lalli's Stew", [2771, 3623, 2], [rock.some, vegGone]),
            talk('olaf-fleece', lalli, ['Unstrung lyre', stewReady, rock.none, noFleece], {
                ch: [{ maybe: 'Other human' }],
            }),
            use('olaf-spin', 'Golden fleece', 'Spinning wheel', [2712, 3471, 1, 1], 'Golden fleece'),
            mix('olaf-string', 'Golden wool', 'Unstrung lyre', 'Lyre', ['Golden wool', 'Unstrung lyre']),
        ),
        stage(
            [reveller.on, not(contestDone)],
            talk(
                'keg-buy',
                who('Poison Salesman', [2695, 3495, 3]),
                [inv('Coins').ge(250), '!Low alcohol keg', '!Keg of beer'],
                { ch: ['Fremennik Trials', '^Yes$'] },
            ),
            give('keg-workman', 'Council workman', 'Beer', [2655, 3592, 3], ['Beer', 'Low alcohol keg']),
        ),
        use('olaf-altar', 'Raw shark', 'Strange altar', [2626, 3597, 2], ['Lyre', 'Raw shark']),
        // ---- the contest and the stage ----
        stage(
            [reveller.on, not(contestDone)],
            mix('keg-light', 'Tinderbox', 'Strange object', 'Lit strange object', ['Strange object', 'Tinderbox'], {
                at: [2662, 3674],
                retry: 3,
            }),
            op('keg-pipe', 'Pipe', 'Put-inside', [2662, 3674], 'Lit strange object', { retry: 3 }),
            get('keg-beer', [2660, 3676, 3], [{ item: 'Keg of beer', count: 1 }], ['Low alcohol keg', '!Keg of beer']),
            mix('keg-swap', LOW_KEG, KEG, undefined, [KEG, LOW_KEG, not(caught)], {
                at: [2660, 3677],
            }),
            // They drink for some 25 ticks, the keg in the pack to the end: his talk is not begun again meanwhile.
            task('keg-drunk', wait, { ticks: 40 }, just('keg-drink', 'keg-drink-later'), {
                until: contestDone,
                skip: 4,
            }),
            talk('keg-drink', manni, ['Keg of beer', '!Low alcohol keg', trading], {
                ch: ['becoming a Fremennik', '^Yes$'],
                skip: 4,
            }),
            talk('keg-drink-later', manni, ['Keg of beer', '!Low alcohol keg', not(trading)], {
                ch: ['^Yes$'],
                skip: 4,
            }),
        ),
        open(
            'olaf-door',
            'Door',
            [2668, 3683],
            ['Enchanted lyre', not(bardDone), not(just('olaf-door')), not(inBox(2655, 2666, 3680, 3686, 0))],
            { on: [2667, 3683], skip: 6 },
        ),
        item('olaf-play', 'Enchanted lyre', 'Play', ['Enchanted lyre', not(bardDone)], {
            expect: "completed the Bard's Trial",
            at: [2658, 3683],
        }),
        cont('olaf-after', [bardDone, dialogOpen, not(peerStarted)], { skip: 6 }),
        // ---- Peer: his deposit empties the pack, then the riddle and the house ----
        ...begin('start-peer', peer, ['^Yes$', '^Yes$'], [packSpent, not(peerStarted)]),
        talk(
            'peer-bank',
            peer,
            [peerStarted, not(peerDone), burdened, not(house(0)), not(upstairs), not(inArena), not(koscheiDone)],
            { ch: ['^Yes$'] },
        ),
        open('peer-exit', 'Door', [2636, 3665], [seerKey.some, floor(0)], { on: [2636, 3667] }),
        use2('peer-melt', 'Frozen key', 'Cooking range', [2629, 3663, 2630, 3663], [iceKey.some, upstairs]),
        use2('peer-freeze', 'Sealed vase', 'Frozen table', [2638, 3665, 2638, 3664], [sealed.some, upstairs]),
        mix('peer-seal', 'Vase lid', 'Vase of water', undefined, [lid.some, vaseWater.some]),
        use2('peer-vase-water', 'Vase', 'Tap', [2629, 3661, 2630, 3661], [vase.some, upstairs]),
        use2('peer-scales', '4/5ths full bucket', 'Chest', [2632, 3665, 2632, 3664], [bucket4.some, dry, upstairs]),
        mix('peer-pour-4', 'Full bucket', '2/3rds full jug', undefined, [fullBucket.some, jug2.some, dry]),
        use2(
            'peer-fill-2',
            'Empty bucket',
            'Tap',
            [2629, 3661, 2630, 3661],
            [emptyBucket.some, jug2.some, dry, upstairs],
        ),
        mix('peer-pour-2', '2/5ths full bucket', 'Empty jug', undefined, [bucket2.some, emptyJug.some, dry]),
        use2('peer-drain', 'Full jug', 'Drain', [2629, 3662, 2630, 3662], [fullJug.some, bucket4.none, dry, upstairs]),
        mix('peer-pour-1', 'Full bucket', 'Empty jug', undefined, [fullBucket.some, emptyJug.some, dry]),
        use2(
            'peer-fill-1',
            'Empty bucket',
            'Tap',
            [2629, 3661, 2630, 3661],
            [emptyBucket.some, emptyJug.some, dry, upstairs],
        ),
        stage(
            [upstairs, dry],
            op2(
                'peer-bucket-search',
                'Cupboard',
                'Search',
                [2629, 3660, 2630, 3661],
                [anyBucket.none, any(just('peer-bucket-open'), not(closed(2629, 3660)))],
                6,
            ),
            op2(
                'peer-bucket-open',
                'Cupboard',
                'Open',
                [2629, 3660, 2630, 3661],
                [anyBucket.none, closed(2629, 3660)],
                6,
            ),
            op2(
                'peer-jug-search',
                'Chest',
                'Search',
                [2635, 3660, 2635, 3661],
                [anyJug.none, any(just('peer-jug-open'), not(closed(2635, 3660)))],
                6,
            ),
            op2('peer-jug-open', 'Chest', 'Open', [2635, 3660, 2635, 3661], [anyJug.none, closed(2635, 3660)], 6),
        ),
        // Discs: unicorn eye (red), bull eye (wooden, dyed with the red goop of a cooked red herring), both into the mural.
        mix('peer-dye', 'Sticky red goop', 'Wooden disk', 'Red disk', [goop.some, wood.some]),
        stage(
            upstairs,
            use2('peer-cook', 'Red herring', 'Cooking range', [2629, 3663, 2630, 3663], herring.some),
            op2(
                'peer-herring',
                'Bookcase',
                'Search',
                [2634, 3665, 2634, 3664],
                [wood.some, herring.none, goop.none, not(afterLid)],
            ),
            op2(
                'peer-bull',
                "Bull's head",
                'Study',
                [2634, 3660, 2634, 3661],
                [any(all(disk.is(1), not(redSet)), all(disk.none, redSet)), not(woodSet), wood.none, not(afterLid)],
            ),
            op2(
                'peer-unicorn',
                "Unicorn's head",
                'Study',
                [2632, 3660, 2632, 3661],
                [disk.none, not(redSet), not(afterLid)],
            ),
            op2(
                'peer-down',
                'Trapdoor',
                'Climb-down',
                [2636, 3663, 2636, 3664],
                [wantEast, any(just('peer-trapdoor'), not(closed(2636, 3663)))],
            ),
            op2('peer-trapdoor', 'Trapdoor', 'Open', [2636, 3663, 2636, 3664], [wantEast, closed(2636, 3663)]),
        ),
        // The mural is in the wall between the rooms: only the east room (reached by the trapdoor) can use it.
        use('peer-mural', 'Red disk', 'Abstract mural', [2635, 3664], [east0, disk.some, lid.none], {
            on: [2634, 3663],
            retry: 6,
        }),
        // Both disks in it, the lid lost: it is in the mural again.
        op(
            'peer-lid',
            'Abstract mural',
            'Study',
            [2635, 3664],
            [east0, disk.none, lid.none, not(afterLid), not(just('peer-lid'))],
            { on: [2634, 3663], skip: 4 },
        ),
        up('peer-east-up', [2636, 3664], [east0, any(lid.some, disk.none), seerKey.none], { on: [2636, 3663] }),
        up('peer-up', [2631, 3664], [house(0), posX.lt(2634), seerKey.none], { on: [2631, 3663] }),
        // Dead between his deposit and his house: with nothing to bank, nothing else leads back to the door.
        go(
            'peer-back',
            [2632, 3669],
            [packed.none, not(burdened), peerStarted, not(peerDone), floor(0), not(house(0)), not(nearPeerDoor)],
            { tol: 1 },
        ),
        open(
            'peer-enter',
            'Door',
            [2631, 3669],
            [packed.none, nearPeerDoor, floor(0), not(peerDone), peerStarted, said(/solved the riddle/i)],
            {
                on: [2631, 3667],
            },
        ),
        task('peer-riddle', combolock, {}, [
            packed.none,
            nearPeerDoor,
            floor(0),
            not(peerDone),
            peerStarted,
            unsaid(/solved the riddle/i),
        ]),
        // ---- Thorvald: Koschei with bare hands ----
        stage(
            peerDone,
            ...begin('start-thorvald', thorvald, ['^Yes$'], not(warrior.on)),
            stage(
                warrior.on,
                // Left over from the goop: eaten below, it would put off the loss by some 15 ticks.
                drop('koschei-herring', [HERRING], [floor(0), not(koscheiDone), HERRING], { skip: 2 }),
                // Hurt past fighting: fish from Seers, eaten there, and Peer keeps what is left. Food in the arena would put off the loss.
                bank('koschei-food', SEERS_BANK, { take: [{ fill: FOOD, count: 5 }] }, [
                    floor(0),
                    not(koscheiDone),
                    weak,
                    fed.none,
                ]),
                raw(
                    phase(eatTask, (v: PlanView) => ({ food: findFood(v.state)?.name ?? 'none', to: 0.9 }), {
                        name: 'koschei-eat',
                        when: all(peerDone, warrior.on, floor(0), not(koscheiDone), hurt, fed.some),
                        onFail: 'continue',
                        maxFails: 2,
                    }),
                ),
                talk('peer-bank-later', peer, [burdened, floor(0), not(koscheiDone)], {
                    ch: ['depositing your equipment', '^Bank your equipment'],
                }),
                // Begun again after a fight that drained it: the altar of Seers, for the three forms are fought behind the prayer.
                op(
                    'koschei-pray',
                    'Altar',
                    'Pray-at',
                    [2694, 3462, 2, 0],
                    [floor(0), not(koscheiDone), prayerPoints.none],
                    {
                        skip: 4,
                    },
                ),
                down('koschei-enter', [2667, 3694], [floor(0), not(koscheiDone)]),
                cont('koschei-after', [koscheiDone, dialogOpen, not(floor(0))], { skip: 6 }),
                rep('koschei-down', 3, name => down(name, [2667, 3694, 1, 1], [floor(1), koscheiDone], { skip: 6 })),
            ),
        ),
        // ---- seven votes ----
        talk('brundt-finish', brundt, [begun(ID), koscheiDone, floor(0)], { retry: 6 }),
    ],
});
