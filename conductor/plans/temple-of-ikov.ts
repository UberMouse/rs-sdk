import { upTo } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    bank,
    type Cond,
    down,
    drop,
    fight,
    flee,
    get,
    go,
    held,
    inBox,
    inCombat,
    inv,
    not,
    op,
    open,
    questSteps,
    search,
    stage,
    stairs,
    started,
    talk,
    task,
    up,
    useEach,
    wear,
    who,
    worn,
} from '@conductor/plans/lib/quest-steps';
import { px, pz } from '@conductor/plans/lib/view';
import items from '@conductor/tasks/items';

const ID = 'ikov';
const FOOD = ['Swordfish'];
const done: Cond = v => v.questDone(ID);
const questOn = started(ID);
// Unlike lib/view's nearNpc, only an NPC in combat within 3 tiles: the one fighting the bot.
const fightingNpc =
    (re: RegExp): Cond =>
    v =>
        v.state.nearbyNpcs.some(n => re.test(n.name) && n.inCombat && n.distance <= 3);
const npcNear =
    (re: RegExp, dist: number): Cond =>
    v =>
        v.state.nearbyNpcs.some(n => re.test(n.name) && n.distance <= dist);
// The player's x against `n`.
const x = {
    lt:
        (n: number): Cond =>
        v =>
            px(v) < n,
    le:
        (n: number): Cond =>
        v =>
            px(v) <= n,
    gt:
        (n: number): Cond =>
        v =>
            px(v) > n,
    ge:
        (n: number): Cond =>
        v =>
            px(v) >= n,
};
const manhattan =
    (cx: number, cz: number, r: number): Cond =>
    v =>
        Math.abs(px(v) - cx) + Math.abs(pz(v) - cz) <= r;

const underground: Cond = v => pz(v) > 5000;
const startRoom = all(underground, v => pz(v) >= 9780);
const southCave = all(underground, v => pz(v) < 9780);
const bootsOn = worn(/^boots of lightness$/i);
const noBoots = [not(bootsOn), '!Boots of lightness'];

const webClosed: Cond = v =>
    v.state.nearbyLocs.some(
        l => /^web$/i.test(l.name) && l.x === 2654 && l.z === 9766 && l.options.some(o => /slash/i.test(o)),
    );
const nearWeb = manhattan(2654, 9765, 3);

const ARROWS = 30;
const ice = (v: Parameters<Cond>[0]) =>
    v.inv('Ice arrows') + v.state.equipment.filter(i => /^ice arrows$/i.test(i.name)).reduce((a, i) => a + i.count, 0);
const arrowsShort: Cond = v => ice(v) < ARROWS;
const arrowsFull: Cond = v => ice(v) >= ARROWS;
const lever = inv('Lever');
const fish = inv('Swordfish');
const roots = inv('Limpwurt root');
const mendedLever: Cond = v =>
    v.state.nearbyLocs.some(
        l => /^lever$/i.test(l.name) && l.x === 2671 && l.z === 9804 && l.options.some(o => /^pull$/i.test(o)),
    );
const atBracket = manhattan(2671, 9805, 8);
// The temple proper, past the Fire Warrior's door and Winelda's teleport.
const inTemple = all(underground, v => pz(v) >= 9857, not(all(x.ge(2640), x.le(2660), v => pz(v) <= 9869)));
const hasArmadyl = any('Armadyl pendant', worn(/^armadyl pendant$/i));
const needFish = all(bootsOn, arrowsShort, fish.le(9), roots.le(19), not(hasArmadyl));
const needRoots = all(arrowsFull, roots.le(19));
// The lava bridge before the lever room needs weight below zero (about five swordfish with the boots), so the first
// trip is made light; the ice spiders at the chests then eat a lot, so the fish are restocked once the lever is pulled.
// At the bracket with no lever and no mended lever left: it was fitted and pulled (the client keeps no trace of it), and
// the way east to the chests is open.
const leverDone = all(underground, needFish, atBracket, x.le(2690), lever.none, not(mendedLever));
const lowFoodEast = all(underground, bootsOn, arrowsShort, fish.le(1), x.gt(2690));
const sweeping = all(
    arrowsShort,
    roots.le(19),
    not(inTemple),
    underground,
    bootsOn,
    lever.none,
    not(leverDone),
    fish.some,
    not(mendedLever),
    any(x.gt(2690), atBracket, fish.ge(7)),
);
const leverFetch = all(
    bootsOn,
    lever.none,
    underground,
    arrowsShort,
    x.lt(2690),
    not(atBracket),
    not(mendedLever),
    fish.le(6),
    roots.le(19),
    not(inTemple),
);
// The lever room is entered from the start room's west side; from the far side of the fear gate it reads unreachable.
const leverCutOff: Cond = v => v.state.groundItems.some(i => /^lever$/i.test(i.name) && i.reachable === false);

// After the chests: the roots are in the pack and the ice arrows held.
const armed = roots.ge(20);
// The corridor south of the Fire Warrior's door, and the rooms north of it.
const corridor = all(underground, inBox(2636, 2656, 9857, 9869));
const northRooms = all(underground, x.ge(2620), x.le(2700), v => pz(v) >= 9871);
const onLever: Cond = v => Math.abs(px(v) - 2665) <= 1 && Math.abs(pz(v) - 9855) <= 1;
const nearLever = manhattan(2665, 9853, 5);
const trapStage = all(armed, underground, not(corridor), not(northRooms));
const groundIce: Cond = v => v.state.groundItems.some(i => /^ice arrows$/i.test(i.name));
const lowHp: Cond = v => (v.state.player?.hp ?? 99) < (v.state.player?.maxHp ?? 99) * 0.45 && fish(v) === 0;
const guardiansNear: Cond = v =>
    v.state.nearbyNpcs.some(n => /^Guardian of Armadyl$/i.test(n.name) && n.distance <= 8 && n.reachable === true);
const warriorNear = npcNear(/^Fire Warrior of Lesarkus$/i, 14);
const luciensPendant = worn(/^pendant of lucien$/i);

// The six chests (the arrows sit in one at a time), in the order of a short loop; the stand tile is north of each.
const CHESTS = [
    { x: 2710, z: 9850 },
    { x: 2719, z: 9838 },
    { x: 2738, z: 9835 },
    { x: 2745, z: 9821 },
    { x: 2747, z: 9848 },
    { x: 2729, z: 9850 },
];
const chestOf = (k: number) => CHESTS[k] ?? { x: 0, z: 0 };
const chestAt =
    (k: number, name: RegExp): Cond =>
    v =>
        v.state.nearbyLocs.some(l => name.test(l.name) && l.x === chestOf(k).x && l.z === chestOf(k).z);
const nearChestK = (k: number) => manhattan(chestOf(k).x, chestOf(k).z, 3);
const nearAnyChest = any(...CHESTS.map((_, k) => nearChestK(k)));
// The chests stand in gaps of the cave walls; the walk to within 3 tiles lands on whichever side is reachable and the server walks the rest.
const stand = (k: number) => ({ x: chestOf(k).x, z: chestOf(k).z, tolerance: 3 });
// A fight breaks the loop: walk on from the chest nearest to where the bot stands.
const nearestChest =
    (k: number): Cond =>
    v =>
        (CHESTS.map((c, i) => ({ i, d: Math.abs(px(v) - c.x) + Math.abs(pz(v) - c.z) })).sort((a, b) => a.d - b.d)[0]
            ?.i ?? 0) === k;
const BANK = { x: 2655, z: 3283, radius: 10 };

const RANGED = { skill: 'Ranged', weapon: 'Yew shortbow', food: FOOD, maxLevelGap: 80 } as const;
const defend = (name: string) =>
    fight(
        `defend-${name.toLowerCase().replace(/ /g, '-')}`,
        name,
        [2660, 9815, 70],
        [not(done), inCombat, fightingNpc(new RegExp(`^${name}$`, 'i')), 'Swordfish'],
        {
            until: not(inCombat),
            skip: 10,
            p: {
                ...RANGED,
                ammo: 'Rune arrow',
                loot: ['Rune arrow'],
                prayers: name === 'Ice spider' ? [] : ['Protect from Melee'],
            },
        },
    );

export default questSteps(ID, {
    name: 'temple-of-ikov',
    description: 'Temple of Ikov (draft).',
    fails: { skip: 25 },
    // The quest tab, the boots, lever, arrows, roots and pendant of the quest in order, and the place; the fish and the
    // arrows and roots gathered are no progress until the full set is held.
    progress: v =>
        [
            v.quest(ID),
            held('Boots of lightness')(v) || bootsOn(v) ? 'boots' : '',
            lever.some(v) || mendedLever(v) ? 'lever' : '',
            mendedLever(v) ? 'mended' : '',
            arrowsFull(v) ? 'arrows' : '',
            armed(v) ? 'roots' : '',
            hasArmadyl(v) ? 'pendant' : '',
            inTemple(v) ? 'temple' : startRoom(v) ? 'start-room' : southCave(v) ? 'south-cave' : '',
        ].join('|'),
    steps: [
        defend('Skeleton'),
        defend('Giant bat'),
        defend('Scorpion'),
        defend('Ice spider'),
        wear(
            'wear-pendant',
            ['^Pendant of lucien$'],
            ['Pendant of lucien', not(hasArmadyl), not(all(inTemple, roots.le(19)))],
        ),
        wear('wear-boots', ['^Boots of lightness$'], 'Boots of lightness'),
        stairs('stairs-up', 'Stairs', 'Climb-up', [2638, 9763, 2], [bootsOn, southCave]),
        stage(
            noBoots,
            go('to-web', { x: 2653, z: 9764 }, [southCave, webClosed, not(nearWeb)], { tol: 1 }),
            // A slash cuts the web half the time and a miss changes nothing the idle rail sees, so the knife is used three times in a row.
            useEach('web', ['Knife', 'Knife', 'Knife'], 'Web', undefined, [southCave, webClosed], { on: [2654, 9766] }),
            get('boots', [2654, 9767, 2], [{ item: 'Boots of lightness', count: 1 }], [southCave, not(webClosed)]),
            stairs('stairs-down', 'Stairs', 'Climb-down', [2654, 9808], [startRoom, 'Lit candle']),
        ),
        stage(
            sweeping,
            CHESTS.flatMap((c, k) => [
                op(
                    `chest-open-${k}`,
                    'Closed chest',
                    'Open',
                    stand(k),
                    [nearChestK(k), chestAt(k, /^closed chest$/i)],
                    {
                        on: c,
                        unreachable: true,
                    },
                ),
                search(`chest-search-${k}`, 'Open chest', stand(k), [nearChestK(k), chestAt(k, /^open chest$/i)], {
                    on: c,
                    expect: 'found',
                    skip: 300,
                }),
                go(`chest-next-${k}`, stand((k + 1) % CHESTS.length), [nearChestK(k), chestAt(k, /^open chest$/i)], {
                    tol: 3,
                }),
            ]),
            CHESTS.map((_, k) => go(`to-chest-${k}`, stand(k), [not(nearAnyChest), nearestChest(k)], { tol: 3 })),
        ),
        op('pull', 'Lever', 'Pull', [2671, 9805], [lever.none, underground, mendedLever], {
            on: [2671, 9804],
            unreachable: true,
        }),
        useEach('bracket', ['Lever'], 'Lever bracket', [2672, 9805], [lever.some, underground], { on: [2671, 9804] }),
        go('to-lever', { x: 2654, z: 9809 }, [leverFetch, leverCutOff], { tol: 2 }),
        get('lever', [2637, 9819, 6], [{ item: 'Lever', count: 1 }], leverFetch),
        bank(
            'roots',
            BANK,
            { keep: ['Coins', 'Ice arrows'], take: [upTo('Limpwurt root', 20), upTo('Swordfish', 5)] },
            [not(underground), needRoots],
        ),
        bank('restock', BANK, { keep: ['Coins', 'Swordfish', 'Ice arrows'], take: [upTo('Swordfish', 14)] }, [
            needFish,
            not(underground),
        ]),
        // The dark stairs are done with: dropping the candle is also the change of state the idle rail wants before the climb.
        drop('drop-candle', [{ item: 'Lit candle', count: 1 }], [leverDone, 'Lit candle']),
        up('ladder-up', [2677, 9804], [underground, any(needRoots, lowFoodEast, all(leverDone, '!Lit candle'))]),
        down('ladder-down', [2677, 3404], [questOn, not(underground), not(hasArmadyl), not(needFish), not(needRoots)]),
        // Out of food and under half health near the warrior: get out of its range (6 tiles) before anything else.
        flee('warrior-retreat', { x: 2665, z: 9852 }, [underground, warriorNear, lowHp], { tol: 2 }),
        // --- the Fire Warrior: the door opens only after the trap lever (searched with Thieving 42, then pulled) ---
        fight(
            'fire-warrior',
            'Fire Warrior of Lesarkus',
            [2646, 9866, 12],
            [underground, warriorNear, (v => ice(v) > 0) as Cond, not(lowHp)],
            {
                skip: 25,
                p: {
                    ...RANGED,
                    ammo: 'Ice arrows',
                    eatBelow: 0.5,
                    loot: ['Ice arrows'],
                    // Its fire blast is a spell: Protect from Magic stops it.
                    prayers: ['Protect from Magic'],
                },
            },
        ),
        get(
            'ice-pickup',
            [2646, 9866, 5],
            [{ item: 'Ice arrows', count: ARROWS }],
            [corridor, not(warriorNear), arrowsShort, groundIce, not(lowHp)],
        ),
        open('fire-door', 'Door', [2646, 9868], [corridor, not(warriorNear)], { on: [2646, 9870] }),
        stage(
            [northRooms, roots.ge(20), x.lt(2662)],
            talk('winelda-1', who('Winelda', [2656, 9873, 2]), { ch: ['Yes I do'] }),
            talk('winelda-2', who('Winelda', [2656, 9873, 2])),
        ),
        stage(
            trapStage,
            op('trap-pull', 'Lever', 'Pull', undefined, onLever, { on: [2665, 9855], expect: 'never' }),
            go('to-fire-door', { x: 2646, z: 9868 }, onLever, { tol: 1 }),
            op('trap-search', 'Lever', 'Search for traps', [2665, 9853], [nearLever, not(onLever)], {
                on: [2665, 9855],
                unreachable: true,
                expect: 'disable the trap',
            }),
            go('to-trap-lever', { x: 2665, z: 9852 }, not(nearLever), { tol: 2 }),
        ),
        // The key opens the temple's way out (the surface door); the secret wall at (2643,9892) leads to the Guardians.
        // A scuffle with a passing skeleton or demon fails a pickup once; the twin phase tries again.
        stage(
            [inTemple, roots.le(19)],
            ['key', 'key-again'].map(name =>
                get(name, [2628, 9859, 3], [{ item: 'Shiny key', count: 1 }], ['!Shiny key', not(hasArmadyl)]),
            ),
            op('wall', 'Wall', 'Push', [2644, 9892], ['Shiny key', not(hasArmadyl), not(guardiansNear)], {
                on: [2643, 9892],
            }),
        ),
        up('temple-ladder', [2659, 9891], [underground, hasArmadyl]),
        // --- the Guardians of Armadyl (the Armadyl ending): the Lucien pendant must be off or they attack ---
        wear('wear-armadyl', ['^Armadyl pendant$'], 'Armadyl pendant'),
        stage(
            [inTemple, roots.le(19)],
            talk(
                'guardian',
                who('Guardian of Armadyl', [2646, 9899, 3]),
                [not(luciensPendant), not(hasArmadyl), 'Shiny key', guardiansNear],
                { ch: ['seek the Staff', 'Lucien will give me', 'yearly bath', "I'll help"] },
            ),
            task('pendant-off', items, { unequip: ['^Pendant of lucien$'] }, luciensPendant),
        ),
        // --- the Armadyl ending: Lucien (north of Varrock) falls to anyone wearing the Armadyl pendant ---
        fight(
            'lucien-fight',
            'Lucien',
            [3176, 3476, 8],
            [not(underground), x.gt(3100), worn(/^armadyl pendant$/i), npcNear(/^Lucien$/i, 12)],
            { skip: 25, p: { ...RANGED, ammo: 'Rune arrow' } },
        ),
        // The temple stands inside McGrubor's Wood: its gate is locked from the inside, the loose railing is the way out.
        op(
            'wood-railing',
            'Loose Railing',
            'Squeeze-through',
            [2661, 3500],
            [not(underground), hasArmadyl, x.lt(2662), v => pz(v) >= 3460 && pz(v) < 3520],
            { on: [2662, 3500] },
        ),
        go('to-lucien', { x: 3176, z: 3479 }, [not(underground), hasArmadyl, not(npcNear(/^Lucien$/i, 12))], {
            tol: 3,
        }),
        talk('lucien', who('Lucien', [2573, 3321, 2]), [not(questOn), not(done)], { ch: ['mighty hero', 'laugh'] }),
    ],
});
