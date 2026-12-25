// Watchtower (server/content/scripts/quests/quest_itwatchtower, quest id itwatchtower, varp itwatchtower 0-14), from the bank
// of Yanille to the lever. Stages: 1 started, 2 fingernails given, 3 relic made, 4 relic given at gate 2, 5 riddle asked, 6 Skavid
// map, 7 the mad skavid's crystal, 8 the enclave guard fed, 9 potion explained, 10 potion enchanted, 11 all crystals, 13 done.
// The quest tab shows none, started and done; the journal tells nearly all else, and is read once after a restart.
//
// Gu'Tanoth is four places with no way on foot between them (see `inCity`, `inPen`, `onDeck`, `inStrip`): the city behind gate 2,
// which takes the relic; the pen over its battlement (a rock cake); the city guards' deck, a jump from the pen (Agility 25,
// 20 coins); and the strip behind gate 1, which takes a gold bar and holds nothing but the mad skavid's cave.
import { exact } from '@conductor/lib/intents';
import { levelAtLeast } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { PROVEN_TICKS } from '@conductor/lib/spawn-proof';
import { healsAfterDeath, fishLeft, toHeal } from '@conductor/plans/lib/after-death';
import { one, topUp, type Withdraw } from '@conductor/plans/lib/phases';
import { free, heldId, praying } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    bank,
    begun,
    type Cond,
    dialogOpen,
    did,
    down,
    fight,
    finished,
    floor,
    give,
    go,
    heard,
    type If,
    inBox,
    inv,
    item as useItem,
    just,
    mix,
    not,
    op,
    posZ,
    questSteps,
    ran,
    raw,
    readJournal,
    saidPage,
    stage,
    started,
    type Step,
    talk,
    tally,
    task,
    toCond,
    up,
    use,
    wear,
    who,
    wieldBest,
    worn,
    written,
    kitVisit,
} from '@conductor/plans/lib/quest-steps';
import { against } from '@conductor/plans/lib/weapon';
import pickup from '@conductor/tasks/pickup';
import prayer from '@conductor/tasks/prayer';
import { phase, type PlanView } from '@conductor/lib/plan';
import interact from '@conductor/tasks/interact';
import talkTask from '@conductor/tasks/talk';
import wait from '@conductor/tasks/wait';

const ID = 'itwatchtower';
const BANK = place('bank:yanille-bank').area(4);
const WEAPON = against('gorad', { rested: true });
const PICKAXE = { best: 'pickaxe' } as const;
const FISH = exact('Swordfish', 'the fish the route has in the bank here; none was eaten in the runs');
const BERRY = exact('Jangerberries', 'the ogre potion is mixed from them');
const SHIELD = 'Dragonfire shield';
const PROTECT = 'Protect from Melee';
const MIGHT = 'Ultimate Strength';

// ---- the places ----
const inTower = inBox(2540, 2552, 3107, 3120);
const upTop = all(inTower, floor(2));
const midway = all(inTower, floor(1));
const ground = all(floor(0), posZ.lt(9000));
/** Grew's island in the river: in by a rope on the Branch, out by the Ropeswing. */
const onIsland = inBox(2504, 2522, 3076, 3091, 0);
/** Toban's camp in the south-east: in by the cave, out by the ladder. */
const inCamp = inBox(2568, 2587, 3019, 3037, 0);
const inCity = any(
    inBox(2496, 2503, 3009, 3062, 0),
    inBox(2496, 2509, 3013, 3037, 0),
    inBox(2496, 2506, 3009, 3012, 0),
    inBox(2496, 2530, 3038, 3054, 0),
);
const inPen = any(inBox(2508, 2527, 3009, 3014, 0), inBox(2510, 2535, 3015, 3027, 0));
const onDeck = inBox(2527, 2546, 3028, 3037, 0);
const inStrip = any(inBox(2528, 2553, 3008, 3014, 0), inBox(2545, 2553, 3015, 3027, 0));
const inEnclave = inBox(2560, 2623, 9408, 9471);
const caves = inBox(2490, 2545, 9400, 9475);
/** Out in the open, where a walk gets to the tower, the bank, the caves and both gates. */
const outside = all(ground, ...[onIsland, inCamp, inCity, inPen, onDeck, inStrip].map(not));

// ---- how far the quest is: what was said or done in this run, else the journal ----
const says = (re: RegExp) => written(ID, re);
const on = started(ID);
const crystalIds = { c1: 2380, c2: 2381, c3: 2382, c4: 2383 };
const [c1, c2, c3, c4] = Object.values(crystalIds).map(heldId) as [Cond, Cond, Cond, Cond];

const allGiven = any(
    did('crystals').some,
    saidPage(/brought all the crystals/),
    says(/taken the crystals to the Watchtower wizard/),
);
/** The robe is empty until all six are gone: it overrules what else says so. */
const robeEmpty = heard(/You find nothing/);
const shamansDead = any(
    allGiven,
    c3,
    all(not(robeEmpty), any(heard(/snatch it up quickly/), says(/killed all the ogre shamans/))),
);
const enchanted = any(shamansDead, 'Magic ogre potion', says(/infused it into a magic ogre potion/));
/** The potion is in the pack or done with; the wizard enchants another when it was lost. */
const armed = any(shamansDead, 'Magic ogre potion');
const explained = any(enchanted, did('explain').some, says(/I tried to defeat the shamans/));
const fed = any(explained, did('feed').some, inEnclave, says(/used some cave nightshade/));
const spoke = any(fed, c2, saidPage(/speak a little skavid/), says(/found my way into the skavid caves/));
const mapped = any(spoke, 'Skavid map', did('riddle').some, says(/given a map by the guard/));
const welcome = any(
    mapped,
    inCity,
    did('gate2-in').some,
    saidPage(/Welcome to Gu'Tanoth/),
    says(/gave the ogre relic to the north west guard/),
);
const relicMade = any(welcome, 'Ogre relic', saidPage(/make friends with an ogre/));
const tribal = any(relicMade, did('nails-give').some, says(/deal with the tribal ogres/));

// The journal tells of the tribes until the riddle; past gate 2 their part is over in any case.
const ogHelped = any(welcome, did('og-gold').some, says(/returned Og's stolen gold/));
const ogAsked = any(ogHelped, did('og').some, 'Toban key', says(/Og wants me to|I have Og's/));
const grewHelped = any(welcome, did('grew-tooth').some, says(/teeth and gave it to Grew/));
const grewAsked = any(grewHelped, did('grew').some, says(/Grew wants me to|one of Gorad's teeth; I should/));
const tobanHelped = any(welcome, did('toban-bones').some, says(/gave the bones to Toban/));
const tobanAsked = any(tobanHelped, did('toban').some, says(/Toban wants the bones|I have the dragon bones/));
const tribesDone = all(ogHelped, grewHelped, tobanHelped);

const gate2Asked = any(
    did('gate2-first').some,
    saidPage(/Only ogres and their friends/),
    says(/wants a sign of friendship/),
);
const gate1Asked = any(did('gate1-first').some, saidPage(/a bar of pure gold/));
/** Not in the journal: after a restart the guard says it himself. */
const gate1Paid = any(did('gate1-pay').some, saidPage(/It's brought it!|I know you, creature/));
const cakeAsked = any(did('battlement-ask').some, saidPage(/something from the market/), says(/wants a surprise gift/));
const cakeGiven = any(
    mapped,
    did('battlement-cake').some,
    saidPage(/we will let it through|This time we will let it go/),
    says(/gave the north-east guard a rock cake/),
);

// ---- the kit, by what the quest still takes ----
const NIGHTSHADE = 'Nightshade';
const shade = inv(NIGHTSHADE);
/** Nightshade still to be used: once to see the shamans, once with the potion. */
const shades = tally(v => (shamansDead(v) ? (c3(v) && c4(v) ? 0 : 1) : fed(v) ? 1 : 2));
const lit = any('Lit candle', inv(/^(Lit black candle|Lit torch|Torch \(lit\))$/).some);
const POTION = 2394;
const GUAM_BERRY = 2390;
const GUAM_POTION = 91;
const brewed = any(armed, heldId(POTION));
const berried = any(brewed, heldId(GUAM_BERRY));
const steeped = any(berried, heldId(GUAM_POTION));
const berryDue = all(not(berried), `!${BERRY}`);
/** Something is left to do in the skavids' caves; every one of them asks for the map and a light. */
const shadeShort: Cond = v => shade(v) < shades(v);
const cavesDue = any(not(spoke), not(c2), shadeShort);
/** Coins for the jump, what the guard asks for, and room for what is given: fetched before the city is entered. */
const fitForRiddle = all(inv('Coins').ge(20), any(mapped, 'Death rune'), free.some);
const canEnter = all('Skavid map', lit, free.some);
/** The city guard gives the map for the riddle, and once more when it was lost. */
const mapDue = any(not(mapped), all(cavesDue, '!Skavid map'));
/** All that the potion still lacks is held. */
const mixable = any(
    heldId(POTION),
    all(
        'Ground bat bones',
        any(heldId(GUAM_BERRY), all(BERRY, any(heldId(GUAM_POTION), all('Guam leaf', 'Vial of water')))),
    ),
);
/** Another player holds the berries: once tried for, they wait until all else is done, when a rope is left to come back on (a bank not seen yet may have it). */
const putOff: Cond = v => ran('berry').some(v) && !explained(v) && v.inv('Rope') + (v.bank('Rope') ?? 1) > 0;
const ropes = tally(v => {
    if (lost2(v)) return 1;
    if (putOff(v) && c1(v)) return 0;
    if (grewHelped(v) && welcome(v)) return berryDue(v) || !c1(v) ? 1 : 0;
    return grewHelped(v) ? 0 : grewAsked(v) ? 1 : 2;
});
/** As the bank was last seen; undefined before that. */
const bankCrystals = (v: PlanView) => v.bank('Crystal');
const bankHasNone: Cond = v => bankCrystals(v) === 0;
/** A crystal the bot was given is not in the pack, where the lever wants all four; which one the bank does not tell. */
const crystalGone = any(all(grewHelped, not(c1)), all(spoke, not(c2)), all(shamansDead, any(not(c3), not(c4))));
/**
 * What the quest gave or was made for it, and lies in the bank after a leg put off halfway: the scripts count it there and
 * give no second one, or it would be made again. The `sure` ones are looked for in a bank not seen yet; no walk is made for
 * the others until one is seen there. (The guam mixes are not looked for: they are made again.
 * The bank is remembered by name, and another potion has the ogre one's: it is asked for once.)
 */
const LEFT: { item: string; id?: number; count?: number; due: Cond; sure?: true }[] = [
    { item: 'Crystal', count: 4, due: crystalGone, sure: true },
    { item: 'Ogre tooth', due: all(grewAsked, not(grewHelped), '!Ogre tooth'), sure: true },
    { item: 'Magic ogre potion', due: all(explained, not(armed)), sure: true },
    { item: 'Potion', id: POTION, due: all(explained, not(brewed), did('left').none) },
    { item: 'Ground bat bones', due: all(not(brewed), '!Ground bat bones') },
    { item: BERRY, due: berryDue },
    { item: 'Finger nails', due: all(on, not(tribal), '!Finger nails') },
    { item: 'Toban key', due: all(ogAsked, not(ogHelped), '!Toban key', '!Gold') },
    { item: 'Gold', due: all(ogAsked, not(ogHelped), '!Gold') },
    ...(['Relic part 1', 'Relic part 2', 'Relic part 3'] as const).map(p => ({
        item: p,
        due: all(tribal, not(relicMade), `!${p}`),
    })),
    { item: 'Ogre relic', due: all(tribal, not(welcome), '!Ogre relic') },
    { item: 'Rock cake', due: all(not(cakeGiven), '!Rock cake') },
    { item: 'Skavid map', due: all(mapDue, '!Skavid map') },
    { item: 'Lit candle', due: all(cavesDue, not(lit)) },
    { item: NIGHTSHADE, count: 2, due: all(spoke, shadeShort) },
];
const leftBehind = (v: PlanView) => LEFT.filter(l => l.due(v) && v.bank(l.item) !== 0);
const worthAWalk: Cond = v => leftBehind(v).some(l => l.sure || v.bank(l.item) !== undefined);
const upToOne = (item: string): Withdraw[] => [{ item, count: 1, upTo: true }];
const KIT: [what: Withdraw[], lacks: Cond][] = [
    [[topUp('Coins', 100)], inv('Coins').lt(20)],
    [[topUp('Rope', 2)], v => v.inv('Rope') < ropes(v)],
    [one('Dragon bones'), all(not(tobanHelped), not(welcome), '!Dragon bones')],
    // The guard is paid once the words are learnt. Whether he was is not in the journal: after a restart he is asked before a
    // missing bar stops anything.
    [one('Gold bar'), all(not(spoke), not(gate1Paid), v => !fluent(v) || gate1Asked(v), '!Gold bar')],
    [
        upToOne('Gold bar'),
        all(not(spoke), not(gate1Paid), v => fluent(v) && !gate1Asked(v) && v.bank('Gold bar') !== 0, '!Gold bar'),
    ],
    [one('Death rune'), all(not(mapped), '!Death rune')],
    [one('Candle'), all(cavesDue, not(lit), '!Candle')],
    [one('Tinderbox'), all(cavesDue, not(lit), '!Tinderbox')],
    [one('Vial of water'), all(not(steeped), '!Vial of water')],
    [one('Guam leaf'), all(not(steeped), '!Guam leaf')],
    [one('Bat bones'), all(not(brewed), '!Bat bones', '!Ground bat bones')],
    [one('Pestle and mortar'), all(not(brewed), '!Ground bat bones', '!Pestle and mortar')],
    [[PICKAXE], all(not(c4), v => v.held(PICKAXE) === 0)],
    [one(SHIELD), all(not(all(c3, c4)), `!${SHIELD}`, not(worn(/^Dragonfire shield$/)))],
    [[WEAPON], all(not(grewHelped), not(welcome), v => v.held(WEAPON) === 0)],
];
/** What stays in the pack at a bank visit made on the way: all the quest gave or still uses. */
const KEEP = [
    'Coins',
    'Rope',
    'Dragon bones',
    'Gold bar',
    'Death rune',
    'Candle',
    'Lit candle',
    'Tinderbox',
    'Vial of water',
    'Guam leaf',
    'Bat bones',
    'Ground bat bones',
    'Pestle and mortar',
    BERRY,
    FISH,
    'Finger nails',
    'Toban key',
    'Gold',
    'Ogre tooth',
    'Relic part 1',
    'Relic part 2',
    'Relic part 3',
    'Ogre relic',
    'Rock cake',
    'Skavid map',
    'Crystal',
    'Unfinished potion',
    'Vial',
    'Potion',
    'Magic ogre potion',
    'Shaman robe',
    SHIELD,
    NIGHTSHADE,
    PICKAXE,
    WEAPON,
];
/** The most the quest ever wants of what a route may carry more of: the rest would fill the pack for good. */
const MOST: Record<string, number> = {
    [FISH]: 4,
    Rope: 3,
    'Dragon bones': 1,
    'Gold bar': 1,
    Candle: 1,
    'Lit candle': 1,
    Tinderbox: 1,
    'Vial of water': 1,
    'Guam leaf': 1,
    'Bat bones': 1,
    'Ground bat bones': 1,
    [BERRY]: 1,
    [NIGHTSHADE]: 2,
    'Pestle and mortar': 1,
};
const LIMITS = {
    keep: KEEP,
    most: MOST,
    own: {
        'Unfinished potion': [GUAM_POTION],
        Vial: [GUAM_BERRY],
        Potion: [POTION],
        Crystal: Object.values(crystalIds),
    },
};
const lacking = (v: PlanView) => KIT.flatMap(([what, lacks]) => (lacks(v) ? what : []));
/** Where the kit comes from, for whoever has to get it again. */
const FROM: Record<string, string> = {
    'Dragon bones': 'plan dragon-bones',
    'Gold bar': 'a gold ore smelted',
    'Death rune': 'bought or dropped',
    Candle: '3 gp, Candle Shop, Catherby',
    Tinderbox: '1 gp, any general store',
    'Vial of water': "Jatix's Herblore Shop, Taverley, and a tap",
    'Guam leaf': 'a herb of Herblore 3',
    'Bat bones': 'a bat',
    'Pestle and mortar': "4 gp, Jatix's Herblore Shop, Taverley",
    [SHIELD]: 'Duke Horacio, Lumbridge',
};
/** What the bank, once seen, cannot give either. */
const missing = (v: PlanView): string[] =>
    lacking(v).flatMap(w => {
        const name = 'item' in w && !w.upTo ? String(w.item) : '';
        return name && v.inv(name) + (v.bank(name) ?? 1) === 0 ? [`${name} (${FROM[name] ?? 'the route'})`] : [];
    });

// ---- who stands where ----
const wizard = who('Watchtower wizard', [2547, 3113, 3, 2]);
const og = who('Og', [2506, 3114, 2]);
const grew = who('Grew', [2512, 3084, 3]);
const toban = who('Toban', [2576, 3029, 3]);
/** From well outside the gate: a walk up to it opens it, and the guard speaks first. */
const guard2 = who('Ogre guard', [2509, 3063, 1]);
const guard3 = who('Ogre guard', [2504, 3012, 2]);
const guard1 = who('Ogre guard', [2549, 3031, 2]);
const cityGuard = who('City guard', [2541, 3032, 4]);

// ---- walks that no walker knows ----
/** To the wizards at the top: by the ladder once they let the bot up, before that by the wall. */
const toTop = (name: string, want: If): Step =>
    stage(
        want,
        up(`${name}-ladder`, [2545, 3112, 1, 0], [on, outside], { on: [2544, 3111] }),
        op(`${name}-wall`, 'Climbing rocks', 'Climb-up', [2548, 3121], [not(begun(ID)), outside], { on: [2548, 3119] }),
        up(`${name}-up`, [2549, 3113, 2, 1], midway, { on: [2549, 3111] }),
    );
const IN2 = [2503, 3062, 1] as const;
const OUT2 = [2505, 3062, 1] as const;
const gate2 = (name: string, spot: readonly [number, number, number], w: If): Step =>
    op(name, 'City gate', 'Open', spot, w, { skip: 6 });
/** One of the skavid caves: in by its entrance, its business, and out again. */
interface Cave {
    name: string;
    entrance: [number, number];
    from: [number, number];
    box: [number, number, number, number];
}
const CAVES = {
    scared: { name: 'scared', entrance: [2553, 3033], from: [2552, 3034], box: [2496, 2508, 9428, 9443] },
    nod: { name: 'nod', entrance: [2560, 3022], from: [2562, 3024], box: [2496, 2508, 9410, 9422] },
    cur: { name: 'cur', entrance: [2552, 3052], from: [2553, 3054], box: [2496, 2506, 9445, 9456] },
    ar: { name: 'ar', entrance: [2539, 3052], from: [2540, 3054], box: [2509, 2522, 9445, 9459] },
    ig: { name: 'ig', entrance: [2522, 3068], from: [2524, 3070], box: [2523, 2537, 9454, 9472] },
    mad: { name: 'mad', entrance: [2527, 3011], from: [2529, 3013], box: [2516, 2535, 9408, 9421] },
} satisfies Record<string, Cave>;
const within6 = (c: Cave) => inBox(...c.box);
/** `stay`: what it is still good for once inside, when that is more than what `due` goes in for. */
const cave = (c: Cave, { due, stay = due }: { due: If; stay?: If }, ...inside: Step[]): Step[] => {
    const want = toCond(due);
    return [
        stage([within6(c), toCond(stay)], ...inside),
        op(`${c.name}-out`, 'Cave exit', 'Leave', undefined, [within6(c)]),
        op(`${c.name}-in`, 'Cave entrance', 'Enter', [...c.from, 1, 0], [c === CAVES.mad ? inStrip : outside, want], {
            on: c.entrance,
        }),
    ];
};

/** Nightshade off its spawn tile and no other, up to what the quest still uses; a count is what is held after it. */
const shadesAt = (name: string, tile: { x: number; z: number }, when: Cond = () => true): Step[] =>
    [1, 2].map(count =>
        task(
            count === 1 ? name : `${name}-2`,
            pickup,
            {
                area: { ...tile, radius: 3 },
                items: [{ item: NIGHTSHADE, count, tiles: [tile] }],
                maxWaitTicks: 150,
            },
            [shadeShort, when, free.some, v => shade(v) === count - 1],
            { skip: 4 },
        ),
    );

// ---- the words of the skavids ----
const taught = any(
    spoke,
    did('scared').some,
    saidPage(/most common skavid words|studying the speech/),
    says(/taught a few words/),
);
const word = (step: string, reply: RegExp, line: RegExp): Cond =>
    any(spoke, did(step).some, saidPage(reply), says(line));
const nod = word('nod', /Gor nod!/, /'Gor nod' - 'Nod'/);
const cur = word('cur', /[Cc]ur tanath!/, /'Bidith tanath' - 'Cur'/);
const ar = word('ar', /Ar cur!/, /'Gor cur' - 'Ar'/);
const ig = word('ig', /Bidith ig!/, /'Cur bidith' - 'Ig'/);
const fluent = all(taught, nod, cur, ar, ig);
const skavid = (name: string, reply: string, want: Cond): Step =>
    talk(name, who('Skavid', undefined as never), want, { ch: [`^${reply}\\.$`] });
/** His word, or his crystal again, which he does not give while one lies in the bank. */
const madDue = any(not(spoke), all(not(c2), bankHasNone));
/** What the mad skavid wants to hear after what he last said. */
const REPLIES: [line: RegExp, reply: string][] = [
    [/Ar cur\.\.\./, '^Gor\\.$'],
    [/Bidith ig\.\.\./, '^Cur\\.$'],
    [/Cur tanath\.\.\./, '^Bidith\\.$'],
    [/Gor nod\.\.\./, '^Tanath\\.$'],
];
const madReply = (v: PlanView): string => {
    const pages = [...v.state.recentDialogs].toSorted((a, b) => b.tick - a.tick).map(d => d.text.join(' '));
    for (const p of pages) for (const [line, reply] of REPLIES) if (line.test(p)) return reply;
    return REPLIES[0]![1];
};

// ---- the relic of the three tribes, which opens gate 2 ----
const parts = ['Relic part 2', 'Relic part 1', 'Relic part 3'] as const;
type Part = (typeof parts)[number];
const relicAsked = did('relic-ask');
/** Held and not yet offered: he keeps one of each, and hands a second back. */
const toGive = (p: Part): Cond => all(p, did(`give-${p.slice(-1)}`).none);
const anyToGive = any(...parts.map(toGive));
/** He has no relic for the bot: the tribes' parts lost before he had them are asked for again, each once. */
const lost = (p: Part, again: string): Cond =>
    all(tribesDone, '!Ogre relic', relicAsked.some, `!${p}`, did(`give-${p.slice(-1)}`).none, did(again).none);
const lost1 = lost('Relic part 1', 'og-again');
const lost2 = lost('Relic part 2', 'grew-again');
const lost3 = lost('Relic part 3', 'toban-again');
const LOST_PART = [{ maybe: 'relic part you gave me' }, { maybe: 'do anything else for you' }];
const tribes: Step = stage(
    [tribal, not(welcome)],
    // --- Og: his gold is in Toban's chest
    stage(
        outside,
        talk('og', og, not(ogAsked), { ch: ['I seek entrance'] }),
        talk('og-key', og, [ogAsked, not(ogHelped), '!Toban key', '!Gold'], { ch: ['lost the key'] }),
        talk('og-gold', og, ['Gold', not(ogHelped)]),
        talk('og-again', og, lost1, { ch: LOST_PART }),
    ),
    // --- Toban's camp: the chest, the bones and Gorad, whom Grew must have asked about first
    stage(
        inCamp,
        talk('toban', toban, not(tobanAsked), { ch: ['I seek entrance', 'I could do something'] }),
        give('toban-bones', 'Toban', 'Dragon bones', [2576, 3029, 3], [tobanAsked, not(tobanHelped), 'Dragon bones']),
        talk('toban-again', toban, lost3, { ch: LOST_PART }),
        op('chest', 'Chest', 'Open', [2575, 3032, 1], ['Toban key', '!Gold'], { on: [2575, 3031] }),
        // He may be back before his tooth is in the pack, and cannot be fought with it held.
        task(
            'tooth',
            wait,
            { ticks: 10, inFight: true, handOver: true },
            [just('gorad'), did('gorad').some, '!Ogre tooth'],
            {
                until: v => v.inv('Ogre tooth') > 0,
                skip: 3,
            },
        ),
        fight(
            'gorad',
            'Gorad',
            [2576, 3024, 10],
            [grewAsked, not(grewHelped), '!Ogre tooth', v => !v.bank('Ogre tooth'), free.some],
            {
                retryUnhurt: 3,
                until: v => v.inv('Ogre tooth') > 0,
                p: {
                    skill: 'Strength',
                    allowMaxed: true,
                    kills: 1,
                    weapon: WEAPON,
                    prayers: [PROTECT, MIGHT],
                    flick: PROTECT,
                    food: [FISH],
                    foodless: true,
                    maxLevelGap: 60,
                },
            },
        ),
    ),
    // --- Grew's island
    stage(
        onIsland,
        talk('grew', grew, not(grewAsked), { ch: ["Don't eat me"] }),
        talk('grew-tooth', grew, [grewAsked, not(grewHelped), 'Ogre tooth', free.some]),
        talk('grew-again', grew, lost2, { ch: LOST_PART }),
    ),
    // --- the wizard joins them; Grew's first, for he gives no second one once the wizard has it
    toTop('relic', [tribesDone, '!Ogre relic', any(anyToGive, relicAsked.none), not(any(lost1, lost2, lost3))]),
    stage(
        upTop,
        ...parts.map(p => give(`give-${p.slice(-1)}`, 'Watchtower wizard', p, [2547, 3113, 3, 2], toGive(p))),
        talk('relic-ask', wizard, [tribesDone, not(anyToGive), '!Ogre relic', relicAsked.none], {
            ch: [{ maybe: 'lost the relic you gave me' }, { maybe: 'I have everything under control' }],
        }),
    ),
    // --- gate 2: the first talk ends down the hill whatever the bot holds
    stage(
        [outside, 'Ogre relic'],
        talk('gate2-first', guard2, not(gate2Asked), { p: { travels: true } }),
        // lands two tiles on, inside: no journey `travels` would see
        talk('relic-give', guard2, gate2Asked),
    ),
);
const toCamp: Cond = all(
    tribal,
    not(welcome),
    any(
        all(ogAsked, not(ogHelped), 'Toban key'),
        all(grewAsked, any(not(tobanHelped), all(not(grewHelped), '!Ogre tooth'))),
        lost3,
    ),
);
const toIsland: Cond = any(
    all(tribal, not(welcome), ogAsked, any(not(grewAsked), all('Ogre tooth', not(grewHelped), '!Gold'), lost2)),
    all(grewHelped, welcome, any(all(berryDue, not(putOff)), not(c1))),
);

/** The four tiles of Grew's island the map lays a berry on; taken only once one is proven the map's (lib/spawn-proof.ts). */
const BERRIES = [
    { x: 2510, z: 3090 },
    { x: 2512, z: 3080 },
    { x: 2516, z: 3086 },
    { x: 2517, z: 3082 },
];

/** The blue dragons and greater demons of the enclave do not stop: the round goes on under them, behind shield and prayer. */
const UNDER_FIRE = { escape: true, handOver: true };
const guarded = (where: string): Step[] => [
    task(`protect${where}`, prayer, { on: [PROTECT] }, not(praying(PROTECT)), { skip: 4 }),
    wear(`shield${where}`, [SHIELD], SHIELD, { skip: 2 }),
];
const ROBE = 'Shaman robe';
/** Where the shamans stand, in the shortest round from the way in to the rock. */
const SHAMANS = [
    [2582, 9437],
    [2592, 9436],
    [2606, 9438],
    [2607, 9451],
    [2599, 9461],
    [2577, 9451],
] as const;

export default questSteps(ID, {
    name: 'watchtower',
    description:
        "Watchtower: fingernails, Og's gold, Gorad's tooth and Toban's bones for the relic, the rock cake and the jump to the riddle, five skavids, the ogre potion, six shamans, the Rock of Dalgroth and the lever.",
    requires: {
        ...levelAtLeast('agility', 25),
        ...levelAtLeast('mining', 40),
        ...levelAtLeast('herblore', 14),
        ...levelAtLeast('magic', 14),
        ...levelAtLeast('thieving', 15),
        ...levelAtLeast('prayer', 43),
    },
    bankNeeds: [
        { item: 'Coins', count: 100 },
        { item: 'Rope', count: 2 },
        ...['Dragon bones', 'Gold bar', 'Death rune', 'Candle', 'Tinderbox', 'Vial of water', 'Guam leaf'].map(
            item => ({
                item,
            }),
        ),
        { item: 'Bat bones' },
        { item: 'Pestle and mortar' },
        { item: PICKAXE },
        { item: SHIELD },
        { item: WEAPON },
        { item: FISH, count: 4 },
        // Spares, cheap in a shop: after a death the second kit is short of what the route has to earn again only.
        ...['Candle', 'Tinderbox', 'Pestle and mortar'].map(item => ({ item, count: 2, optional: true })),
        { item: 'Rope', count: 3, optional: true },
    ],
    // Begun, `kit` asks only for what the quest still takes.
    needsUnless: begun(ID),
    lacks: v => (outside(v) && worthAWalk(v) === false ? missing(v) : []),
    healAtBank: healsAfterDeath([fishLeft(10, 3)]),
    fails: { retry: 4 },
    maxIdlePhases: 14,
    flags: {
        tribal,
        ogAsked,
        ogHelped,
        grewAsked,
        grewHelped,
        tobanAsked,
        tobanHelped,
        gold: 'Gold',
        tooth: 'Ogre tooth',
        relic: relicMade,
        welcome,
        cakeAsked,
        cakeGiven,
        mapped,
        taught,
        nod,
        cur,
        ar,
        ig,
        berry: BERRY,
        shade: NIGHTSHADE,
        gate1Asked,
        gate1Paid,
        spoke,
        fed,
        explained,
        steeped,
        berried,
        brewed,
        enchanted,
        shamansDead,
        rock: c4,
        allGiven,
    },
    steps: [
        // The lever moves the bot to the mended tower; the quest is done some ticks later.
        task('reward', wait, { ticks: 30, handOver: true }, did('lever').some, { until: finished(ID), skip: 2 }),
        raw(toHeal),
        readJournal(ID, 'start'),
        // First, for the kit asks for a second one of what lies there.
        bank(
            'left',
            BANK,
            v =>
                kitVisit(
                    v,
                    LIMITS,
                    leftBehind(v).map(({ item, id, count = 1 }) => ({
                        item,
                        count,
                        upTo: true,
                        ...(id !== undefined && { ids: [id] }),
                    })),
                ),
            [outside, did('left').lt(6), worthAWalk],
        ),
        bank(
            'kit',
            BANK,
            v => kitVisit(v, LIMITS, [...lacking(v), ...(v.inv(FISH) < 3 ? [topUp(FISH, MOST[FISH]!)] : [])]),
            [outside, did('kit').lt(5), any(v => lacking(v).length > 0, free.lt(2))],
        ),
        stage(
            ground,
            mix('light', 'Tinderbox', 'Candle', 'Lit candle', [not(lit), 'Tinderbox', 'Candle']),
            mix('grind', 'Pestle and mortar', 'Bat bones', 'Ground bat bones', [
                'Pestle and mortar',
                'Bat bones',
                not(brewed),
            ]),
            wieldBest('wield', WEAPON, not(welcome)),
        ),

        // ---- the wizards ----
        toTop('start', not(begun(ID))),
        talk('start', wizard, [not(begun(ID)), upTop], {
            ch: ["What's the matter", 'So how come the spell', 'Can I be of help'],
        }),
        op('nails', 'Bush', 'Search', [2544, 3133, 1], [on, not(tribal), '!Finger nails', outside], {
            on: [2544, 3134],
        }),
        toTop('nails', [on, not(tribal), 'Finger nails']),
        talk('nails-give', wizard, [on, not(tribal), 'Finger nails', upTop], {
            ch: ['What do you suggest', 'So what do I do'],
        }),
        // The potion, mixed before the wizard's eyes: it is explained first, or nothing mixes.
        stage(
            upTop,
            talk('explain', wizard, [fed, not(explained)]),
            stage(
                [explained, not(armed)],
                mix('steep', 'Guam leaf', 'Vial of water', 'Unfinished potion', [not(steeped), mixable]),
                mix('berry-mix', BERRY, { id: GUAM_POTION, name: 'Unfinished potion' }, undefined, [
                    heldId(GUAM_POTION),
                    BERRY,
                ]),
                mix('bones-mix', 'Ground bat bones', { id: GUAM_BERRY, name: 'Vial' }, undefined, [
                    heldId(GUAM_BERRY),
                    'Ground bat bones',
                ]),
                // Used on him: once he has enchanted one, he takes a second in no other way.
                give(
                    'enchant',
                    'Watchtower wizard',
                    { id: POTION, name: 'Potion' },
                    [2547, 3113, 3, 2],
                    heldId(POTION),
                ),
            ),
            talk('crystals', wizard, [shamansDead, c1, c2, c3, c4, not(allGiven)]),
            op('lever', 'Lever', 'Pull', [2543, 3114, 1, 2], [allGiven, c1, c2, c3, c4], { on: [2543, 3115] }),
        ),

        tribes,

        // ---- the island, for Grew and for a berry ----
        stage(
            onIsland,
            talk('crystal1', grew, [grewHelped, not(c1), free.some], { ch: ['lost the crystal you gave me'] }),
            task(
                'berry',
                pickup,
                {
                    area: { x: 2513, z: 3085, radius: 7 },
                    items: [{ item: BERRY, tiles: BERRIES }],
                    maxWaitTicks: PROVEN_TICKS + 40, // a berry that lies there already is watched for PROVEN_TICKS first
                },
                [grewHelped, berryDue, not(putOff), free.some],
                { retry: 12 },
            ),
            op('island-out', 'Ropeswing', 'Swing-on', [2511, 3089, 1], undefined, { on: [2511, 3090] }),
        ),
        use('island-in', 'Rope', 'Branch', [2499, 3087, 2], [outside, toIsland, 'Rope'], { on: [2499, 3087] }),
        // Also the way out of a fight a restart began in, where the journal does not open: it is read below.
        task(
            'camp-out',
            interact,
            {
                target: 'loc',
                name: '^Ladder$',
                option: '^Climb-down$',
                at: { x: 2575, z: 3030, tolerance: 1 },
                ...UNDER_FIRE,
            },
            inCamp,
            { retry: 6 },
        ),
        op('camp-in', 'Cave entrance', 'Enter', [2499, 2990, 2, 0], [outside, toCamp], { on: [2499, 2989] }),

        // ---- the city: a cake for the guard of the battlement, the jump, the riddle ----
        stage(
            [inCity, mapDue, fitForRiddle],
            // From the north the counter hides the theft from the Ogre trader behind it, who strikes at a thief he sees.
            op('cake', 'Counter', 'Steal-From', [2506, 3024, 0], [not(cakeGiven), '!Rock cake'], { on: [2506, 3023] }),
            talk('battlement-ask', guard3, [not(cakeGiven), not(cakeAsked)], { ch: ['But I am a friend'] }),
            talk('battlement-cake', guard3, [not(cakeGiven), cakeAsked, 'Rock cake']),
            op('battlement-over', 'Battlement', 'Climb-over', [2506, 3012, 1], cakeGiven),
        ),
        op('jump', 'Rock', 'Jump-From', [2530, 3025, 1], [inPen, mapDue, fitForRiddle], { ch: ["Okay, I'll pay it"] }),
        give('riddle', 'City guard', 'Death rune', [2541, 3032, 4], [onDeck, not(mapped), 'Death rune']),
        talk('map-again', cityGuard, [onDeck, mapped, mapDue], { ch: ['lost the map'] }),
        op('jump-back', 'Rock', 'Jump-From', [2531, 3030, 1], onDeck),
        op('battlement-back', 'Battlement', 'Climb-over', [2508, 3012, 1], inPen),

        // ---- the skavids ----
        ...cave(
            CAVES.scared,
            { due: [mapped, not(taught), canEnter] },
            talk('scared', who('Scared skavid', [2501, 9434, 3]), undefined, { ch: ["I'm not going to hurt you"] }),
        ),
        ...cave(CAVES.nod, { due: [taught, not(nod), canEnter] }, skavid('nod', 'Nod', not(nod))),
        ...cave(CAVES.cur, { due: [taught, not(cur), canEnter] }, skavid('cur', 'Cur', not(cur))),
        ...cave(CAVES.ar, { due: [taught, not(ar), canEnter] }, skavid('ar', 'Ar', not(ar))),
        // One Nightshade here and one with the mad skavid; both here when his cave is behind the bot.
        ...cave(
            CAVES.ig,
            {
                due: [taught, canEnter, any(not(ig), all(shadeShort, spoke))],
                stay: any(not(ig), all(shadeShort, any(shade.none, spoke))),
            },
            skavid('ig', 'Ig', not(ig)),
            ...shadesAt('shade-ig', { x: 2530, z: 9462 }, any(shade.none, spoke)),
        ),
        ...cave(
            CAVES.mad,
            { due: [fluent, canEnter, madDue], stay: any(madDue, shadeShort) },
            talk('mad-again', who('Mad skavid', [2523, 9412, 3]), [spoke, not(c2), bankHasNone, free.some], {
                ch: ["I've lost it"],
            }),
            raw(c =>
                phase(talkTask, v => ({ continue: true, choices: [madReply(v)] }), {
                    name: 'mad-reply',
                    when: v => c.stage.every(s => s(v)) && not(spoke)(v) && dialogOpen(v),
                    onFail: 'continue',
                    maxFails: 6,
                }),
            ),
            task(
                'mad',
                interact,
                { target: 'npc', name: '^Mad skavid$', option: '^Talk-to$', at: { x: 2523, z: 9412, tolerance: 3 } },
                [not(spoke), free.some],
                { skip: 6, until: dialogOpen },
            ),
            ...shadesAt('shade-mad', { x: 2528, z: 9415 }),
        ),
        // Gate 1 is for the mad skavid's cave alone.
        stage(
            [outside, fluent, madDue, canEnter],
            talk('gate1-first', guard1, [not(gate1Asked), not(gate1Paid)]),
            talk('gate1-pay', guard1, [gate1Asked, not(gate1Paid), 'Gold bar']),
            op('gate1-in', 'City gate', 'Open', [2549, 3029, 1], gate1Paid, { skip: 6 }),
        ),
        op('gate1-out', 'City gate', 'Open', [2549, 3027, 1], inStrip, { skip: 6 }),

        // ---- the enclave: once to see the shamans, once with the potion ----
        stage(
            [inCity, spoke, NIGHTSHADE, free.some, any(not(fed), all(armed, not(all(c3, c4))))],
            ...guarded(''),
            give('feed', 'Enclave guard', NIGHTSHADE, [2507, 3038, 3]),
        ),
        stage(
            inEnclave,
            ...guarded('-inside'),
            stage(
                ['Magic ogre potion', not(shamansDead)],
                // Six kills count, of whichever shamans; round again for the ones another player had just killed.
                ...[0, 1, 2, 3].flatMap(round =>
                    SHAMANS.map(([x, z], i) =>
                        task(
                            `shaman-${i + 1}${'abc'[round - 1] ?? ''}`,
                            interact,
                            {
                                target: 'npc',
                                name: '^Ogre shaman$',
                                use: { item: '^Magic ogre potion$' },
                                at: { x, z, tolerance: 5 },
                                ...UNDER_FIRE,
                            },
                            ran(`shaman-${i + 1}${'abc'[round - 1] ?? ''}`).none,
                            { skip: 2 },
                        ),
                    ),
                ),
            ),
            // The shamans' crystal was lost: a robe of theirs has another, once all six are gone and the bank has none.
            stage(
                [shamansDead, not(c3), bankHasNone, free.some],
                task(
                    'robe',
                    pickup,
                    {
                        area: { x: 2617, z: 9437, radius: 3 },
                        items: [{ item: ROBE, tiles: [{ x: 2617, z: 9437 }] }],
                        maxWaitTicks: 150,
                        ignoreAttackers: true,
                    },
                    [`!${ROBE}`, free.ge(2)],
                    { skip: 4 },
                ),
                useItem('robe-search', ROBE, 'Search', ROBE, { escape: true, skip: 4 }),
            ),
            task(
                'rock',
                interact,
                {
                    target: 'loc',
                    name: '^Rock of Dalgroth$',
                    option: '^Mine$',
                    at: { x: 2590, z: 9451, tolerance: 2 },
                    ...UNDER_FIRE,
                },
                [shamansDead, not(c4), not(saidPage(/already have this crystal in the bank/)), free.some],
                { skip: 6 },
            ),
            task(
                'enclave-out',
                interact,
                {
                    target: 'loc',
                    name: '^Cave entrance$',
                    option: '^Enter$',
                    at: { x: 2598, z: 9466, tolerance: 2 },
                    tile: { x: 2598, z: 9468 },
                    ...UNDER_FIRE,
                },
                undefined,
                { retry: 6 },
            ),
        ),
        task('protect-off', prayer, { off: [PROTECT] }, [praying(PROTECT), outside], { skip: 2 }),

        // ---- between them ----
        toTop('explain', [fed, not(explained)]),
        toTop('enchant', [explained, not(armed), mixable]),
        toTop('crystals', [shamansDead, c1, c2, c3, c4]),
        down('tower-down', [2549, 3113, 2, 2], upTop),
        down('tower-out', [2544, 3113, 2, 1], midway),
        gate2('gate2-in', OUT2, [
            outside,
            welcome,
            any(all(mapDue, fitForRiddle), all(spoke, c2, NIGHTSHADE, any(not(fed), all(armed, not(all(c3, c4)))))),
        ]),
        gate2('gate2-out', IN2, inCity),
        go('back', [2546, 3065], [caves, not(any(...Object.values(CAVES).map(within6)))], { skip: 2 }),
    ],
});
