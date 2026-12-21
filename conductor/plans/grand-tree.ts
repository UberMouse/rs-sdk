// The Grand Tree (server/content/scripts/quests/quest_grandtree, areas/area_gnome, quest id grandtree, varp grandtree 0-160),
// start to done, from the quest tab, held items, position, nearby locs and the dialog history.
// Stages (grandtree): 0 none; 10 started (King Narnode: bark sample + translation book); 20 Hazelmere took the bark (scroll);
// 30 the King was told the translation; 40 Glough told; 50 King allowed the prisoner talk; 60 Charlie talked to; 70 Glough's
// journal found (cupboard, Glough's house level 1); 80 Glough had me jailed, the King freed me (glider pilot);
// 90 foreman gave the lumber order (Karamja); 100 Charlie named Anita; 110 invasion plans (key on Glough's chest);
// 120 King gave the twigs; 130 twigs on the pillars (trapdoor opens); 140 Black demon dead; 150 searching the roots; 160 done.
// The quest tab shows only none/started/done, so stages ride on held items and dialog markers (see the predicates).
// Needs: melee able to kill the Black demon (level 172: Att/Str/Def 80, rune set), swordfish, 3000 coins (the ship, Femi's fee
// if the boxes were declined), Agility 25 (the climb-tree in Glough's house).
import { levelAtLeast, phase, type Phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import {
    at,
    bankAt,
    dialog,
    F,
    flee,
    ladderUp,
    locOp,
    interactUse,
    type Opts,
    talkTo,
    tile,
    walk,
    wear,
    type Who,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import {
    heard,
    idCount,
    lvl as level,
    near,
    nearNpc,
    px,
    pz,
    saidLine as said,
    started as questStarted,
} from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';

const ID = 'grandtree';
const FOOD = ['Swordfish'];
// The Black demon is fought geared: a weapon worn and this set put on, fetched from the bank when the account keeps
// its gear banked between jobs.
const GEAR = ['Adamant longsword', 'Mithril platebody', 'Mithril platelegs'];
// The food the demon fight starts with (the bank phase fails the plan when the bank holds fewer); the fight itself
// carries on with any food left.
const MIN_FOOD = 10;
const BANK = place('bank:grand-tree-bank').area(4);
const armed = (v: PlanView) => v.state.equipment.some(i => /sword|scimitar|whip|mace|dagger|battleaxe/i.test(i.name));
const BODY = /platebody|chainbody|body|hauberk|top$/i;
const LEGS = /platelegs|plateskirt|legs|skirt|chaps/i;
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
// What the demon needs: a weapon, a body and legs of any metal (the account's own, else the GEAR set from the bank),
// each worn, or carried when it is a GEAR piece (only those have a wear phase), and food.
const WEAPON = GEAR[0]!;
const wornAs = (v: PlanView, re: RegExp) => v.state.equipment.some(i => re.test(i.name));
const hasWeapon = (v: PlanView) => armed(v) || v.inv(WEAPON) > 0;
const hasBody = (v: PlanView) => wornAs(v, BODY) || v.inv(GEAR[1]!) > 0;
const hasLegs = (v: PlanView) => wornAs(v, LEGS) || v.inv(GEAR[2]!) > 0;
const hasFood = (v: PlanView) => v.inv('Swordfish') >= MIN_FOOD;
const geared = (v: PlanView) => hasWeapon(v) && hasBody(v) && hasLegs(v) && hasFood(v);
// What the fight starts on: weapon, body and legs worn, and some food to eat.
const readyToFight = (v: PlanView) => armed(v) && wornAs(v, BODY) && wornAs(v, LEGS) && v.inv('Swordfish') > 0;
const TWIG_T = 789;
const TWIG_U = 790;
const TWIG_Z = 791;
const TWIG_O = 792;

const done = (v: PlanView) => v.questDone(ID);
const started = (v: PlanView) => questStarted(v, ID);
/** Game ticks since a dialog page matching `re` was shown (Infinity when none is in the history). */
const sinceSaid = (v: PlanView, re: RegExp) => {
    const t = Math.max(-1, ...v.state.recentDialogs.filter(d => d.text.some(x => re.test(x))).map(d => d.tick));
    return t < 0 ? Infinity : v.state.tick - t;
};
/** The Glough cutscene (its first page, then the Black demon spawns some 40 ticks on) is still running. */
const cutscene = (v: PlanView) => sinceSaid(v, /headache/i) < 80;

const bark = (v: PlanView) => v.inv('Bark sample');
const scroll = (v: PlanView) => v.inv("Hazelmere's scroll");
const journal = (v: PlanView) => v.inv("Glough's journal");
const order = (v: PlanView) => v.inv('Lumber order');
const key = (v: PlanView) => v.inv("Glough's key");
const plans = (v: PlanView) => v.inv('Invasion plans');
const rock = (v: PlanView) => v.inv('Daconia rock');
const twigs = (v: PlanView) => idCount(v, TWIG_T) + idCount(v, TWIG_U) + idCount(v, TWIG_Z) + idCount(v, TWIG_O);

// Dialog markers (stage reached), each a line the game says only once that stage is passed.
const m30 = (v: PlanView) => said(v, /chief tree guardian/i);
const m40 = (v: PlanView) => said(v, /take care of this/i);
const m50 = (v: PlanView) => said(v, /top level/i);
const m60 = (v: PlanView) => said(v, /better search/i);
// The History keeps only the last ~20 pages, so a second line stands in once Glough's default talk has pushed the first out.
const m80 = (v: PlanView) => said(v, /glider pilot|shouldn't be here human/i);
const m100 = (v: PlanView) => said(v, /chest keys|toad swamp/i);
const m110 = (v: PlanView) => said(v, /odd twigs|not proof/i);
const m130 = (v: PlanView) => heard(v, /grinding|pulley/i);
const m150 = (v: PlanView) => said(v, /help us search|more Daconia/i);
const kfollow = (v: PlanView) => said(v, /not here, follow me/i);
const ffollow = (v: PlanView) => said(v, /my office/i);

// Places.
const inStronghold = (v: PlanView) => px(v) >= 2380 && px(v) <= 2500 && pz(v) >= 3390 && pz(v) <= 3540 && level(v) <= 3;
const inDungeon = (v: PlanView) => pz(v) >= 9800 && px(v) >= 2400 && px(v) <= 2560;
const onKaramja = (v: PlanView) => px(v) >= 2760 && px(v) <= 3100 && pz(v) >= 2900 && pz(v) <= 3260;
const inYard = (v: PlanView) => px(v) >= 2945 && px(v) <= 3010 && pz(v) >= 3005 && pz(v) <= 3075;

type Spot = { x: number; z: number; level?: number };
const atSpot = (v: PlanView, s: Spot, r: number) => near(v, s.x, s.z, r) && level(v) === (s.level ?? 0);
/** What a visit does at its spot: the phase for that name, condition and options. */
type Act = (name: string, when: Predicate, opts: Opts) => Phase;
/**
 * An act at a spot, and the travel there when the bot is not near it: the walk of talk and interact does not clear
 * Femi's boxes at the entrance gate (its dialog guard is off) and mis-plans the Grand Tree's scripted doors, so the
 * `travel` task brings the bot to the spot and the act is the one step done where it stands.
 */
const visit = (
    name: string,
    spot: Spot,
    r: number,
    want: Predicate,
    act: Act,
    opts: Opts = {},
    tree = spot === KING || spot === CHARLIE || spot === PILOT,
) => [
    act(name, v => want(v) && atSpot(v, spot, r), { ...opts, maxFails: opts.maxFails ?? 3 }),
    ...(tree
        ? [
              // A walk inside the Stronghold's fence to a spot inside the Grand Tree leaves by the entrance gate and
              // comes back (actions/walk.ts leaveGnomeStronghold: the tree interior is outside the fence fill), which
              // the guard forbids at stage 90: open the Tree Door from the square in front of it instead.
              locOp(
                  `${name}-door`,
                  '^Tree Door$',
                  '^Open$',
                  undefined,
                  v => want(v) && !atSpot(v, spot, r) && onSquare(v) && near(v, SQUARE.x, SQUARE.z, 2),
                  F(6),
              ),
              walk(
                  `${name}-square`,
                  { ...SQUARE, level: 0 },
                  v => want(v) && !atSpot(v, spot, r) && onSquare(v) && !near(v, SQUARE.x, SQUARE.z, 2),
                  { maxFails: 3 },
                  { tolerance: 1, minFood: 0 },
              ),
          ]
        : []),
    walk(
        `${name}-go`,
        { ...spot, level: spot.level ?? 0 },
        v => want(v) && !atSpot(v, spot, r) && !(tree && onSquare(v)) && (!inDungeon(v) || spot.z > 9000),
        { maxFails: 3 },
        { tolerance: 2, minFood: 0, flee: spot === BRIMHAVEN },
    ),
];

// The Stronghold ground south of the Grand Tree's doors (inside the entrance fence, outside the tree).
const SQUARE = { x: 2465, z: 3489 };
const onSquare = (v: PlanView) => level(v) === 0 && px(v) >= 2380 && px(v) <= 2500 && pz(v) >= 3390 && pz(v) <= 3491;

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
const PILLARS = { x: 2486, z: 3466, level: 2 };
const TRAPDOOR = { x: 2487, z: 3465, level: 2 };
const GATE = { x: 2943, z: 3042 };
const FOREMAN = { x: 2990, z: 3048 };
const BRIMHAVEN = { x: 2772, z: 3229 };
const FEMI = { x: 2459, z: 3378 };

// Charlie sits behind the cell door: the client cannot route to him, the approach op reaches him from the landing.
const CHARLIE_TALK = {
    target: 'npc',
    name: '^Charlie$',
    option: '^Talk-to$',
    unreachable: true,
    at: at(CHARLIE.x, CHARLIE.z, 2, CHARLIE.level),
} as const;
const charlieTalk: Act = (name, when, opts) => phase(interact, CHARLIE_TALK, { ...opts, name, when });
/** A visit that talks to `who`, picking `choices`. */
const talksTo =
    (who: Who, choices: string[] = [], extra: { travels?: boolean } = {}): Act =>
    (name, when, opts) =>
        talkTo(name, who, when, opts, { choices, ...extra });
/** A visit that sends `option` to the loc `loc`. */
const opsLoc =
    (loc: string, option: string, extra?: Parameters<typeof locOp>[6]): Act =>
    (name, when, opts) =>
        locOp(name, loc, option, undefined, when, opts, extra);
const king = '^King Narnode Shareen$';

// The fifteen roots of the Grand Tree cave (loc 'Root'), searched in this order, each phase starting where the last ended.
const ROOTS: [number, number][] = [
    [2467, 9896],
    [2465, 9891],
    [2468, 9890],
    [2473, 9897],
    [2481, 9904],
    [2485, 9885],
    [2490, 9889],
    [2467, 9872],
    [2457, 9881],
    [2456, 9886],
    [2455, 9874],
    [2443, 9878],
    [2439, 9881],
    [2444, 9893],
    [2452, 9893],
];
const RING: [number, number][] = [
    [2493, 9865],
    [2490, 9865],
    [2487, 9865],
    [2487, 9862],
    [2490, 9862],
    [2493, 9862],
];
const searching = (v: PlanView) => started(v) && inDungeon(v) && rock(v) === 0 && m150(v);
const rootPhases = ROOTS.map(([x, z], i) =>
    locOp(
        `root-${i + 1}`,
        '^Root$',
        '^Search$',
        at(x, z - 1, 2),
        v =>
            searching(v) &&
            (i === 0 || !near(v, x, z - 1, 2)) &&
            (i === 0
                ? !ROOTS.some(([rx, rz]) => near(v, rx, rz - 1, 2)) || near(v, ROOTS[14]![0], ROOTS[14]![1] - 1, 2)
                : near(v, ROOTS[i - 1]![0], ROOTS[i - 1]![1] - 1, 3)),
        F(20),
        { tile: tile(x, z), expect: 'find|found|nothing' },
    ),
);

const drop = (name: string, item: string, want: Predicate) =>
    phase(items, { drop: [{ item, count: 1 }] }, { name, when: v => started(v) && want(v), maxFails: 3 });

export default questPlan(ID, {
    name: 'grand-tree',
    description:
        'The Grand Tree: King Narnode, Hazelmere, translation, Glough, Charlie, journal, Karamja foreman, Anita key, chest plans, twigs on the pillars, Black demon, Daconia rock.',
    requires: {
        // The demon gear (Adamant longsword, Mithril armour) and the climb-tree in Glough's house.
        ...levelAtLeast('attack', 30),
        ...levelAtLeast('defence', 20),
        ...levelAtLeast('agility', 25),
    },
    bankNeeds: [
        ...GEAR.map(item => ({ item })),
        { item: 'Swordfish', count: MIN_FOOD },
        { item: 'Coins', count: 3000 },
    ],
    phases: [
        // Done below ground: the roots' ladder leads back up. It is not in the walker's connector index: put in, it would drag in three one-way ladder rows at (2492, 9864) on levels 1-3 and have no way back to list.
        ladderUp('exit-roots', at(2463, 9897, 1, 0), v => done(v) && inDungeon(v), F(3)),
        // The ship fares and Femi's fee, from the bank (an Iron Man keeps its coins there between jobs).
        // The King hands over 4 odd twigs: the pack must have room, so a fresh start banks everything but the coins.
        bankAt(
            'start-bank',
            BANK,
            { keep: ['Coins'], take: [{ item: 'Coins', count: 3000, upTo: true }] },
            v => v.runs('start-bank') === 0 && v.quest(ID) === 'none' && !onKaramja(v),
            { maxFails: 3 },
        ),
        // Open dialogs with no choice to make (conversations that close and reopen mid-script).
        dialog('continue', v => !done(v) && v.state.dialog.isOpen && v.state.dialog.options.length <= 1, F(12)),
        // Spent quest items go, so the King has the four free slots for the twigs.
        drop('drop-journal', "^Glough's journal$", v => journal(v) > 0 && order(v) > 0),
        drop('drop-scroll', "^Hazelmere's scroll$", v => scroll(v) > 0 && order(v) > 0),
        drop('drop-book', '^Translation book$', v => v.inv('Translation book') > 0 && order(v) > 0),
        drop('drop-order', '^Lumber order$', v => order(v) > 0 && key(v) > 0),
        // --- stage 150: the rock to the King ---
        ...visit('finish', KING_DEEP, 6, v => started(v) && rock(v) > 0, talksTo({ npc: king })),
        // The King's talk closes while the guard walks up (6 ticks, longer than a talk waits): continue when it reopens.
        dialog(
            'king-below-wait',
            v =>
                started(v) &&
                inDungeon(v) &&
                rock(v) === 0 &&
                !m150(v) &&
                said(v, /set a demon on me/i) &&
                v.state.dialog.isOpen,
            F(12),
        ),
        // ...and the gaps between its pages, with the dialog closed (the guard walks up): wait for the next page.
        ...[0, 1].map(parity =>
            dialog(
                `king-below-gap-${parity}`,
                v =>
                    started(v) &&
                    inDungeon(v) &&
                    rock(v) === 0 &&
                    !m150(v) &&
                    said(v, /set a demon on me/i) &&
                    !v.state.dialog.isOpen &&
                    Math.floor(v.state.tick / 4) % 2 === parity,
                F(20),
            ),
        ),
        // While the scene runs on (Glough's pages, then the demon spawns; the King's guard walks up), walk a ring of tiles so
        // the plan sees a changing world, not a stall.
        ...RING.map(([x, z], k) =>
            walk(
                `wait-${k}`,
                { x, z, level: 0 },
                v => {
                    const prev = RING[(k + RING.length - 1) % RING.length]!;
                    const here = RING.some(([rx, rz]) => near(v, rx, rz, 1));
                    return (
                        started(v) &&
                        inDungeon(v) &&
                        rock(v) === 0 &&
                        !m150(v) &&
                        !nearNpc(v, /^black demon$/i) &&
                        cutscene(v) &&
                        !v.state.dialog.isOpen &&
                        (here ? near(v, prev[0], prev[1], 1) : k === 0)
                    );
                },
                F(12),
                { tolerance: 1, minFood: 0 },
            ),
        ),
        ...rootPhases,
        // --- stage 140: the King below, after the demon ---
        ...visit(
            'king-below',
            KING_DEEP,
            6,
            v =>
                started(v) &&
                inDungeon(v) &&
                rock(v) === 0 &&
                !nearNpc(v, /^black demon$/i) &&
                !m150(v) &&
                !said(v, /set a demon on me/i) &&
                // The demon fought, or its cutscene seen: the dialog history alone rolls over (the fight's level-ups).
                (v.runs('demon') > 0 || (said(v, /headache/i) && !cutscene(v))),
            talksTo({ npc: king, at: at(2467, 9899) }),
            F(6),
        ),
        // --- stage 130: the trapdoor and the Black demon ---
        // A failed demon run is not retried through the bank: the plan fails fast (accepted).
        // Before the trapdoor (the key from Anita on): the demon waits below, so what it needs comes from the bank first,
        // each missing piece on its own so a bank without it fails the plan naming it. Never after the fight began (food
        // eaten is not a reason to walk to the bank again), and only from the Stronghold: the way down has no way back.
        ...[
            ...GEAR.map(g => ({
                name: slug(g),
                item: g,
                missing: (v: PlanView) => (g === WEAPON ? !hasWeapon(v) : g === GEAR[1] ? !hasBody(v) : !hasLegs(v)),
                count: 1,
            })),
            { name: 'food', item: 'Swordfish', missing: (v: PlanView) => !hasFood(v), count: MIN_FOOD },
        ].map(n =>
            bankAt(
                `gear-bank-${n.name}`,
                BANK,
                { take: [{ item: n.item, count: n.count }] },
                v =>
                    started(v) &&
                    key(v) > 0 &&
                    plans(v) === 0 &&
                    v.runs('demon') === 0 &&
                    !inDungeon(v) &&
                    !geared(v) &&
                    n.missing(v) &&
                    inStronghold(v),
                { maxFails: 1 },
            ),
        ),
        ...GEAR.map(g => wear(`wear-${slug(g)}`, [`^${g}$`], v => v.inv(g) > 0, F(3))),
        phase(
            combat,
            {
                target: 'Black Demon',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2482, z: 9866, radius: 16 },
                food: FOOD,
                maxLevelGap: 100,
                respawnWaitTicks: 40,
                stopOnDialog: false,
            },
            {
                name: 'demon',
                when: v =>
                    started(v) &&
                    inDungeon(v) &&
                    nearNpc(v, /^black demon$/i) &&
                    (v.runs('demon') > 0 || readyToFight(v)),
                ...F(4),
            },
        ),
        ...visit(
            'trapdoor',
            TRAPDOOR,
            3,
            v => started(v) && !inDungeon(v) && twigs(v) === 0 && key(v) > 0 && plans(v) === 0 && m130(v),
            opsLoc('^Trapdoor$', '^Open$', { tile: tile(2487, 3464, 2), expect: 'headache' }),
        ),
        // --- stage 120: the four twigs on the pillars T U Z O ---
        ...(
            [
                ['T', TWIG_T, 2485],
                ['U', TWIG_U, 2486],
                ['Z', TWIG_Z, 2487],
                ['O', TWIG_O, 2488],
            ] as const
        ).flatMap(([letter, id, x]) =>
            visit(
                `pillar-${letter}`,
                PILLARS,
                4,
                v => started(v) && idCount(v, id) > 0 && level(v) === 2,
                (name, when, opts) =>
                    interactUse(name, { id }, '^Pillar$', undefined, when, opts, { tile: tile(x, 3467, 2) }),
            ),
        ),
        // The climb-tree (Agility 25) up from Glough's house, before any pillar can be reached.
        ...visit(
            'climb-tree',
            TREE,
            3,
            v => started(v) && twigs(v) > 0 && level(v) === 1,
            opsLoc('^Tree$', '^Climb-up$'),
        ),
        walk(
            'to-house-twigs',
            { ...TREE, level: 1 },
            v => started(v) && twigs(v) > 0 && level(v) === 0,
            { maxFails: 3 },
            { tolerance: 2, minFood: 0 },
        ),
        // --- stage 110: the plans to the King ---
        ...visit('king-plans', KING, 5, v => started(v) && plans(v) > 0, talksTo({ npc: king })),
        // --- stage 100: Anita's key, the chest ---
        ...visit(
            'chest',
            CHEST,
            3,
            v => started(v) && key(v) > 0 && plans(v) === 0 && twigs(v) === 0 && !m110(v) && !m130(v),
            (name, when, opts) =>
                interactUse(name, "^Glough's key$", '^Closed chest$', undefined, when, opts, {
                    tile: tile(2482, 3462, 1),
                }),
        ),
        ...visit(
            'anita',
            ANITA,
            4,
            v => started(v) && order(v) > 0 && key(v) === 0 && m100(v) && inStronghold(v),
            talksTo({ npc: '^Anita$' }),
        ),
        // --- stage 90: back from Karamja, Charlie names Anita ---
        ...visit(
            'charlie-anita',
            CHARLIE,
            3,
            v => started(v) && order(v) > 0 && key(v) === 0 && !m100(v) && inStronghold(v),
            charlieTalk,
        ),
        // Femi's cart: 1000 coins when the boxes were declined at the gate, free otherwise.
        talkTo(
            'femi-pay',
            { npc: '^Femi$' },
            v => started(v) && order(v) > 0 && key(v) === 0 && !inStronghold(v) && atSpot(v, FEMI, 6),
            F(4),
            { choices: ['pay'] },
        ),
        talkTo(
            'femi-free',
            { npc: '^Femi$' },
            v => started(v) && order(v) > 0 && key(v) === 0 && !inStronghold(v) && atSpot(v, FEMI, 6),
            F(4),
            { choices: [] },
        ),
        walk(
            'to-femi',
            { ...FEMI, level: 0 },
            v =>
                started(v) &&
                order(v) > 0 &&
                key(v) === 0 &&
                !inStronghold(v) &&
                !onKaramja(v) &&
                level(v) === 0 &&
                !atSpot(v, FEMI, 6),
            { maxFails: 3 },
            { tolerance: 2, minFood: 0 },
        ),
        locOp(
            'disembark',
            '^Gangplank$',
            '^Cross$',
            undefined,
            v => started(v) && order(v) > 0 && level(v) === 1 && near(v, 2683, 3268, 6),
            { maxFails: 3 },
            { tile: tile(2683, 3269, 1) },
        ),
        // Out of the shipyard peninsula: the walk crosses the river log (A wooden log, Cross) on its way west; jungle spiders
        // attack there, so the walk flees on.
        flee(
            'cross-karamja',
            { x: 2850, z: 3050, level: 0 },
            v => started(v) && order(v) > 0 && onKaramja(v) && px(v) > 2880,
            { maxFails: 3 },
            { tolerance: 3, minFood: 0 },
        ),
        ...visit(
            'sail-ardougne',
            BRIMHAVEN,
            6,
            v => started(v) && order(v) > 0 && onKaramja(v),
            talksTo({ npc: '^Customs officer$' }, ['Can I journey', 'Search away', '^Ok'], { travels: true }),
        ),
        // --- stage 80: Karamja shipyard ---
        talkTo(
            'foreman-quiz',
            { npc: '^Foreman$' },
            v => started(v) && order(v) === 0 && inYard(v) && ffollow(v),
            F(6),
            { choices: ['no longer with us', 'worm holes', '^Anita'] },
        ),
        ...visit(
            'foreman',
            FOREMAN,
            10,
            v => started(v) && order(v) === 0 && inYard(v) && !ffollow(v),
            talksTo({ npc: '^Foreman$' }),
        ),
        ...visit(
            'shipyard-gate',
            GATE,
            2,
            v => started(v) && order(v) === 0 && onKaramja(v) && !inYard(v),
            opsLoc('^Gate$', '^Open$', { choices: ['Glough sent me', '^Ka\\.', '^Lu\\.', '^Min\\.'] }),
        ),
        ...visit(
            'pilot',
            PILOT,
            4,
            v => started(v) && journal(v) > 0 && order(v) === 0 && m80(v) && !onKaramja(v),
            talksTo({ npc: '^Gnome pilot$' }, ['Take me to Karamja']),
        ),
        // The arrest scene closes its dialog between pages (Glough walks off, the cell, the King): wait for the next page.
        // Two phases take turns by the game tick so the idle rail does not read one phase repeating as a stall.
        ...[0, 1].map(parity =>
            dialog(
                `arrest-gap-${parity}`,
                v =>
                    started(v) &&
                    journal(v) > 0 &&
                    order(v) === 0 &&
                    !m80(v) &&
                    said(v, /Guards! Guards!/) &&
                    !v.state.dialog.isOpen &&
                    Math.floor(v.state.tick / 4) % 2 === parity,
                F(20),
            ),
        ),
        // --- stage 70: Glough has me jailed (the dialogs run on through `continue`) ---
        ...visit(
            'glough-arrest',
            GLOUGH,
            4,
            v => started(v) && journal(v) > 0 && order(v) === 0 && !m80(v) && !onKaramja(v),
            talksTo({ npc: '^Glough$' }),
        ),
        // --- stage 60: the cupboard in Glough's house ---
        ...visit(
            'cupboard-search',
            CUPBOARD,
            3,
            v => started(v) && m60(v) && journal(v) === 0 && order(v) === 0,
            opsLoc('^Cupboard$', '^Search$', { tile: tile(2476, 3465, 1) }),
            F(6),
        ),
        locOp(
            'cupboard-open',
            '^Cupboard$',
            '^Open$',
            undefined,
            v => started(v) && m60(v) && journal(v) === 0 && order(v) === 0 && atSpot(v, CUPBOARD, 3),
            F(6),
            { tile: tile(2476, 3465, 1) },
        ),
        // --- stages 30-60 ---
        ...visit('charlie-prisoner', CHARLIE, 3, v => started(v) && m50(v) && !m60(v) && journal(v) === 0, charlieTalk),
        ...visit(
            'king-prisoner',
            KING,
            5,
            v => started(v) && m40(v) && !m50(v) && journal(v) === 0,
            talksTo({ npc: king }),
        ),
        ...visit(
            'glough-told',
            GLOUGH,
            4,
            v => started(v) && m30(v) && !m40(v) && journal(v) === 0,
            talksTo({ npc: '^Glough$' }),
        ),
        ...visit(
            'translate',
            KING,
            5,
            v => started(v) && scroll(v) > 0 && !m30(v) && bark(v) === 0,
            talksTo({ npc: king }, [
                'I think so',
                'None of the above',
                'None of the above',
                'A man came',
                'I gave the man',
                'Daconia rocks will kill',
            ]),
        ),
        ...visit('hazelmere', HAZELMERE, 4, v => started(v) && bark(v) > 0, talksTo({ npc: '^Hazelmere$' })),
        // --- the start ---
        dialog('king-help', v => v.quest(ID) === 'none' && kfollow(v) && v.state.dialog.isOpen, F(6), {
            choices: ['happy to help'],
        }),
        // The King walks to the trapdoor first: wait for the conversation to reopen below.
        dialog(
            'king-start-gap',
            v => v.quest(ID) === 'none' && kfollow(v) && !inDungeon(v) && !v.state.dialog.isOpen,
            F(12),
        ),
        // The King's script walks the bot back up the trapdoor after the start: wait for it.
        dialog('king-up-gap', v => started(v) && bark(v) > 0 && inDungeon(v), F(12)),
        // The conversation runs on below the tree once the King has walked down; talking again reopens it.
        talkTo('king-help-talk', { npc: king }, v => v.quest(ID) === 'none' && kfollow(v) && inDungeon(v), F(6), {
            choices: ['happy to help'],
        }),
        ...visit(
            'king-start',
            KING,
            5,
            v => v.quest(ID) === 'none' && !kfollow(v),
            talksTo({ npc: king }, ['worried']),
        ),
    ],
    until: v => done(v) && !inDungeon(v),
    // The quest tab, the story markers and the quest items held; searching and walking cycles do not count.
    progress: v =>
        progressFlags(v, ID, [
            ...[m30, m40, m50, m60, m80, m100, m110, m130, m150].map((m, i) => [`m${i}`, m] as const),
            ['bark', s => bark(s) > 0],
            ['scroll', s => scroll(s) > 0],
            ['journal', s => journal(s) > 0],
            ['order', s => order(s) > 0],
            ['key', s => key(s) > 0],
            ['plans', s => plans(s) > 0],
            ['twigs', s => twigs(s) > 0],
            ['rock', s => rock(s) > 0],
        ]),
});
