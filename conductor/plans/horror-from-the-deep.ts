// Horror from the Deep (quest id horror; server/content/scripts/quests/quest_horror). Larrissa at the lighthouse, the planks on
// the bridge, her cousin's key from the Barbarian Outpost over the basalt rocks, the light mended, six things in the wall
// below, and the two Dagannoths by Jossik. The mother is hurt only by her colour's own style, and a spell that lands on its
// colour does its most (combat's dagannoth_mother): she comes white and turns blue 30 ticks on, so the fight is Wind Blasts
// and then Water Blasts, and the other colours only what is left over.
import { prayersNow } from '@conductor/lib/attack-prayers';
import { exact, toWear } from '@conductor/lib/intents';
import type { PlanView } from '@conductor/lib/plan';
import { COMBAT_SPELLS } from '@conductor/lib/spells';
import { fishLeft, healsAfterDeath, toHeal } from '@conductor/plans/lib/after-death';
import { few } from '@conductor/plans/lib/few';
import { topUp } from '@conductor/plans/lib/phases';
import { free, prayerPoints } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    bank,
    begun,
    cont,
    type Cond,
    did,
    eat,
    fight,
    floor,
    go,
    heard,
    inBox,
    inv,
    just,
    not,
    op,
    posX,
    posZ,
    questSteps,
    raw,
    readJournal,
    stage,
    stairs,
    type Step,
    talk,
    task,
    use,
    who,
    wieldBest,
    written,
} from '@conductor/plans/lib/quest-steps';
import { ANY_FOOD, FIGHT_FOOD, foodHp, foodShort, meals, moreFood, stuffed } from '@conductor/plans/lib/meals';
import { against } from '@conductor/plans/lib/weapon';
import wait from '@conductor/tasks/wait';

const ID = 'horror';

// ---- what it takes ----
const WEAPON = against('horror_dagannoth_jr4');
const KEY = 'Lighthouse key';
/** The wall takes it: never the weapon, even with nothing else held. */
const DAGGER = exact('Bronze dagger', 'the cheapest blade: it is gone once it is in the wall');
const ARROW = exact('Bronze arrow', 'the cheapest arrow, gone with it');
const PLANK = 'Plank';
const LIGHT = ['Swamp tar', 'Molten glass', 'Tinderbox'] as const;
/** What the wall below takes, one of each, and the words it says when it has it (now or from before). */
const WALL = [
    ['fire', 'Fire rune', /place an? fire rune into|no space to put an? fire rune/i],
    ['water', 'Water rune', /place an? water rune into|no space to put an? water rune/i],
    ['earth', 'Earth rune', /place an? earth rune into|no space to put an? earth rune/i],
    ['air', 'Air rune', /place an? air rune into|no space to put an? air rune/i],
    ['blade', DAGGER, /place a sword into|no space to put a weapon/i],
    ['arrow', ARROW, /place an arrow into|no space to put an arrow/i],
] as const;
/** Her colours in their order (npc.pack), what hurts each, and the runes of one cast. */
const COLOURS = [
    { name: 'white', id: 1351, spell: 'Wind Blast' },
    { name: 'blue', id: 1352, spell: 'Water Blast' },
    { name: 'brown', id: 1354, spell: 'Earth Bolt' },
    { name: 'red', id: 1353, spell: 'Fire Bolt' },
] as const;
const ORANGE = 1356;
const GREEN = 1355;
const JR = 1347;
/** Twelve casts at white, twelve at blue, four at each of the others, and one of each rune for the wall. */
const RUNES = {
    'Death rune': 20,
    'Chaos rune': 8,
    'Air rune': 80,
    'Water rune': 34,
    'Earth rune': 13,
    'Fire rune': 17,
};

// ---- how far the quest is ----
const seen =
    (...ids: number[]): Cond =>
    v =>
        v.state.nearbyNpcs.some(n => ids.includes(n.id) && n.hp !== 0);
const mother: Cond = v => v.state.nearbyNpcs.some(n => n.name === 'Dagannoth mother' && n.hp !== 0);
/** One that can be fought, and one still coming up out of the water, which cannot (npc.pack). */
const ready = seen(JR, ORANGE, GREEN, ...COLOURS.map(c => c.id));
const rising = seen(1344, 1345, 1346, 1348, 1349, 1350);
const foe = any(ready, rising);
const REACHED: readonly Cond[] = [
    begun(ID),
    written(ID, /I repaired the bridge leading to Rellekka and got a key/i),
    any(
        written(ID, /I must search this place/i),
        written(ID, /I must defeat these sea monsters/i),
        heard(/managed to repair the lighthouse torch/i),
    ),
    any(written(ID, /I must defeat these sea monsters/i), did('jr').some, mother),
];
/** The copy of the lighthouse the unfinished quest leads into, and the real one's lamp room it hands out of. */
const inside: Cond = v => {
    const p = v.state.player!;
    return p.worldX >= 2432 && p.worldX <= 2458 && p.worldZ >= 4588 && p.worldZ <= 4612;
};
const lampRoom = inBox(2500, 2514, 3630, 3650, 2);
const wallRoom = inBox(2505, 2525, 4610, 4626, 1);
const behindWall = inBox(2505, 2525, 4627, 4634, 1);
const cave = inBox(2496, 2559, 4608, 4671, 0);
const below = any(wallRoom, behindWall, cave);
const indoors = any(inside, lampRoom, below);
/** 0 not begun, 1 the bridge and the key, 2 the light, 3 Jossik and the first of them, 4 the mother. */
const stageOf = (v: PlanView) =>
    Math.max(REACHED.findLastIndex(r => r(v)) + 1, any(below, lampRoom)(v) ? 3 : inside(v) ? 2 : 0);
/** Begun, and nothing has said how far. */
const unknown: Cond = v =>
    stageOf(v) === 1 && !v.journalSays(ID, /Larrissa is very worried/i) && !did('larrissa').some(v);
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

// ---- the bridge and the key ----
/** The journal says the same of the bridge whether it is mended or not, in another colour: Larrissa tells it. */
const fixed = any(
    all(did('plank-west').some, did('plank-east').some),
    heard(/I've fixed the bridge|Quickly, we must go/i),
);
const unfixed = any(
    did('larrissa').some,
    heard(/I need you to fix the bridge|just know something horrible|as to what has happened in/i),
    inv(PLANK).ge(2),
);
const west = any(fixed, did('plank-west').some);
const east = any(fixed, did('plank-east').some);
const unlocked = heard(/unlock the Lighthouse front door|as to what has happened in/i);
const keyGiven = written(ID, /use the key I got from Gunnjorn/i);
const shut = heard(/locked securely shut/i);
/** He gives a second one only when none lies in the bank. */
const needsKey = all(not(KEY), not(unlocked), any(not(keyGiven), shut));

const rocks = inBox(2510, 2524, 3602, 3613, 0);
const coast = inBox(2505, 2545, 3559, 3600, 0);
const yard = inBox(2546, 2562, 3559, 3575, 0);
const course = inBox(2528, 2558, 3540, 3558, 0);
/** Where the walker finds its way to Larrissa and the bridge by itself. */
const onLand = all(not(coast), not(yard), not(course), not(rocks));
/** From Seers' Village the log over the river is nearer than the bridge. */
const inland = all(posX.gt(2600), posZ.lt(3590));
const twice = (name: string, make: (name: string, when: Cond) => Step): Step[] => [
    make(name, not(just(name))),
    make(`${name}-again`, just(name)),
];
/** The walker makes every jump on the rocks but the two that can fail: one that did ends back on its own side. */
const jump = (name: string, stand: readonly [number, number], on: readonly [number, number], when: Cond[]): Step[] => [
    op(name, 'Basalt rock', 'Jump-across', [...stand, 0, 0], [...when, not(just(name))], {
        on,
        retry: 12,
        escape: true,
    }),
    task(`${name}-lands`, wait, { ticks: 8 }, [...when, just(name)], { until: rocks }),
];
const PASS = { escape: true, handOver: true, retry: 6 } as const;

// ---- the kit ----
const LIT = [
    [/re-tarred the lighthouse torch/i, /make the torch flammable|already put tar/i],
    [/fixed the lighthouse lens/i, /repair the lens|already repaired the lens/i],
    [/relit the lighthouse torch/i, /light the torch with|already lit the torch/i],
] as const;
const lit = LIT.map(([journal, message]) => any(written(ID, journal), heard(message)));
const lightNeeds = (v: PlanView) => (before(3)(v) ? LIGHT.filter((_, i) => !lit[i]!(v)) : []);
/** Nothing but the wall itself tells what it holds: it is asked first, and the bank only once it refuses. */
const wallRefuses = heard(/cannot see any way to move this part/i);
const placed = ([name, , says]: (typeof WALL)[number]): Cond => any(did(`wall-${name}`).some, heard(says));
const wallNeeds = (v: PlanView) =>
    before(3)(v) || (at(3)(v) && wallRefuses(v)) ? WALL.filter(w => !placed(w)(v)).map(([, item]) => item) : [];
const planksNeeded = (v: PlanView) =>
    at(0)(v) ? 2 : at(1)(v) && unfixed(v) ? [west, east].filter(done => !done(v)).length : 0;
const lacks: Cond = v => {
    const planks = planksNeeded(v);
    return (
        v.inv(PLANK) < planks ||
        (planks > 0 && (v.inv('Nails') < 4 * planks || !v.inv('Hammer'))) ||
        [...lightNeeds(v), ...wallNeeds(v)].some(i => !v.inv(i))
    );
};
/** Enough for her first two colours, a splash or two on each. */
const armed = all(inv('Death rune').ge(12), inv('Air rune').ge(36), inv('Water rune').ge(15));
/** For the two of them behind the wall. */
const FED = 24;
/** What it starts with: that, and what the basalt rocks and the first fight have taken. */
const START_FOOD = 60;
const spent = any(all(foodHp.lt(FED), moreFood), not(armed));
/** Back up and out to the bank: something is wanted, and she is not nearly dead. */
const goesBack = any(lacks, all(any(needsKey, at(4)), stuffed), all(from(3), spent, not(foe)));

/** Out of the bank, should an earlier leg have left it there. */
const weaponBack = (v: PlanView) => {
    const best = toWear(WEAPON, v);
    return best && best !== DAGGER && !v.inv(best) && !v.worn(best) ? [topUp(best, 1)] : [];
};

const MELEE = 'Protect from Melee';
const MISSILES = 'Protect from Missiles';
/** Not all the prayers of the two fights are flicked. */
const FEW_POINTS = 20;
const canCast =
    (spell: (typeof COLOURS)[number]['spell']): Cond =>
    v =>
        Object.entries(COMBAT_SPELLS[spell].runes).every(([rune, n]) => v.inv(rune) >= n);
const LAIR = [2518, 4640, 24, 0] as const;
const FIGHT = {
    food: FIGHT_FOOD,
    allowMaxed: true,
    maxLevelGap: 200,
    kills: 1,
    handOver: true,
    respawnWaitTicks: 20,
} as const;
const stairs2 = (name: string, option: string, on: readonly [number, number, number], when: Cond[]): Step =>
    stairs(name, 'Staircase', option, [on[0], on[1], 3, on[2]], when, { on: [on[0], on[1]], ...PASS });
const ladder = (name: string, on: readonly [number, number, number], when: Cond[]): Step =>
    op(name, 'Iron ladder', 'Climb', [on[0], on[1], 2, on[2]], when, { on: [on[0], on[1]], ...PASS });
const DOOR = [2509, 3635, 1, 0] as const;

/** What no step can fetch, said in a place where a run may end. */
const lacking = (v: PlanView): string[] => {
    if (any(unknown, indoors, not(onLand))(v)) return [];
    if (begun(ID)(v)) return foodShort(v, FED, 'the Dagannoths');
    return any(did('kit').none, just('kit'))(v) ? foodShort(v, START_FOOD, 'the quest') : [];
};

export default questSteps(ID, {
    name: 'horror-from-the-deep',
    description:
        "Horror from the Deep from Seers' Village: Larrissa, the two planks, Gunnjorn's key over the basalt rocks (the Barcrawl must be done), the light, the wall's six things, and the two Dagannoths by Jossik, the mother by Wind and Water Blasts.",
    fails: { retry: 4 },
    maxIdlePhases: 16,
    spells: { keep: [() => RUNES] },
    requires: {
        "Agility 35 (Gunnjorn's course)": v => v.level('Agility') >= 35,
        'Prayer 43 (Protect from Melee and from Missiles)': v => v.level('Prayer') >= 43,
        'Magic 47 (Water Blast)': v => v.level('Magic') >= 47,
        // `bankNeeds` cannot judge a run that goes on: it asks before the journal has said how far the quest is.
        'the planks, 4 Nails for each, the Hammer, and what the light and the wall still take': any(
            not(just('kit')),
            unknown,
            not(lacks),
        ),
    },
    bankNeeds: [
        { item: PLANK, count: 2 },
        { item: 'Nails', count: 8 },
        { item: 'Hammer' },
        ...LIGHT.map(item => ({ item })),
        { item: DAGGER },
        { item: ARROW },
        { item: 'Death rune', count: 12 },
        { item: 'Air rune', count: 37 },
        { item: 'Water rune', count: 16 },
        { item: 'Earth rune' },
        { item: 'Fire rune' },
    ],
    needsUnless: begun(ID),
    lacks: lacking,
    lacksUnread: true,
    healAtBank: healsAfterDeath([fishLeft(1, 2)]),
    progress: v =>
        [
            stageOf(v),
            west(v),
            east(v),
            v.inv(KEY),
            unlocked(v),
            ...lit.map(l => l(v)),
            WALL.map(w => placed(w)(v)),
        ].join(' '),
    steps: [
        raw(toHeal),
        // ---- the fights, by who is there and not by the stage: a restart in one opens no journal ----
        stage(
            cave,
            cont('calm', [v => v.state.dialog.isOpen, not(mother)], { skip: 3 }),
            ...COLOURS.map(({ name, id, spell }) =>
                fight(`mother-${name}`, 'Dagannoth mother', LAIR, [seen(id), canCast(spell)], {
                    retryUnhurt: 6,
                    until: not(seen(id)),
                    atOnce: () => true,
                    p: v => ({ ...FIGHT, skill: 'Magic', spell, fightTicks: 60, ...prayersNow(v, [MISSILES]) }),
                }),
            ),
            fight('mother-orange', 'Dagannoth mother', LAIR, seen(ORANGE), {
                retryUnhurt: 6,
                until: not(seen(ORANGE)),
                atOnce: () => true,
                p: v => ({
                    ...FIGHT,
                    skill: 'Strength',
                    fightTicks: 60,
                    ...prayersNow(v, [MISSILES, 'Ultimate Strength']),
                }),
            }),
            // Green falls to arrows alone, and there may be no runes for a colour: the sword holds her till she turns.
            ...[...COLOURS, { name: 'green', id: GREEN }].map(({ name, id }) =>
                fight(`mother-holds-${name}`, 'Dagannoth mother', LAIR, seen(id), {
                    retryUnhurt: 6,
                    until: not(seen(id)),
                    atOnce: () => true,
                    p: v => ({ ...FIGHT, skill: 'Strength', fightTicks: 60, ...prayersNow(v, [MISSILES]) }),
                }),
            ),
            fight('jr', 'Dagannoth', LAIR, seen(JR), {
                retryUnhurt: 4,
                atOnce: () => true,
                p: v => ({
                    ...FIGHT,
                    skill: 'Strength',
                    fightTicks: 400,
                    ...prayersNow(v, [MELEE, 'Ultimate Strength'], MELEE),
                }),
            }),
        ),
        readJournal(ID, 'larrissa'),
        wieldBest('wield', WEAPON, [not(cave), v => toWear(WEAPON, v) !== DAGGER], { skip: 2 }),

        // ---- back out for what is wanted ----
        stage(
            goesBack,
            ladder('back-cave', [2515, 4631, 0], [cave]),
            op('back-wall', 'Strange wall', 'Open', [2513, 4627, 1, 1], [behindWall], { on: [2513, 4627], ...PASS }),
            ladder('back-ladder', [2519, 4618, 1], [wallRoom]),
            stairs2('back-lamp', 'Climb-down', [2506, 3641, 2], [lampRoom]),
            stairs2('back-top', 'Climb-down', [2442, 4601, 2], [inside, floor(2)]),
            stairs2('back-middle', 'Climb-down', [2442, 4600, 1], [inside, floor(1)]),
            op('back-door', 'Doorway', 'Walk-through', [2445, 4596, 1, 0], [inside, floor(0)], {
                on: [2445, 4596],
                ...PASS,
            }),
        ),
        bank(
            'kit',
            { x: 2725, z: 3491, radius: 4 },
            v =>
                few(
                    v,
                    [WEAPON, PLANK, 'Nails', 'Hammer', ...LIGHT, KEY, DAGGER, ARROW, ...Object.keys(RUNES)],
                    { [PLANK]: 2 },
                    [
                        ...weaponBack(v),
                        ...(before(2)(v) || unknown(v) ? [topUp(KEY, 1)] : []),
                        ...(before(2)(v) || unknown(v) ? [topUp(PLANK, 2), topUp('Nails', 8), topUp('Hammer', 1)] : []),
                        ...(before(3)(v) || unknown(v) ? LIGHT.map(i => topUp(i, 1)) : []),
                        ...(before(4)(v) || unknown(v) ? [DAGGER, ARROW].map(i => topUp(i, 1)) : []),
                        ...Object.entries(RUNES).map(([item, n]) => topUp(item, n)),
                        meals(10),
                    ],
                ),
            [
                not(indoors),
                did('kit').lt(4),
                not(just('kit')),
                any(
                    lacks,
                    spent,
                    all(did('kit').none, free.lt(1)),
                    // he gives no second key while one lies here
                    all(did('kit').none, keyGiven, needsKey),
                ),
            ],
            {
                retry: 3,
                optionalItems: [KEY, PLANK, 'Nails', 'Hammer', ...LIGHT, DAGGER, ARROW, 'Chaos rune'],
            },
        ),
        // Seers' Village's own, round the corner from the bank.
        op(
            'altar',
            'Altar',
            '^Pray',
            [2694, 3462, 2, 0],
            [prayerPoints.lt(FEW_POINTS), not(indoors), onLand, did('altar').lt(3)],
            {
                skip: 2,
            },
        ),
        eat('room', ANY_FOOD, [any(needsKey, at(4)), free.none, foodHp.some]),

        // ---- Larrissa and the bridge ----
        talk('larrissa', who('Larrissa', DOOR), at(0), {
            ch: ['With what', 'how can I help', "Okay, I'll help", "I'll see what I can do"],
            retry: 5,
        }),
        talk('larrissa-ask', who('Larrissa', DOOR), [at(1), not(fixed), not(unfixed), onLand], {
            ch: ["I'll see what I can do"],
        }),
        stage(
            [at(1), not(fixed), unfixed, onLand],
            ...(
                [
                    ['west', west, 2595, 2596],
                    ['east', east, 2599, 2598],
                ] as const
            ).map(([side, done, stand, on]) =>
                use(`plank-${side}`, PLANK, 'Broken bridge', [stand, 3608, 0, 0], not(done), {
                    on: [on, 3608],
                    expect: 'makeshift walkway|already fixed this half',
                }),
            ),
        ),

        // ---- the key, over the rocks and back ----
        stage(
            [at(1), needsKey],
            go('to-coast', { x: 2544, z: 3570, level: 0 }, inland, { tol: 1 }),
            talk('gunnjorn', who('Gunnjorn', [2540, 3548, 5, 0]), course, { until: inv(KEY).some, retry: 5 }),
            ...twice('pipe-in', (n, turn) =>
                op(n, 'Obstacle pipe', 'Squeeze-through', [2552, 3561, 0, 0], [yard, turn], {
                    on: [2552, 3559],
                    ...PASS,
                }),
            ),
            op('gate-in', 'Gate', 'Open', [2545, 3570, 1, 0], any(rocks, coast), { on: [2545, 3570], ...PASS }),
            ...jump(
                'rock-south',
                [2514, 3616],
                [2514, 3615],
                [not(inland), not(rocks), not(coast), not(yard), not(course)],
            ),
        ),
        stage(
            not(all(at(1), needsKey)),
            ...twice('pipe-out', (n, turn) =>
                op(n, 'Obstacle pipe', 'Squeeze-through', [2552, 3558, 0, 0], [course, turn], {
                    on: [2552, 3559],
                    ...PASS,
                }),
            ),
            op('gate-out', 'Gate', 'Open', [2546, 3570, 1, 0], yard, { on: [2545, 3570], ...PASS }),
            ...jump('rock-north', [2522, 3599], [2522, 3600], [coast]),
        ),

        // ---- the light ----
        op('unlock', 'Doorway', 'Walk-through', [...DOOR], [at(1), KEY], {
            on: [2509, 3636],
            expect: 'unlock the Lighthouse front door',
        }),
        op('enter', 'Doorway', 'Walk-through', [...DOOR], [any(at(1), at(2), at(3), at(4)), not(indoors)], {
            on: [2509, 3636],
            until: inside,
        }),
        stage(
            [at(2), inside],
            stairs2('up-1', 'Climb-up', [2442, 4600, 0], [floor(0)]),
            stairs2('up-2', 'Climb-up', [2442, 4600, 1], [floor(1)]),
            ...LIGHT.map((item, i) =>
                use(
                    `light-${['tar', 'lens', 'torch'][i]}`,
                    item,
                    'Lighting mechanism',
                    [2443, 4599, 4, 2],
                    [floor(2), not(lit[i]!)],
                    {
                        on: [2443, 4599],
                        expect: LIT[i]![1].source,
                    },
                ),
            ),
        ),

        // ---- down to Jossik ----
        stage(
            any(at(3), at(4)),
            stairs2('down-2', 'Climb-down', [2506, 3641, 2], [lampRoom]),
            stairs2('down-top', 'Climb-down', [2442, 4601, 2], [inside, floor(2)]),
            stairs2('down-1', 'Climb-down', [2442, 4600, 1], [inside, floor(1)]),
            ladder('down-ladder', [2445, 4604, 0], [inside, floor(0)]),
            stage(
                wallRoom,
                ...WALL.map(w =>
                    use(`wall-${w[0]}`, w[1], 'Strange wall', [2514, 4626, 1, 1], [not(placed(w)), w[1]], {
                        on: [2514, 4627],
                        ch: ['Yes'],
                    }),
                ),
                // The walker opens it on its way as well.
                op('wall-open', 'Strange wall', 'Open', [2515, 4626, 1, 1], [], {
                    until: behindWall,
                    on: [2516, 4627],
                    ...PASS,
                }),
            ),
            ladder('down-cave', [2515, 4630, 1], [behindWall]),
            // Each comes up out of the water some ticks after the talk or the other's death.
            task(
                'comes',
                wait,
                { ticks: 25, inFight: true },
                [cave, not(ready), any(rising, just('jossik'), just('jr'), just('calm'))],
                {
                    until: ready,
                },
            ),
            talk('jossik', who('Jossik', [2518, 4633, 2, 0]), [cave, not(foe)], { retry: 6 }),
        ),
    ],
});
