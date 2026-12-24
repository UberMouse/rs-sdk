// The Grand Tree (server/content/scripts/quests/quest_grandtree, areas/area_gnome, quest id grandtree, varp grandtree 0-160),
// start to done, from the quest tab, held items, position, nearby locs and the dialog history.
// Stages (grandtree): 0 none; 10 started (King Narnode: bark sample + translation book); 20 Hazelmere took the bark (scroll);
// 30 the King was told the translation; 40 Glough told; 50 King allowed the prisoner talk; 60 Charlie talked to; 70 Glough's
// journal found (cupboard, Glough's house level 1); 80 Glough had me jailed, the King freed me (glider pilot);
// 90 foreman gave the lumber order (Karamja); 100 Charlie named Anita; 110 invasion plans (key on Glough's chest);
// 120 King gave the twigs; 130 twigs on the pillars (trapdoor opens); 140 Black demon dead; 150 searching the roots; 160 done.
// The quest tab shows only none/started/done, so stages ride on held items, dialog markers and, after a restart, the
// quest journal (see the predicates).
// Needs: melee able to kill the Black demon (level 172: Att/Str/Def 80, rune set), swordfish, 3000 coins (the ship, Femi's fee
// if the boxes were declined), Agility 25 (the climb-tree in Glough's house).
import { CUSTOMS_ANSWERS } from '@conductor/lib/customs';
import { levelAtLeast } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import type { ChoiceSpec } from '@conductor/lib/spot';
import { healsAfterDeath, toHeal } from '@conductor/plans/lib/after-death';
import { at, type Who } from '@conductor/plans/lib/phases';
import { betweenPages } from '@conductor/plans/lib/quest-moves';
import {
    lastDone,
    all,
    any,
    type Banked,
    total,
    inBankInstead,
    takeBanked,
    bank,
    begun,
    type Cond,
    cont,
    dialogOpen,
    did,
    drop,
    fight,
    finished,
    floor,
    go,
    heard,
    type If,
    inBox,
    inv,
    not,
    type O,
    op,
    posX,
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
    up,
    use,
    wear,
    within,
    worn,
    written,
} from '@conductor/plans/lib/quest-steps';
import { free, prayerPoints, seesLoc } from '@conductor/plans/lib/quest-facts';
import { idCount, lvl, near, nearNpc } from '@conductor/plans/lib/view';
import interact from '@conductor/tasks/interact';

const ID = 'grandtree';
// The Black demon is fought geared: a weapon worn and this set put on, fetched from the bank when the account keeps
// its gear banked between jobs.
const GEAR = ['Adamant longsword', 'Mithril platebody', 'Mithril platelegs'] as const;
const [WEAPON, ARMOUR_BODY, ARMOUR_LEGS] = GEAR;
// The food the demon fight starts with (the bank phase fails the plan when the bank holds fewer); the fight itself
// carries on with any food left.
const MIN_FOOD = 10;
const BANK = place('bank:grand-tree-bank').area(4);
const BODY = /platebody|chainbody|body|hauberk|top$/i;
const LEGS = /platelegs|plateskirt|legs|skirt|chaps/i;
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const TWIGS = { T: 789, U: 790, Z: 791, O: 792 };

const on = started(ID);
const done = finished(ID);
const fresh = not(begun(ID));
/** The spirit trees carry whoever finished Tree Gnome Village past the gate and its guard. */
const treeFriend = finished('tree');
const level = tally(lvl);
const bark = inv('Bark sample');
const scroll = inv("Hazelmere's scroll");
const journal = inv("Glough's journal");
const order = inv('Lumber order');
const key = inv("Glough's key");
const plans = inv('Invasion plans');
const rock = inv('Daconia rock');
const twigs = tally(v => Object.values(TWIGS).reduce((n, id) => n + idCount(v, id), 0));

// What the demon needs: a weapon, a body and legs of any metal (the account's own, else the GEAR set from the bank),
// each worn, or carried when it is a GEAR piece (only those have a wear phase), and food.
const armed = worn(/sword|scimitar|whip|mace|dagger|battleaxe/i);
const hasGear = [any(armed, WEAPON), any(worn(BODY), ARMOUR_BODY), any(worn(LEGS), ARMOUR_LEGS)];
const hasFood = inv('Swordfish').ge(MIN_FOOD);
// Its every attack is melee: with the prayer flicked, a weapon is all the fight asks for.
const PROTECT = 'Protect from Melee';
const canPray: Cond = v => (v.state.skills.find(x => x.name === 'Prayer')?.baseLevel ?? 0) >= 43;
const prays = all(canPray, prayerPoints.ge(10));
const geared = any(all(armed, prays), all(...hasGear, hasFood));
// What the fight starts on: weapon, body and legs worn, and some food to eat.
const readyToFight = all(armed, any(prays, all(worn(BODY), worn(LEGS), 'Swordfish')));

/** The Glough cutscene (its first page, then the Black demon spawns some 40 ticks on) is still running. */
const cutscene: Cond = v => {
    const t = Math.max(
        -1,
        ...v.state.recentDialogs.filter(d => d.text.some(x => /headache/i.test(x))).map(d => d.tick),
    );
    return t >= 0 && v.state.tick - t < 80;
};

// Dialog markers (stage reached), each words the game says only once that stage is passed, or the journal's word for it.
// Matched on the whole page: a line may wrap within them.
const says = (re: RegExp) => written(ID, re);
/** Stage 10, 20: the King gives the bark again; what Hazelmere said is known without his scroll. */
const barkDue = says(/translate what he says using the translation book/);
const messageDue = says(/need to give the message to King Narnode/);
const m30 = any(saidPage(/chief tree guardian/i), says(/Daconia rocks are killing the Grand tree/));
const m40 = any(saidPage(/take care of this/i), says(/he blames it on humans/));
const m50 = any(saidPage(/top level/i), says(/I can speak to Charlie|I found Charlie/));
const m60 = any(saidPage(/better search/i), says(/agreed to search Glough's house/));
const m70 = says(/found Glough's journal in/);
// The History keeps only the last ~20 pages, so a second line stands in once Glough's default talk has pushed the first out.
const m80 = any(
    saidPage(/glider pilot|I'm sorry again|shouldn't be here human/i),
    says(/prison but the King freed me/),
);
/** The foreman's order was had, or what came after it. */
const m90 = any(order.some, key.some, plans.some, says(/an invoice that the foreman had/));
const m100 = any(saidPage(/chest keys|toad swamp/i), says(/suggested I ask Anita|I asked Anita/));
const m110 = any(saidPage(/odd twigs|not proof/i), says(/isn't convinced but gave me/));
const m130 = any(
    heard(/grinding|pulley/i),
    says(/used the twigs to open a trap door/),
    did('trapdoor').some,
    ran('demon').some,
);
const demonDead = says(/I defeated the Black Demon/);
const m150 = any(saidPage(/help us search|more Daconia/i), says(/has seen the light/));
const demonSpawned = saidPage(/set a demon on me/i);
/**
 * The King below hears of the demon and knows of none: it was gone (17 tiles off, or its 1,000 ticks) before it died, and
 * comes again to whoever comes down the trapdoor.
 */
const demonLives: Cond = v => saidPage(/no time for make believe/i)(v) && v.timesDone('king-below') >= v.runs('demon');
const demonNear: Cond = v => nearNpc(v, /^black demon$/i);

// Places.
const inStronghold = all(inBox(2380, 2500, 3390, 3540), level.le(3));
const inDungeon = all(posZ.ge(9800), posX.ge(2400), posX.le(2560));
const onKaramja = inBox(2760, 3100, 2900, 3260);
const inYard = inBox(2945, 3010, 3005, 3075);
// The King below the tree and the foreman in his office go on with the talk: there the bot has followed them.
const kfollow = any(saidPage(/not here, follow me/i), inDungeon);
const ffollow = any(
    saidPage(/my office/i),
    all(inBox(2948, 2962, 3018, 3035), v => nearNpc(v, /^foreman$/i)),
);
// The Stronghold ground south of the Grand Tree's doors (inside the entrance fence, outside the tree).
const SQUARE = { x: 2465, z: 3489 };
/** Inside the Grand Tree: its ground floor, or a floor above it. */
const inTree = any(inBox(2458, 2473, 3492, 3503, 0), all(inBox(2437, 2494, 3478, 3512), level.ge(1), level.le(3)));
const onSquare = inBox(2380, 2500, 3390, 3491, 0);

type Place = { x: number; z: number; level?: number };
const KING = { x: 2465, z: 3495 };
const KING_DEEP = { x: 2464, z: 9896 };
const GLOUGH = { x: 2479, z: 3463, level: 1 };
const CHARLIE = { x: 2467, z: 3496, level: 3 };
const ANITA = { x: 2392, z: 3514, level: 1 };
const HAZELMERE = { x: 2679, z: 3086, level: 1 };
const PILOT = { x: 2466, z: 3500, level: 3 };
const CUPBOARD = { x: 2477, z: 3465, level: 1 };
const CHEST = { x: 2482, z: 3463, level: 1 };
const TREE = { x: 2483, z: 3465, level: 1 };
const cupboardShut = all(
    seesLoc('Cupboard', { at: [2476, 3465], offers: 'Open' }),
    not(seesLoc('Cupboard', { at: [2476, 3465], offers: 'Search' })),
);
const PILLARS = { x: 2486, z: 3466, level: 2 };
const TRAPDOOR = { x: 2487, z: 3465, level: 2 };
const GATE = { x: 2943, z: 3042 };
const FOREMAN = { x: 2990, z: 3048 };
const BRIMHAVEN = { x: 2772, z: 3229 };
const FEMI = { x: 2459, z: 3378 };
const atSpot = (s: Place, r: number) => within(s.x, s.z, r, s.level ?? 0);

/** What a visit does at its spot: the step for that name; `o` carries the condition (standing there) and fails. */
type Act = (name: string, o: O) => Step;
/**
 * An act at a spot, and the travel there when the bot is not near it: the walk of talk and interact does not clear
 * Femi's boxes at the entrance gate (its dialog guard is off) and mis-plans the Grand Tree's scripted doors, so the
 * `travel` task brings the bot to the spot and the act is the one step done where it stands. `skip` replaces the
 * act's 3 failures.
 */
const visit = (name: string, spot: Place, r: number, want: If, act: Act, skip?: number) => {
    const here = atSpot(spot, r);
    const tree = spot === KING || spot === CHARLIE || spot === PILOT;
    const nearSquare = within(SQUARE.x, SQUARE.z, 2);
    return stage(
        want,
        act(name, skip ? { if: here, skip } : { if: here, retry: 3 }),
        ...(tree
            ? [
                  // The walker counts the tree's inside as outside the fence and leaves by the entrance gate, which the
                  // guard forbids at stage 90 (actions/walk.ts leaveGnomeStronghold): walk to the square, open the door.
                  // Not from outside: the spirit tree sets the bot down inside the fence, and a walk to the King goes on
                  // through the door, where one to the square leaves by the gate and comes back (275 ticks against 191).
                  op(`${name}-door`, 'Tree Door', 'Open', undefined, [not(here), onSquare, nearSquare], { skip: 6 }),
                  go(
                      `${name}-square`,
                      { ...SQUARE, level: 0 },
                      [not(here), inStronghold, not(inTree), not(nearSquare), not(inDungeon)],
                      {
                          retry: 3,
                          tol: 1,
                          p: { minFood: 0 },
                      },
                  ),
              ]
            : []),
        go(
            `${name}-go`,
            { ...spot, level: spot.level ?? 0 },
            [not(here), ...(tree ? [any(inTree, not(inStronghold))] : []), ...(spot.z > 9000 ? [] : [not(inDungeon)])],
            { retry: 3, tol: 2, p: { minFood: 0, flee: spot === BRIMHAVEN } },
        ),
    );
};

/** A visit that talks to the NPC `npc` (`where`: the spot to stand at), picking `ch`. */
const talksTo =
    (npc: string, ch: ChoiceSpec[] = [], p?: { travels: boolean }, where?: Who['at']): Act =>
    (name, o) =>
        talk(name, { npc: `^${npc}$`, ...(where ? { at: where } : {}) }, { ...o, ch, ...(p ? { p } : {}) });
const king = (ch?: string[], where?: Who['at']) => talksTo('King Narnode Shareen', ch, undefined, where);
/** A visit that sends `option` to the loc `loc`. */
const opsLoc =
    (loc: string, option: string, extra?: { on?: [number, number, number]; ch?: string[]; expect?: string }): Act =>
    (name, o) =>
        op(name, loc, option, undefined, { ...o, ...extra });
// Charlie sits behind the cell door: the client cannot route to him, the approach op reaches him from the landing.
const charlieTalk: Act = (name, o) =>
    task(
        name,
        interact,
        {
            target: 'npc',
            name: '^Charlie$',
            option: '^Talk-to$',
            unreachable: true,
            at: at(CHARLIE.x, CHARLIE.z, 2, CHARLIE.level),
        },
        o,
    );

// The fifteen roots of the Grand Tree cave (loc 'Root'), in the order with the shortest expected search (the rock is
// under any of them alike), each phase starting where the last ended.
const pairs = (flat: number[]) => flat.flatMap((n, i) => (i % 2 ? [] : [[n, flat[i + 1]!] as [number, number]]));
const ROOTS = pairs([
    2467, 9896, 2473, 9897, 2468, 9890, 2465, 9891, 2456, 9886, 2452, 9893, 2444, 9893, 2439, 9881, 2443, 9878, 2457,
    9881, 2455, 9874, 2467, 9872, 2485, 9885, 2490, 9889, 2481, 9904,
]);
const RING = pairs([2493, 9865, 2490, 9865, 2487, 9865, 2487, 9862, 2490, 9862, 2493, 9862]);
const nearTile =
    (t: readonly [number, number] | undefined, r: number, dz = 0): Cond =>
    v =>
        !!t && near(v, t[0], t[1] + dz, r);
const roots = ROOTS.map((root, i) => {
    const [x, z] = root;
    return op(
        `root-${i + 1}`,
        'Root',
        'Search',
        [x, z - 1, 2],
        i === 0
            ? v => !ROOTS.some(r => nearTile(r, 2, -1)(v)) || nearTile(ROOTS.at(-1), 2, -1)(v)
            : all(not(nearTile(root, 2, -1)), nearTile(ROOTS[i - 1], 3, -1)),
        { on: [x, z], expect: 'find|found|nothing', skip: 20 },
    );
});
const ring = RING.map(([x, z], k) =>
    go(
        `wait-${k}`,
        { x, z, level: 0 },
        all(not(demonNear), cutscene, any(ran('demon').none, demonLives), not(dialogOpen), v =>
            RING.some(r => nearTile(r, 1)(v)) ? nearTile(RING.at(k - 1), 1)(v) : k === 0,
        ),
        { skip: 12, tol: 1, p: { minFood: 0 } },
    ),
);

/** Every root was searched, and none had the rock: it lies in the bank. */
const rootsBare = total(...ROOTS.map((_, i) => did(`root-${i + 1}`))).ge(ROOTS.length);
const plansDue = all(m100, not(m110), not(m130), plans.none);
const PIECES: Banked[] = [
    ["Glough's key", all(plansDue, key.none), did('anita').some],
    ['Invasion plans', plansDue, did('chest').some],
    ['Twigs', all(m110, not(m130), twigs.none), did('king-twigs').some, 4],
    ['Daconia rock', all(m150, rock.none), rootsBare],
];

const dropOne = (name: string, item: string, want: If) => drop(name, [{ item, count: 1 }], want);

export default questSteps(ID, {
    name: 'grand-tree',
    description:
        'The Grand Tree: King Narnode, Hazelmere, translation, Glough, Charlie, journal, Karamja foreman, Anita key, chest plans, twigs on the pillars, Black demon, Daconia rock.',
    requires: {
        // The demon gear (Adamant longsword, Mithril armour) and the climb-tree in Glough's house.
        ...levelAtLeast('attack', 30),
        ...levelAtLeast('defence', 20),
        ...levelAtLeast('agility', 25),
    },
    // A weapon worn and Prayer 43 are enough for the demon; without them the bank phases before the chest name what is missing.
    // The ship's fare; a bank without it is no end, for past the ship none is needed. `fare` asks for it before the glider.
    bankNeeds: [{ item: 'Coins', count: 30, optional: true }],
    healAtBank: healsAfterDeath([{ item: 'Swordfish', count: MIN_FOOD }]),
    fails: { retry: 3 },
    until: all(done, not(inDungeon)),
    steps: [
        // Done below ground: the roots' ladder leads back up. It is not in the walker's connector index: put in, it would drag in three one-way ladder rows at (2492, 9864) on levels 1-3 and have no way back to list.
        up('exit-roots', [2463, 9897, 1, 0], [done, inDungeon], { skip: 3 }),
        // The ship fares and Femi's fee, from the bank (an Iron Man keeps its coins there between jobs).
        // The King hands over 4 odd twigs: the pack must have room, so a fresh start banks everything but the coins.
        bank('start-bank', BANK, { keep: ['Coins'], take: [{ item: 'Coins', count: 3000, upTo: true }] }, [
            did('start-bank').none,
            fresh,
            not(onKaramja),
            // Six slots (the bark, the book, four twigs) and the ship's fare, with Femi's fee where she is needed: no trip.
            any(free.lt(6), inv('Coins').lt(30), all(not(treeFriend), inv('Coins').lt(1030))),
        ]),
        raw(toHeal),
        readJournal(ID, 'king-start'),
        // Open dialogs with no choice to make (conversations that close and reopen mid-script).
        cont('continue', [not(done), dialogOpen, v => v.state.dialog.options.length <= 1], { skip: 12 }),
        stage(
            on,
            // Spent quest items go, so the King has the four free slots for the twigs.
            stage(
                [free.lt(4), any(order.some, key.some)],
                dropOne('drop-journal', "Glough's journal", journal.some),
                dropOne('drop-scroll', "Hazelmere's scroll", scroll.some),
                dropOne('drop-book', 'Translation book', 'Translation book'),
                dropOne('drop-order', 'Lumber order', [order.some, key.some]),
            ),
            up('roots-bare', [2463, 9897, 1, 0], [inDungeon, inBankInstead([PIECES.at(-1)!])], { skip: 3 }),
            bank(
                'banked-pieces',
                BANK,
                v => ({ take: takeBanked(PIECES, v) }),
                [not(inDungeon), not(onKaramja), did('banked-pieces').lt(3), inBankInstead(PIECES)],
                { retry: 2 },
            ),
            // --- stage 150: the rock to the King ---
            visit('finish', KING_DEEP, 6, [rock.some, inDungeon], king()),
            visit('finish-above', KING, 5, [rock.some, not(inDungeon)], king()),
            stage(
                [inDungeon, rock.none],
                stage(
                    not(m150),
                    // The King's talk closes while the guard walks up (6 ticks, longer than a talk waits): continue when it reopens.
                    cont('king-below-wait', [demonSpawned, dialogOpen], { skip: 12 }),
                    // ...and the gaps between its pages, with the dialog closed (the guard walks up): wait for the next page.
                    betweenPages('king-below-gap', 20, [demonSpawned, not(dialogOpen)]),
                    // While the scene runs on (Glough's pages, then the demon spawns; the King's guard walks up), walk a ring of tiles so
                    // the plan sees a changing world, not a stall.
                    ring,
                ),
                stage(m150, roots),
                // --- stage 140: the King below, after the demon ---
                visit(
                    'king-below',
                    KING_DEEP,
                    6,
                    [
                        // The killed demon lies there for some ticks: neither fought again nor waited for (58 ticks).
                        any(not(demonNear), lastDone('demon')),
                        not(m150),
                        not(demonLives),
                        not(demonSpawned),
                        // The demon fought, or its cutscene seen: the dialog history alone rolls over (the fight's level-ups).
                        any(ran('demon').some, demonDead, all(saidPage(/headache/i), not(cutscene))),
                    ],
                    king([], at(2467, 9899)),
                    6,
                ),
            ),
            // Logged out in the demon's cave: the scene is over and the demon gone, and only the trapdoor brings them back.
            up(
                'demon-again',
                [2463, 9897, 1, 0],
                [
                    inDungeon,
                    m130,
                    not(demonDead),
                    not(demonNear),
                    any(all(ran('demon').none, not(saidPage(/headache/i))), all(demonLives, not(cutscene))),
                ],
                { skip: 3 },
            ),
            // --- stage 130: the trapdoor and the Black demon ---
            // A failed demon run is not retried through the bank: the plan fails fast (accepted).
            // Before the trapdoor (the key from Anita on): the demon waits below, so what it needs comes from the bank first,
            // each missing piece on its own so a bank without it fails the plan naming it. Never after the fight began (food
            // eaten is not a reason to walk to the bank again), and only from the Stronghold: the way down has no way back.
            stage(
                [
                    any(key.some, m110, m130),
                    plans.none,
                    ran('demon').none,
                    not(demonDead),
                    not(inDungeon),
                    not(geared),
                    inStronghold,
                ],
                ...GEAR.map((g, i) =>
                    bank(`gear-bank-${slug(g)}`, BANK, { take: [{ item: g, count: 1 }] }, not(hasGear[i]!), {
                        retry: 1,
                    }),
                ),
                bank('gear-bank-food', BANK, { take: [{ item: 'Swordfish', count: MIN_FOOD }] }, not(hasFood), {
                    retry: 1,
                }),
            ),
        ),
        ...GEAR.map(g => wear(`wear-${slug(g)}`, [`^${g}$`], g, { skip: 3 })),
        stage(
            on,
            // Without a point the fight is refused, geared or not: spent on another demon, or left on by a run cut off.
            stage(
                [canPray, not(demonDead), not(m150), plans.none, twigs.none],
                up('demon-unprayed', [2463, 9897, 1, 0], [inDungeon, m130, demonNear, prayerPoints.none], { skip: 3 }),
                op('recharge', 'Chaos altar', 'Pray-at', [2454, 3230, 2, 0], [m130, not(inDungeon), not(prays)], {
                    skip: 3,
                }),
            ),
            fight(
                'demon',
                'Black Demon',
                [2482, 9866, 16],
                [inDungeon, demonNear, not(lastDone('demon')), any(ran('demon').some, readyToFight)],
                {
                    skip: 4,
                    p: {
                        skill: 'Strength',
                        special: true,
                        allowMaxed: true,
                        food: ['Swordfish'],
                        foodless: true,
                        prayers: [PROTECT, 'Ultimate Strength'],
                        flick: PROTECT,
                        maxLevelGap: 100,
                        respawnWaitTicks: 40,
                        stopOnDialog: false,
                        kills: 1,
                    },
                },
            ),
            visit(
                'trapdoor',
                TRAPDOOR,
                3,
                [not(inDungeon), twigs.none, plans.none, m130],
                opsLoc('Trapdoor', 'Open', { on: [2487, 3464, 2], expect: 'headache' }),
            ),
            // --- stage 120: the four twigs on the pillars T U Z O ---
            ...Object.entries(TWIGS).map(([letter, id], i) =>
                visit(`pillar-${letter}`, PILLARS, 4, [tally(v => idCount(v, id)).some, floor(2)], (name, o) =>
                    use(name, { id }, 'Pillar', undefined, { ...o, on: [2485 + i, 3467, 2] }),
                ),
            ),
            // The climb-tree (Agility 25) up from Glough's house, before any pillar can be reached.
            visit('climb-tree', TREE, 3, [twigs.some, floor(1)], opsLoc('Tree', 'Climb-up')),
            go('to-house-twigs', { ...TREE, level: 1 }, [twigs.some, floor(0)], { tol: 2, p: { minFood: 0 } }),
            // --- stage 110: the plans to the King ---
            visit('king-plans', KING, 5, plans.some, king()),
            // A twig lost, or gone from its pillar before the last was on: with one missing he gives all four again.
            visit('king-twigs', KING, 5, [m110, not(m130), twigs.none, plans.none], king()),
            // --- stage 100: Anita's key, the chest ---
            visit('chest', CHEST, 3, [key.some, plans.none, twigs.none, not(m110), not(m130)], (name, o) =>
                use(name, "Glough's key", 'Closed chest', undefined, { ...o, on: [2482, 3462, 1] }),
            ),
            // From here on the stage counts, not the order: nobody asks to see it, and Anita gives a lost key again.
            stage(
                [m90, key.none, plans.none, twigs.none, not(m110), not(m130)],
                visit('anita', ANITA, 4, [m100, any(inStronghold, all(not(onKaramja), floor(0)))], talksTo('Anita')),
                // --- stage 90: back from Karamja, Charlie names Anita ---
                visit(
                    'charlie-anita',
                    CHARLIE,
                    3,
                    [not(m100), any(inStronghold, all(treeFriend, not(onKaramja), floor(0)))],
                    charlieTalk,
                ),
                // Femi's cart: 1000 coins when the boxes were declined at the gate, free otherwise.
                stage(
                    [not(m100), not(inStronghold), not(treeFriend)],
                    // A death took the coins and the way in with it.
                    bank(
                        'femi-fee',
                        undefined,
                        { take: [{ item: 'Coins', count: 1000 }] },
                        [saidPage(/haven't got that much/i), inv('Coins').lt(1000), not(onKaramja)],
                        { retry: 2 },
                    ),
                    talk('femi-pay', { npc: '^Femi$' }, atSpot(FEMI, 6), { skip: 4, ch: ['pay'] }),
                    talk('femi-free', { npc: '^Femi$' }, atSpot(FEMI, 6), { skip: 4, ch: [] }),
                    go('to-femi', { ...FEMI, level: 0 }, [not(onKaramja), floor(0), not(atSpot(FEMI, 6))], {
                        tol: 2,
                        p: { minFood: 0 },
                    }),
                ),
            ),
            op('disembark', 'Gangplank', 'Cross', undefined, [m90, floor(1), within(2683, 3268, 6)], {
                on: [2683, 3269, 1],
            }),
            // The gate lets a player out unasked; from there the walk crosses the river log to Brimhaven.
            op('yard-out', 'Gate', 'Open', [2945, 3041, 2], [m90, inYard]),
            visit(
                'sail-ardougne',
                BRIMHAVEN,
                6,
                [m90, onKaramja, not(inYard)],
                talksTo('Customs officer', CUSTOMS_ANSWERS, { travels: true }),
            ),
            // --- stage 80: Karamja shipyard ---
            stage(
                [not(m90), inYard],
                talk('foreman-quiz', { npc: '^Foreman$' }, ffollow, {
                    skip: 6,
                    ch: ['no longer with us', 'worm holes', '^Anita'],
                }),
                visit('foreman', FOREMAN, 10, not(ffollow), talksTo('Foreman')),
            ),
            visit(
                'shipyard-gate',
                GATE,
                2,
                [not(m90), onKaramja, not(inYard)],
                opsLoc('Gate', 'Open', { ch: ['Glough sent me', '^Ka\\.', '^Lu\\.', '^Min\\.'] }),
            ),
            stage(
                [any(journal.some, m70, m80), not(m90)],
                // Off Karamja only the ship leads, and there is no bank there: no flight without its fare.
                bank(
                    'fare',
                    BANK,
                    v => ({
                        take: [
                            treeFriend(v) ? { item: 'Coins', count: 30 } : { item: 'Coins', count: 3000, upTo: true },
                        ],
                    }),
                    [m80, not(onKaramja), inv('Coins').lt(30), did('fare').lt(2)],
                ),
                visit(
                    'pilot',
                    PILOT,
                    4,
                    [m80, not(onKaramja), inv('Coins').ge(30)],
                    talksTo('Gnome pilot', ['Take me to Karamja']),
                ),
                // The arrest scene closes its dialog between pages (Glough walks off, the cell, the King): wait for the next page.
                betweenPages('arrest-gap', 20, [not(m80), saidPage(/Guards! Guards!/), not(dialogOpen)]),
                // --- stage 70: Glough has me jailed (the dialogs run on through `continue`) ---
                visit('glough-arrest', GLOUGH, 4, [not(m80), not(onKaramja)], talksTo('Glough')),
            ),
            // --- stage 60: the cupboard in Glough's house ---
            stage(
                [journal.none, not(m70), not(m80), not(m90)],
                visit(
                    'cupboard-search',
                    CUPBOARD,
                    3,
                    [m60, not(all(cupboardShut, atSpot(CUPBOARD, 3)))],
                    opsLoc('Cupboard', 'Search', { on: [2476, 3465, 1] }),
                    6,
                ),
                op('cupboard-open', 'Cupboard', 'Open', undefined, [m60, cupboardShut, atSpot(CUPBOARD, 3)], {
                    on: [2476, 3465, 1],
                    skip: 6,
                }),
            ),
            // --- stages 30-60 ---
            visit('charlie-prisoner', CHARLIE, 3, [m50, not(m60), journal.none], charlieTalk),
            visit('king-prisoner', KING, 5, [m40, not(m50), journal.none], king()),
            visit('glough-told', GLOUGH, 4, [m30, not(m40), journal.none], talksTo('Glough')),
            visit(
                'translate',
                KING,
                5,
                [any(scroll.some, all(messageDue, did('translate').none)), not(m30), bark.none],
                king([
                    'I think so',
                    'None of the above',
                    'None of the above',
                    'A man came',
                    'I gave the man',
                    'Daconia rocks will kill',
                ]),
            ),
            visit('king-bark', KING, 5, [barkDue, bark.none, scroll.none, not(m30), did('hazelmere').none], king()),
            visit('hazelmere', HAZELMERE, 4, bark.some, talksTo('Hazelmere')),
        ),
        // --- the start ---
        stage(
            fresh,
            cont('king-help', [kfollow, dialogOpen], { skip: 6, ch: ['happy to help'] }),
            // The King walks to the trapdoor first: wait for the conversation to reopen below.
            cont('king-start-gap', [kfollow, not(inDungeon), not(dialogOpen)], { skip: 12 }),
        ),
        // The King's script walks the bot back up the trapdoor after the start: wait for it.
        cont('king-up-gap', [on, bark.some, inDungeon, ran('king-up-gap').lt(6)], { skip: 12 }),
        // Logged out below before he did.
        up('up-from-start', [2463, 9897, 1, 0], [on, bark.some, inDungeon], { skip: 3 }),
        stage(
            fresh,
            // The conversation runs on below the tree once the King has walked down; talking again reopens it.
            talk('king-help-talk', { npc: '^King Narnode Shareen$' }, [kfollow, inDungeon], {
                skip: 6,
                ch: ['happy to help'],
            }),
            visit('king-start', KING, 5, not(kfollow), king(['worried'])),
        ),
    ],
    // The quest tab, the story markers and the quest items held; searching and walking cycles do not count.
    // m0..m8 are the markers in order (m30, m40, ... m150), not stage numbers.
    flags: {
        ...Object.fromEntries([m30, m40, m50, m60, m80, m100, m110, m130, m150].map((m, i) => [`m${i}`, m])),
        bark: bark.some,
        scroll: scroll.some,
        journal: journal.some,
        order: order.some,
        key: key.some,
        plans: plans.some,
        twigs: twigs.some,
        rock: rock.some,
    },
});
