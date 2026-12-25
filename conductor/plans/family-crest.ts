// Family Crest (quest id crest; server/content/scripts/quests/quest_crest). Three brothers' pieces: Caleb's for five cooked
// fish, Avan's for a ruby ring and necklace of 'perfect' gold, Johnathon's off Chronozon once he is cured of his poison.
// The gold needs no stage of the quest, nor do the fish and the antipoison, so all of it that lies about Ardougne is
// fetched before Dimintheis is seen. The levers' state is this player's own and shown nowhere: each is pulled until the
// server says it is where the way needs it.
import type { PlanView } from '@conductor/lib/plan';
import type { TeleportName } from '@conductor/actions/teleport';
import teleport from '@conductor/tasks/teleport';
import { prayersNow } from '@conductor/lib/attack-prayers';
import { exact, PICKAXE, toWear } from '@conductor/lib/intents';
import { fishLeft, healsAfterDeath, toHeal } from '@conductor/plans/lib/after-death';
import { fareHome } from '@conductor/plans/lib/karamja';
import { ANY_FOOD, FIGHT_FOOD, foodHp, foodShort, meals, moreFood, TEN_MEALS } from '@conductor/plans/lib/meals';
import { against } from '@conductor/plans/lib/weapon';
import { few } from '@conductor/plans/lib/few';
import { topUp } from '@conductor/plans/lib/phases';
import { free, heldId, prayerPoints } from '@conductor/plans/lib/quest-facts';
import { prayOff, prayOn } from '@conductor/plans/lib/quest-moves';
import { ANTIPOISON_MESSAGE, poisonedAt } from '@conductor/lib/poison';
import { skulled } from '@conductor/lib/player-guard';
import { playerCanAttack, standsInWilderness } from '@conductor/lib/wilderness';
import { facesListedPlayer } from '@conductor/lib/threat';
import { fightsBot } from '@conductor/plans/lib/view';
import {
    all,
    any,
    bank,
    begun,
    buy,
    type Cond,
    did,
    drop,
    eat,
    fight,
    flee,
    go,
    down,
    floor,
    give,
    inBox,
    inv,
    item as itemOp,
    just,
    mix,
    not,
    op,
    posX,
    posZ,
    questSteps,
    raw,
    readJournal,
    saidPage,
    stage,
    stack,
    type Step,
    talk,
    up,
    task,
    use,
    who,
    wieldBest,
    written,
} from '@conductor/plans/lib/quest-steps';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import gemAmulet from '@conductor/tasks/gem-amulet';
import pickup from '@conductor/tasks/pickup';
import wait from '@conductor/tasks/wait';

const ID = 'crest';
const level =
    (skill: string, n: number): Cond =>
    v =>
        v.level(skill) >= n;

// ---- how far the quest is ----
/** What the journal says at each stage (crest_journal.rs2), and the page the stage is reached on. */
const STAGES: readonly [journal: RegExp, page: RegExp][] = [
    [/need to find his son Caleb/i, /I thank you greatly adventurer/i],
    [/will let me have his piece/i, /You will\? It would help me a lot/i],
    [/crest piece, I need to find the other/i, /exchange the fish for Caleb's piece/i],
    [/on a treasure hunt in the/i, /search for treasure, or gold/i],
    [/Al-Kharid Gem Trader/i, /scorpions will deal with him/i],
    [/find a dwarf named Boot/i, /he has apparently returned to his home/i],
    [/Boot told me 'perfect gold'/i, /just East of the large city Ardougne/i],
    [/final crest piece is with/i, /hand Avan the perfect gold/i],
    [/found Johnathon looking very ill/i, /all\.\. too much\.\.\. My head/i],
    [/lost his piece of the family crest/i, /completely cured me/i],
];
const reached = STAGES.map(([journal, page]) => any(written(ID, journal), saidPage(page)));
/** 0 not begun, 1 told by Dimintheis, 2 Caleb wants fish, 3 his piece, 4 sent to the desert, 5 told by the trader, 6 Avan wants gold, 7 told by Boot, 8 Avan's piece, 9 Johnathon found, 10 cured. */
const stageOf = (v: PlanView) => reached.findLastIndex(r => r(v)) + 1;
/** Begun, but neither page nor journal says how far: a client started again in a fight, where no journal opens. No step guesses. */
const unknown: Cond = v => begun(ID)(v) && stageOf(v) === 0;
const at =
    (n: number): Cond =>
    v =>
        !unknown(v) && stageOf(v) === n;
const before =
    (n: number): Cond =>
    v =>
        !unknown(v) && stageOf(v) < n;
const from =
    (n: number): Cond =>
    v =>
        !unknown(v) && stageOf(v) >= n;

// ---- what it takes ----
const SWORDFISH = exact('Swordfish', "one of Caleb's five");
const TUNA = exact('Tuna', "one of Caleb's five");
const SALMON = exact('Salmon', "one of Caleb's five");
const SHRIMPS = exact('Shrimps', "one of Caleb's five");
const BASS = exact('Bass', "one of Caleb's five");
const SALAD = [SWORDFISH, TUNA, SALMON, SHRIMPS, BASS];
/** What stays in the pack for Caleb at a bank. */
const forCaleb = (v: PlanView) =>
    before(3)(v) || unknown(v) ? [...SALAD, ...[SHRIMPS, BASS].map(i => `Raw ${i.toLowerCase()}`)] : [];
const ORE = "'perfect' gold ore";
const BAR = "'perfect' gold bar";
const RING = "'perfect' ring";
const NECKLACE = exact("'perfect' necklace", 'the one Avan asks for');
const ANTIPOISON = /^antipoison\(\d\)$/i;
const POTIONS = [1, 2, 3, 4].map(n => `Antipoison(${n})`);
/** A sip keeps the poison off for 150 ticks (anti_poison.rs2: five of its 30-tick turns). */
/** `wilderness` for a flask before the den's gate, whose tile is in it. */
const sip = (name: string, when: Cond[], wilderness = false): Step =>
    itemOp(
        name,
        '^Antipoison\\(\\d\\)$',
        '^Drink$',
        [...when, stack(ANTIPOISON).some, not(just(name)), v => !v.said(ANTIPOISON_MESSAGE, 100)],
        { skip: 3, expect: ANTIPOISON_MESSAGE.source, wilderness },
    );
const MOULDS = ['Ring mould', 'Necklace mould', 'Chisel'];
/** The slots of what the quest wants more than one of. */
const MOST = { Ruby: 2, 'Uncut ruby': 2, [ORE]: 2, [BAR]: 2, 'Crest part': 3, 'Antipoison(3)': 2 };
/** Each of the pieces has the same name. */
const CALEBS = { id: 779, name: 'Crest part' };
const AVANS = { id: 780, name: 'Crest part' };
const JOHNATHONS = { id: 781, name: 'Crest part' };
const crest = inv('Family crest').some;
/** The Blasts in the order they are cast, and the runes of one cast (skill_magic/configs/magic_spells.dbrow). */
const CASTS = [
    { spell: 'Wind Blast', runes: { 'Death rune': 1, 'Air rune': 3 } },
    { spell: 'Water Blast', runes: { 'Death rune': 1, 'Air rune': 3, 'Water rune': 3 } },
    { spell: 'Earth Blast', runes: { 'Death rune': 1, 'Air rune': 3, 'Earth rune': 4 } },
    { spell: 'Fire Blast', runes: { 'Death rune': 1, 'Air rune': 4, 'Fire rune': 5 } },
] as const;
/** Three casts of each: one that splashes is cast again, and a fight broken off starts them over. */
const BLASTS = { 'Death rune': 12, 'Air rune': 39, 'Water rune': 9, 'Earth rune': 12, 'Fire rune': 15 };
const ALL_RUNES = { ...BLASTS, 'Air rune': 80, 'Water rune': 14, 'Earth rune': 16, 'Fire rune': 20 };
const enoughRunes = all(...Object.entries(BLASTS).map(([i, n]) => inv(i).ge(n)));
/** The pack and the bank together hold them. */
const runesSomewhere: Cond = v => Object.entries(BLASTS).every(([i, n]) => v.inv(i) + (v.bank(i) ?? 0) >= n);

/** Pieces of jewellery still to make, and whether there is gold for them. */
const goldHeld = (v: PlanView) => [ORE, BAR, RING, NECKLACE].reduce((n, i) => n + v.inv(i), 0);
const hasGold: Cond = v => goldHeld(v) >= 2;
const jewels = all(RING, NECKLACE);
/** The pickaxe has gold to dig still. */
const digs: Cond = v => stageOf(v) < 8 && !jewels(v) && !hasGold(v);
/** Rubies for the pieces that are not made. */
const stillToMake = (v: PlanView) => {
    const n = 2 - ['Ruby', 'Uncut ruby', RING, NECKLACE].reduce((held, i) => held + v.inv(i), 0);
    return n > 0 ? ['Ruby', 'Uncut ruby'].map(i => topUp(i, v.inv(i) + n)) : [];
};
const hasFish = (fish: string): Cond => inv(fish).some;

// ---- the lever mine under Ardougne ----
const mine = inBox(2690, 2745, 9660, 9725, 0);
const north = inBox(2714, 2727, 9711, 9719, 0);
const south = inBox(2713, 2726, 9664, 9671, 0);
const goldRoom = inBox(2728, 2745, 9679, 9697, 0);
const corridor = all(mine, not(north), not(south), not(goldRoom));
const MELEE = 'Protect from Melee';
const PAST = { escape: true, handOver: true, retry: 6 } as const;
const lever = (name: string, on: readonly [number, number], to: 'up' | 'down', when: Cond[]): Step =>
    op(name, 'Lever', 'Pull', [on[0], on[1], 1, 0], when, { on, expect: `lever is now ${to}`, ...PAST });
const G = [2722, 9710] as const;
const H = [2724, 9669] as const;
const I = [2722, 9718] as const;
const door = (name: string, on: readonly [number, number], stand: readonly [number, number], when: Cond[]): Step =>
    op(name, 'Door', 'Open', [...stand, 0, 0], when, { on, ...PAST });
/** The room of lever H has two doors: this one opens with H down, the other with H up, both with G up. */
const G2H1 = [2722, 9671] as const;
const G2H2 = [2719, 9671] as const;
const G1H2 = [2723, 9711] as const;
const done = (name: string): Cond => did(name).some;
/** Levers G and H up, G down for the north room, I up there; then G up and H down again, which opens the gold's door. */
const levers: Step[] = [
    stage(
        not(done('i-up')),
        lever('i-up', I, 'up', [north]),
        lever('h-up', H, 'up', [south, not(done('h-up'))]),
        door('south-out', G2H2, [2719, 9671], [south, done('h-up')]),
        lever('g-up', G, 'up', [corridor, not(done('h-up')), not(done('g-up'))]),
        // Which of the two opens is H's to say, and nobody has looked yet.
        door('south-in-b', G2H2, [2719, 9672], [corridor, done('g-up'), not(done('h-up')), just('south-in-a')]),
        door('south-in-a', G2H1, [2722, 9672], [corridor, done('g-up'), not(done('h-up'))]),
        lever('g-down', G, 'down', [corridor, done('h-up'), not(done('g-down'))]),
        door('north-in', G1H2, [2723, 9710], [corridor, done('g-down')]),
    ),
    stage(
        [done('i-up'), not(goldRoom)],
        door('north-out', G1H2, [2723, 9711], [north]),
        lever('g-up-again', G, 'up', [corridor, not(done('g-up-again'))]),
        door('south-again', G2H2, [2719, 9672], [corridor, done('g-up-again'), not(done('h-down'))]),
        lever('h-down', H, 'down', [south, not(done('h-down'))]),
        door('south-leave', G2H1, [2722, 9671], [south, done('h-down')]),
        // Two Hellhounds stand at the gold, within reach of both rocks.
        prayOn('pray-gold', MELEE, [corridor, done('h-down'), prayerPoints.some]),
        door('gold-door', [2727, 9690], [2727, 9690], [corridor, done('h-down')]),
    ),
];
const rock = (name: string, on: readonly [number, number], when: Cond): Step =>
    op(name, /^Rocks/, 'Mine', [on[0], on[1], 1, 0], [goldRoom, when], {
        on,
        expect: 'manage to mine',
        ignoreHits: true,
        escape: true,
        handOver: true,
        retry: 12,
    });

// ---- places ----
const brimhaven = inBox(2740, 2960, 2880, 3240);
const varrock = inBox(3150, 3290, 3370, 3520);
const onShip = all(floor(1), posX.ge(2670), inBox(2670, 2790, 3225, 3275, 1));
const gangplank = (name: string, x: number, z: number, when: Cond[]): Step =>
    op(name, 'Gangplank', /Cross/, undefined, when, { on: [x, z, 1] });
/** What Karamja still has for the quest: a slot each. */
const wantedThere = (v: PlanView) =>
    (before(3)(v) ? [SWORDFISH, TUNA].filter(f => !v.inv(f)).length : 0) +
    (before(10)(v) && stack(ANTIPOISON).none(v) ? 1 : 0);
/** On Karamja with all of it, or without the slots or the coins for it. */
const karamjaDone = all(brimhaven, v => {
    const n = wantedThere(v);
    return n === 0 || v.free < n || v.coins < 450;
});
/** A teleport where the runes are held; the first that fails leaves it to the next step. */
const hop = (name: string, spell: TeleportName, runes: Record<string, number>, when: Cond[]): Step[] => [
    task(
        name,
        teleport,
        { spell },
        [...when, ...Object.entries({ 'Law rune': 1, ...runes }).map(([rune, n]) => inv(rune).ge(n))],
        { skip: 4 },
    ),
];
const CATHERBY = { x: 2846, z: 3430, radius: 16 };
const FURNACE = [3275, 3186, 2, 0] as const;
/** Where the bass is caught and cooked. */
const catherby = all(from(1), before(3), inBox(2800, 2865, 3425, 3455, 0));
/** What the quest gave and a leg put off halfway may have banked. The brothers look there too and give no second piece. */
const QUEST_ITEMS = [
    ['Crest part', 3],
    ['Family crest', 1],
    [ORE, 2],
    [BAR, 2],
    [RING, 1],
    [NECKLACE, 1],
] as const;
const banked: Cond = v => QUEST_ITEMS.some(([item, n]) => (v.bank(item) ?? 0) > 0 && v.inv(item) < n);

// ---- Chronozon ----
/**
 * His den, behind a gate that takes the bot through and falls shut. Three Poison spiders live behind it. They wake for who
 * is a tile off (`huntrange=1`) and is in no fight, and it is single combat: whoever has the bot first keeps the others off,
 * and with a spider on it no cast at Chronozon is taken. So the bot waits outside till none stands by the gate and he does,
 * casts as it is through, and goes on to the middle of the den: at the gate it is too far from his home for him to strike.
 */
const LAIR = [3088, 9942, 10] as const;
const GATE_TILE = [3090, 9945] as const;
const outside = inBox(3087, 3093, 9946, 9949, 0);
const inDen = inBox(3080, 3095, 9930, 9945, 0);
const clearIn: Cond = v =>
    v.state.nearbyNpcs.some(n => n.name === 'Chronozon' && n.distance <= 9) &&
    !v.state.nearbyNpcs.some(
        n => n.name === 'Poison spider' && Math.max(Math.abs(n.x - GATE_TILE[0]), Math.abs(n.z - GATE_TILE[1])) < 2,
    );
const dungeon = inBox(3070, 3150, 9820, 9980);
/** The Blasts that landed since he last healed: each phase casts its own until it has. */
const landed = (v: PlanView) => {
    const lines = v.state.gameMessages;
    const healed = lines.findLastIndex(m => /Chronozon regenerates/i.test(m.text));
    return lines.slice(healed + 1).filter(m => /Chronozon weakens/i.test(m.text)).length;
};
const weakened =
    (n: number): Cond =>
    v =>
        landed(v) >= n;
const DEMON = {
    food: FIGHT_FOOD,
    allowMaxed: true,
    wilderness: true,
    maxLevelGap: 200,
    handOver: true,
    respawnWaitTicks: 200,
    // What is left is counted in Hitpoints, by `demon-leave`.
    minFood: 1,
} as const;
/** The food the den is left with: he hits up to 18 where the prayer does not hold, and the way out is under his eyes. */
const LEFT_WITH = 36;
/** The least it is entered with: a hit through the prayer comes off that before the bot turns round. */
const DEN_FOOD = 50;
/** For the Hellhounds at the gold. */
const MINE_FOOD = 24;
/** The least the quest starts with: the den's, and what the Hellhounds and the way there have taken. */
const START_FOOD = 84;
/** A fight under the flick takes 5 points. */
const FEW_POINTS = 10;
/** One of his neighbours has the bot. It is single combat there: till one of the two is dead nobody else can be cast at. */
const WEAPON = against('chronozon');
/** Out of the bank, should an earlier death or visit have left it there. */
const weaponBack = (v: PlanView) => {
    const best = toWear(WEAPON, v);
    return best && !v.inv(best) ? [topUp(best, 1)] : [];
};
const SMALL = /^(Poison spider|Skeleton)$/;
const demonOnMe: Cond = v => fightsBot(v, /^Chronozon$/);
/** Whether or not he faces the bot too: they wake only for who is in no fight, so one that has the bot came first. Not one that is dying: nobody hunts the bot for eight ticks after its last fight, and that is the time to cast. */
const spiderOnMe: Cond = v =>
    dungeon(v) &&
    v.state.nearbyNpcs.some(
        n => SMALL.test(n.name) && n.inCombat && n.hp !== 0 && n.distance <= 3 && !facesListedPlayer(v.state, n),
    );
const blackDemon: Cond = v => dungeon(v) && !demonOnMe(v) && fightsBot(v, /^Black Demon$/i, 3);
const blast = (n: number, { spell }: (typeof CASTS)[number]): Step =>
    fight(`blast-${n}`, 'Chronozon', LAIR, [inDen, weakened(n - 1), not(weakened(n)), not(spiderOnMe)], {
        retryUnhurt: 6,
        lone: true,
        until: any(weakened(n), spiderOnMe),
        atOnce: () => true,
        p: v => ({ ...DEMON, skill: 'Magic', spell, fightTicks: 300, ...prayersNow(v, [MELEE], MELEE) }),
    });
/** The runes for one of the Blasts still to land have run out. */
const outOfRunes: Cond = v =>
    CASTS.slice(landed(v)).some(c => Object.entries(c.runes).some(([item, n]) => v.inv(item) < n));
const pieceLies: Cond = v => v.state.groundItems.some(g => g.id === JOHNATHONS.id && g.origin === 'own');

const hunter: Cond = v => v.state.nearbyPlayers.some(o => skulled(o) && playerCanAttack(v.state, o));
const wild: Cond = v => standsInWilderness(v.state);
/** Up to Edgeville. Out of the Wilderness it starts with no food too; the rest of the dungeon asks for none. */
const leaveDen = (name: string, when: Cond): Step[] => {
    return [
        flee(name, { x: 3094, z: 3493, level: 0 }, [dungeon, when, wild], { tol: 4, p: { wilderness: true } }),
        flee(`${name}-on`, { x: 3094, z: 3493, level: 0 }, [dungeon, when, not(wild)], { tol: 4 }),
    ];
};

/** What is done in the Wilderness: each may fail four times in a row, and the plan ends with it. */
const IN_THE_WILD = [
    'den',
    'den-wait',
    'sip-in',
    'den-gate',
    'den-in',
    'spider',
    'demon',
    'piece',
    ...CASTS.map((_, i) => `blast-${i + 1}`),
];
/** One of them was refused before it began: the same again ends the plan where the bot stands. */
const refused: Cond = v => v.last?.code === 'preflight' && IN_THE_WILD.includes(v.last.phase);
/** That, or one of them failed three times: out first, and not in again, so that no run ends and leaves the bot there. */
const failing: Cond = v => v.runs('refused-out') > 0 || IN_THE_WILD.some(n => v.runs(n) - v.timesDone(n) >= 3);
/** The least that Aubury asks for the runes pack and bank are short of (runeshop.inv: 30 for a Death rune, 4 for the others). */
const runeCost = (v: PlanView) =>
    Object.entries(BLASTS).reduce(
        (sum, [i, n]) => sum + Math.max(0, n - v.inv(i) - (v.bank(i) ?? 0)) * (i === 'Death rune' ? 30 : 4),
        0,
    );
/** Where no run may end. */
const away = any(mine, dungeon, brimhaven, onShip, inBox(3000, 3060, 3200, 3230, 1));
const toFight = all(at(10), not(crest), not(heldId(JOHNATHONS.id)), not(dungeon));
/** Gold to dig, and none in the bank that `kit` would bring. */
const toDig = all(digs, v => ![ORE, BAR, RING, NECKLACE].some(i => (v.bank(i) ?? 0) > 0));
/** What no step can fetch, said in a place where a run may end. */
const lacks = (v: PlanView): string[] => {
    if (away(v)) return [];
    if (!begun(ID)(v) && any(did('kit').none, just('kit'))(v))
        return foodShort(v, toDig(v) ? START_FOOD : DEN_FOOD, 'the quest');
    if (before(8)(v) && toDig(v)) return foodShort(v, MINE_FOOD, 'the Hellhounds at the gold');
    if (!toFight(v)) return [];
    if (failing(v))
        return ["a way through Chronozon's den: a step there was refused or failed three times, see the log"];
    const coins = v.coins + (v.bank('Coins') ?? Infinity);
    return [
        ...foodShort(v, DEN_FOOD, "Chronozon's den"),
        ...(coins < runeCost(v) ? [`${runeCost(v)} Coins for Aubury's runes (pack and bank hold ${coins})`] : []),
    ];
};

export default questSteps(ID, {
    name: 'family-crest',
    description:
        "Family Crest from Ardougne: the 'perfect' gold behind the lever doors, Caleb's five fish and the antipoison bought and caught, the jewellery at Al Kharid, and Chronozon weakened by one of each Blast and killed by the sword.",
    fails: { retry: 4 },
    maxIdlePhases: 16,
    spells: { keep: [v => (stageOf(v) <= 10 && !crest(v) && !heldId(JOHNATHONS.id)(v) ? BLASTS : {})] },
    requires: {
        "Magic 59 (Chronozon falls only to one of each Blast: Watchtower's reward must be taken first)": level(
            'Magic',
            59,
        ),
        'Prayer 43 (Protect from Melee in the den)': level('Prayer', 43),
        "Biohazard done (Chadwell's salmon is behind West Ardougne's wall)": any(
            v => v.questDone('biohazard'),
            from(3),
        ),
        // `bankNeeds` cannot judge a run that goes on: it asks before the journal has said how far the quest is.
        '2 Ruby, cut or uncut, for the ring and the necklace: no shop sells them': any(
            not(just('kit')),
            unknown,
            from(8),
            v => ['Ruby', 'Uncut ruby', RING, NECKLACE].reduce((n, i) => n + v.inv(i), 0) >= 2,
        ),
        "Mining 40 (the 'perfect' gold)": level('Mining', 40),
        'Smithing 40 (its bars)': level('Smithing', 40),
        'Crafting 40 (the necklace)': level('Crafting', 40),
    },
    bankNeeds: [
        { item: PICKAXE },
        { item: /^(uncut )?ruby$/i, count: 2, label: 'Ruby, cut or uncut' },
        { item: 'Coins', count: 3000 },
        { item: 'Law rune', count: 9, optional: true },
    ],
    needsUnless: begun(ID),
    lacks,
    lacksUnread: true,
    healAtBank: healsAfterDeath([fishLeft(1, 2)]),
    expendable: [
        'Leather boots',
        'Leather gloves',
        'Seaweed',
        'Oyster',
        'Casket',
        'Raw mackerel',
        'Raw cod',
        'Raw anchovies',
        'Burnt fish',
    ],
    progress: v =>
        [stageOf(v), goldHeld(v), landed(v), ...[CALEBS, AVANS, JOHNATHONS].map(p => heldId(p.id)(v)), crest(v)].join(
            ' ',
        ),
    steps: [
        raw(toHeal),
        readJournal(ID, 'dimintheis'),
        ...leaveDen('unread-leave', unknown),
        prayOff('pray-off', [MELEE], [not(mine), not(dungeon)], { skip: 3 }),
        stage(
            [goldRoom, any(hasGold, jewels, free.none)],
            task(
                'gold-leave',
                teleport,
                { spell: 'ardougne', escape: true },
                [inv('Law rune').ge(2), inv('Water rune').ge(2), did('gold-leave').lt(2)],
                { skip: 2 },
            ),
            door('gold-out', [2727, 9690], [2728, 9690], []),
        ),
        // The walker knows no way up; the Hellhounds may be behind.
        up('mine-up', [2696, 9683, 1, 0], [corridor, any(hasGold, jewels, free.none)], { on: [2696, 9682], ...PAST }),
        gangplank('ashore-brimhaven', 2774, 3234, [onShip, posX.ge(2740)]),
        gangplank('ashore-ardougne', 2683, 3269, [onShip, posX.lt(2740)]),

        // The spiders may be on the bot, and no talk begins so. He gave it below Wilderness level 20.
        task(
            'piece-home',
            teleport,
            { spell: 'varrock', escape: true },
            [
                dungeon,
                any(unknown, crest, heldId(JOHNATHONS.id)),
                'Law rune',
                'Fire rune',
                inv('Air rune').ge(3),
                did('piece-home').none,
            ],
            { skip: 2 },
        ),
        ...leaveDen('piece-away', any(crest, heldId(JOHNATHONS.id))),
        sip('sip-out', [any(crest, heldId(JOHNATHONS.id)), not(dungeon), v => poisonedAt(v.state) !== null]),
        // ---- the end first: what is in hand is brought home ----
        talk('dimintheis-end', who('Dimintheis', [3279, 3404, 3, 0]), [from(1), crest], { retry: 5 }),
        stage(
            [from(10), not(crest), heldId(JOHNATHONS.id), did('kit').some],
            mix('restore', JOHNATHONS, CALEBS, 'Family crest', [heldId(CALEBS.id), heldId(AVANS.id)]),
            // Lost with a death: each brother has it again.
            talk('avan-lost', who('Man', [3295, 3285, 5, 0]), not(heldId(AVANS.id)), { ch: ['lost the fragment'] }),
            talk('caleb-lost', who('Caleb', [2819, 3451, 3, 0]), not(heldId(CALEBS.id)), { ch: ['lost the piece'] }),
        ),

        // The walker knows no way off this side of Karamja, so it casts nothing to beat one.
        ...hop('to-varrock', 'varrock', { 'Fire rune': 1, 'Air rune': 3 }, [karamjaDone, any(at(0), from(4))]),
        ...hop('to-catherby', 'camelot', { 'Air rune': 5 }, [karamjaDone, from(1), before(4)]),
        ...fareHome(any(karamjaDone, all(floor(1), inBox(3000, 3060, 3200, 3230, 1)))).map(p => raw(p)),

        bank(
            'kit',
            undefined,
            v =>
                few(
                    v,
                    [
                        WEAPON,
                        ...(digs(v) ? [PICKAXE] : []),
                        'Ruby',
                        'Uncut ruby',
                        'Coins',
                        ...forCaleb(v),
                        ORE,
                        BAR,
                        RING,
                        NECKLACE,
                        ...MOULDS,
                        'Crest part',
                        'Family crest',
                        'Small fishing net',
                        'Big fishing net',
                        ...POTIONS,
                        'Law rune',
                        ...Object.keys(ALL_RUNES),
                    ],
                    MOST,
                    [
                        ...weaponBack(v),
                        ...QUEST_ITEMS.map(([item, n]) => topUp(item, n)),
                        topUp('Coins', 3000),
                        topUp('Law rune', 12),
                        ...Object.entries(ALL_RUNES).map(([i, n]) => topUp(i, n)),
                        ...(before(8)(v) || unknown(v)
                            ? [...(digs(v) ? [PICKAXE] : []), ...stillToMake(v), ...MOULDS.map(i => topUp(i, 1))]
                            : []),
                        ...(before(10)(v) || unknown(v) ? [topUp('Antipoison(3)', 2)] : []),
                        ...(before(3)(v) || unknown(v)
                            ? [...SALAD, 'Small fishing net', 'Big fishing net'].map(i => topUp(i, 1))
                            : []),
                        meals(6),
                    ],
                ),
            [
                not(crest),
                // a full pack takes no ore and no piece of the crest, and is worth the way out
                any(not(mine), free.none),
                not(dungeon),
                not(brimhaven),
                did('kit').lt(4),
                any(
                    did('kit').none,
                    all(inv('Coins').lt(450), any(before(10), not(runesSomewhere)), v => v.bank('Coins') !== 0),
                    // at Catherby `lighten` makes the room: this one would bring the runes back into it
                    all(free.none, not(catherby)),
                    banked,
                    // the Hellhounds at the gold
                    all(before(8), digs, foodHp.lt(MINE_FOOD), moreFood),
                ),
            ],
            {
                retry: 3,
                optionalItems: [
                    ...QUEST_ITEMS.map(([item]) => item),
                    'Law rune',
                    ...Object.keys(ALL_RUNES),
                    'Ruby',
                    'Uncut ruby',
                    'Antipoison(3)',
                    ...SALAD,
                    ...MOULDS,
                    'Small fishing net',
                    'Big fishing net',
                ],
            },
        ),

        // ---- in Varrock already: he and the runes are round the corner ----
        talk('dimintheis', who('Dimintheis', [3279, 3404, 3, 0]), [at(0), varrock], {
            ch: ['dump like this', 'where is this crest', 'I will help you'],
            retry: 5,
        }),
        buy(
            'runes',
            'Aubury',
            { x: 3253, z: 3401, level: 0 },
            v =>
                Object.entries(ALL_RUNES).flatMap(([item, n]) =>
                    v.inv(item) < n ? [{ item, count: n - v.inv(item) }] : [],
                ),
            [
                not(crest),
                not(runesSomewhere),
                // Not `weakened`: the chat still tells of the Blasts of a fight that was left, and the next one takes runes too.
                not(heldId(JOHNATHONS.id)),
                any(varrock, from(9)),
                not(dungeon),
            ],
            { retry: 3, obtains: Object.keys(ALL_RUNES) },
        ),

        // ---- about Ardougne: the gold, the salmon, and by ship the other two fish and the antipoison ----
        stage(
            [before(8), not(jewels), not(hasGold)],
            down('mine-down', [2696, 3283, 1, 0], [not(mine), not(brimhaven)], { on: [2696, 3282] }),
            rock('gold-a', [2737, 9689], not(just('gold-a'))),
            rock('gold-b', [2738, 9693], just('gold-a')),
            ...levers,
        ),
        stage(
            before(3),
            buy(
                'salmon',
                'Chadwell',
                { x: 2464, z: 3287, level: 0 },
                [{ item: SALMON, count: 1 }],
                [not(hasFish(SALMON)), not(brimhaven)],
                { retry: 3 },
            ),
            buy(
                'brimhaven-fish',
                'Alfonse the waiter',
                { x: 2793, z: 3188, level: 0 },
                [
                    { item: SWORDFISH, count: 1 },
                    { item: TUNA, count: 1 },
                ],
                [not(all(hasFish(SWORDFISH), hasFish(TUNA))), brimhaven],
                { retry: 3 },
            ),
        ),
        buy(
            'antipoison',
            'Jiminua',
            { x: 2767, z: 3122, level: 0 },
            // One for Johnathon, who takes it whole, and one against the spiders.
            v => [{ item: 'Antipoison(3)', count: v.coins >= 1300 && v.free >= 2 ? 2 : 1 }],
            [before(10), stack(ANTIPOISON).none, brimhaven],
            { retry: 3 },
        ),
        talk(
            'sail',
            who('Captain Barnaby', [2679, 3275, 3, 0]),
            [
                not(brimhaven),
                any(
                    all(before(3), not(all(hasFish(SWORDFISH), hasFish(TUNA)))),
                    all(before(10), stack(ANTIPOISON).none),
                ),
            ],
            { ch: ['Yes please'], p: { travels: true } },
        ),

        talk('dimintheis-far', who('Dimintheis', [3279, 3404, 3, 0]), [at(0)], {
            ch: ['dump like this', 'where is this crest', 'I will help you'],
            retry: 5,
        }),

        // ---- Catherby: the two no shop sells, and Caleb ----
        stage(
            [from(1), before(3)],
            talk('caleb-salad', who('Caleb', [2819, 3451, 3, 0]), [at(2), ...SALAD.map(hasFish)], {
                ch: ['what happened to the rest'],
            }),
            talk('caleb', who('Caleb', [2819, 3451, 3, 0]), [at(1), any(...['Raw bass', BASS].map(i => inv(i).some))], {
                ch: ['Are you Caleb', 'have your bit', 'I will get those'],
            }),
            stage(
                any(inv(BASS).some, inv('Raw bass').some),
                task('cook-shrimps', cooking, { food: 'Raw shrimps', area: { x: 2817, z: 3443, radius: 4 } }, [
                    not(hasFish(SHRIMPS)),
                    'Raw shrimps',
                ]),
                task('cook-bass', cooking, { food: 'Raw bass', area: { x: 2817, z: 3443, radius: 4 } }, [
                    not(hasFish(BASS)),
                    'Raw bass',
                ]),
            ),
            // The big net fills a pack with weed and boots: what the demon is for waits in the bank.
            bank(
                'lighten',
                { x: 2809, z: 3441, radius: 4 },
                v =>
                    few(
                        v,
                        [
                            'Coins',
                            'Law rune',
                            'Air rune',
                            'Fire rune',
                            ...forCaleb(v),
                            ...MOULDS,
                            'Uncut ruby',
                            'Ruby',
                            ORE,
                            BAR,
                            RING,
                            NECKLACE,
                            'Antipoison(3)',
                            'Small fishing net',
                            'Big fishing net',
                            'Crest part',
                        ],
                        MOST,
                    ),
                [
                    any(not(hasFish(BASS)), not(hasFish(SHRIMPS))),
                    any(all(did('lighten').none, free.lt(12)), free.lt(3)),
                    not(just('lighten')),
                ],
            ),
            buy(
                'nets',
                'Harry',
                { x: 2834, z: 3445, level: 0 },
                v =>
                    [
                        { item: 'Small fishing net', count: 1, fish: SHRIMPS, uncooked: 'Raw shrimps' },
                        { item: 'Big fishing net', count: 1, fish: BASS, uncooked: 'Raw bass' },
                    ].flatMap(({ item, count, fish, uncooked }) =>
                        v.inv(item) + v.inv(fish) + v.inv(uncooked) > 0 ? [] : [{ item, count }],
                    ),
                any(
                    all(not(hasFish(SHRIMPS)), inv('Raw shrimps').none, inv('Small fishing net').none),
                    all(not(hasFish(BASS)), inv('Raw bass').none, inv('Big fishing net').none),
                ),
                { obtains: ['Small fishing net', 'Big fishing net'] },
            ),
            task(
                'shrimps',
                fishing,
                { method: 'net', area: CATHERBY, onFull: 'stop' },
                [not(hasFish(SHRIMPS)), inv('Raw shrimps').none],
                {
                    until: inv('Raw shrimps').some,
                },
            ),
            task(
                'bass',
                fishing,
                { method: 'big net', area: CATHERBY, onFull: 'stop' },
                [not(hasFish(BASS)), inv('Raw bass').none],
                {
                    // Half of them burn.
                    until: inv('Raw bass').ge(2),
                    retry: 8,
                },
            ),
        ),
        talk('caleb-where', who('Caleb', [2819, 3451, 3, 0]), at(3), { ch: ['what happened to the rest'] }),

        // ---- Al Kharid: the trader, and the moulds and the furnace beside him ----
        drop(
            'nets-away',
            ['Small fishing net', 'Big fishing net'],
            [from(4), any('Small fishing net', 'Big fishing net'), free.lt(6)],
        ),
        talk('trader', who('Gem trader', [3288, 3212, 3, 0]), at(4), { ch: ['a man named Avan'] }),
        stage(
            [from(5), before(8), not(jewels), hasGold],
            buy(
                'moulds',
                'Dommik',
                { x: 3319, z: 3193, level: 0 },
                v =>
                    [
                        ...(v.inv(RING) ? [] : ['Ring mould']),
                        ...(v.inv(NECKLACE) ? [] : ['Necklace mould']),
                        ...(v.inv('Uncut ruby') ? ['Chisel'] : []),
                    ].flatMap(item => (v.inv(item) ? [] : [{ item, count: 1 }])),
                any(
                    all(not(RING), not('Ring mould')),
                    all(not(NECKLACE), not('Necklace mould')),
                    all('Uncut ruby', not('Chisel')),
                ),
                { obtains: MOULDS },
            ),
            mix('cut-a', 'Chisel', 'Uncut ruby', 'Ruby', [inv('Uncut ruby').ge(2)]),
            mix('cut-b', 'Chisel', 'Uncut ruby', 'Ruby', [inv('Uncut ruby').is(1)]),
            use('smelt-a', ORE, 'Furnace', FURNACE, inv(ORE).ge(2), { expect: 'retrieve a bar' }),
            use('smelt-b', ORE, 'Furnace', FURNACE, inv(ORE).is(1), { expect: 'retrieve a bar' }),
            task('ring', gemAmulet, { gem: 'Ruby', product: 'ring', bar: 'perfect' }, [not(RING), BAR, 'Ruby']),
            task('necklace', gemAmulet, { gem: 'Ruby', product: 'necklace', bar: 'perfect' }, [
                not(NECKLACE),
                BAR,
                'Ruby',
            ]),
        ),
        talk('avan', who('Man', [3295, 3285, 5, 0]), at(5), { ch: ['a man named Avan'] }),
        talk('boot', who('Boot', [2965, 9811, 4, 0]), at(6), { ch: ['very high quality gold'] }),
        talk('avan-jewels', who('Man', [3295, 3285, 5, 0]), [at(7), jewels]),

        // ---- the Jolly Boar, and the demon under Edgeville ----
        talk('johnathon', who('Johnathon', [3279, 3503, 3, 1]), at(8)),
        // Any dose cures him.
        ...[4, 3, 2, 1].map(dose =>
            give(
                `cure-${dose}`,
                'Johnathon',
                `Antipoison(${dose})`,
                [3279, 3503, 3, 1],
                [at(9), `Antipoison(${dose})`],
            ),
        ),
        stage(
            [at(10), not(crest), not(heldId(JOHNATHONS.id))],
            ...leaveDen('refused-out', refused),
            // A slot for it.
            eat('room', ANY_FOOD, [dungeon, free.none]),
            // His own, lying where he fell; nothing else of his.
            task(
                'piece',
                pickup,
                {
                    area: { x: LAIR[0], z: LAIR[1], radius: LAIR[2] },
                    items: [{ item: 'Crest part', id: JOHNATHONS.id, own: true }],
                    wilderness: true,
                    maxWaitTicks: 12,
                },
                // `failing` after three in vain, and then the way out.
                all(any(pieceLies, just('demon')), v => v.runs('piece') - v.timesDone('piece') < 3),
                { skip: 6 },
            ),
            // One who has attacked somebody and may attack the bot. An attack itself is the shared player guard's to get out of.
            ...leaveDen('player-near', all(hunter, not(demonOnMe), did('player-near').lt(3))),
            // The way out before the food, the points or the runes are gone, and before a run ends in there.
            ...leaveDen('demon-leave', any(foodHp.lt(LEFT_WITH), prayerPoints.none, outOfRunes, blackDemon, failing)),
            // On the way from the Jolly Boar to Edgeville.
            op('altar', 'Altar', '^Pray', [3253, 3486, 2, 0], [not(dungeon), prayerPoints.lt(FEW_POINTS)], { skip: 2 }),
            bank(
                'food',
                { x: 3094, z: 3493, radius: 4 },
                v =>
                    few(
                        v,
                        // Into the Wilderness goes nothing that cannot be had again: the coins and the pickaxe stay here.
                        [WEAPON, 'Law rune', ...Object.keys(ALL_RUNES), ...POTIONS, 'Crest part'],
                        MOST,
                        [...weaponBack(v), ...Object.entries(ALL_RUNES).map(([rune, n]) => topUp(rune, n)), meals(10)],
                    ),
                [not(dungeon), any('Coins', all(foodHp.lt(TEN_MEALS), moreFood), not(enoughRunes)), did('food').lt(4)],
                { optionalItems: Object.keys(ALL_RUNES) },
            ),
            fight('spider', 'Poison spider', LAIR, spiderOnMe, {
                retryUnhurt: 6,
                atOnce: () => true,
                p: v => ({
                    ...DEMON,
                    alsoTargets: ['Skeleton'],
                    skill: 'Strength',
                    kills: 1,
                    ...prayersNow(v, [MELEE, 'Ultimate Strength'], MELEE),
                }),
            }),
            // After a death it lies in the pack.
            wieldBest('wield', WEAPON, [not(demonOnMe), not(spiderOnMe)], { skip: 2 }),
            // Food and runes are counted before the Wilderness: short of them the run ends at the bank.
            go(
                'den',
                { x: GATE_TILE[0], z: GATE_TILE[1] + 2, level: 0 },
                [
                    not(outside),
                    not(inDen),
                    not(failing),
                    any(dungeon, all(foodHp.ge(DEN_FOOD), enoughRunes, prayerPoints.some)),
                ],
                {
                    tol: 1,
                    // What follows the bot there is the next step's to fight.
                    until: outside,
                    p: { wilderness: true, minFood: 1 },
                },
            ),
            task(
                'den-wait',
                wait,
                { ticks: 60, wilderness: true, handOver: true },
                [outside, not(clearIn), did('den-wait').none],
                { until: clearIn },
            ),
            sip('sip-in', [outside], true),
            op('den-gate', 'Gate', 'Open', [GATE_TILE[0], GATE_TILE[1] + 1, 0, 0], outside, {
                on: GATE_TILE,
                wilderness: true,
                until: inDen,
                ...PAST,
            }),
            go(
                'den-in',
                { x: LAIR[0], z: LAIR[1] - 2, level: 0 },
                [inDen, posZ.ge(9943), any(weakened(1), just('spider'))],
                {
                    tol: 1,
                    p: { wilderness: true, minFood: 1 },
                },
            ),
            ...CASTS.map((c, i) => blast(i + 1, c)),
            fight('demon', 'Chronozon', LAIR, [inDen, weakened(4)], {
                retryUnhurt: 6,
                lone: true,
                atOnce: () => true,
                p: v => ({
                    ...DEMON,
                    skill: 'Strength',
                    kills: 1,
                    fightTicks: 400,
                    ...prayersNow(v, [MELEE, 'Ultimate Strength', 'Incredible Reflexes'], MELEE),
                }),
            }),
        ),
        // Nothing else to do in there: never the place to stop.
        ...leaveDen('stop-out', () => true),
    ],
});
