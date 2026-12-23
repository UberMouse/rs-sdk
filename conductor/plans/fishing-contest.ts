// Fishing Contest (server scripts: quests/quest_fishingcompo/scripts/, areas/area_white_wolf_mountain/scripts/mountain_dwarf.rs2,
// areas/area_seers/scripts/{mcgrubors_wood,hemenster/bonzo}.rs2; varp fishingcompo 0 -> 1 started -> 2 in_comp -> 3 garlic_comp ->
// 4 won_comp -> complete). The Mountain dwarf (2821,3487) gives the Fishing pass after the "friend" chain; red vine worms come from
// the Vines in McGrubor's Wood (~2627-2633, 3492-3499, Check with a spade held, one worm each); Morris at the Hemenster gate
// (2642,3441) checks the pass; Bonzo (2641,3439) takes 5 gp; garlic used on a Wall Pipe (2636-2638,3446) moves the Sinister
// Stranger off the pipes spot; the Fishing spot by the pipes (2637,3444) with a worm gives a giant carp (each cast eats a worm,
// the 3rd catch makes Bonzo hand over the trophy); the trophy to the dwarf completes it.
// Start save: lib:fishing-contest-start (Fishing 15, Fishing rod, Spade, Garlic, 100 coins, at 2810,3480).
// Restart-safe: gates read held items and position, never run counts (except the one-shot Bonzo entry).
import {
    all,
    any,
    type Cond,
    fight,
    finished,
    go,
    inBox,
    inCombat,
    inv,
    just,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    ran,
    talk,
    task,
    use,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import interact from '@conductor/tasks/interact';

const ID = 'fishingcompo';
const WORMS = 6;
const inside = inBox(2625, 2642, 3430, 3450);
const inWood = inBox(2620, 2661, 3485, 3503);
const nearRail = within(2664, 3500, 4);
const out = all(posX.ge(2663), posZ.ge(3475));
const pass = inv('Fishing pass');
const worms = inv('Red vine worm');
const trophy = inv('Fishing trophy');
/** The pass in hand and the worms still to dig. */
const digging = [pass.some, worms.lt(WORMS)];

const dwarf = who('Mountain Dwarf', [2821, 3487, 2]);
/** One defend phase per attacker in the wood, the same fight but its target. */
const defend = (name: string, target: string) =>
    fight(name, target, { x: 2655, z: 3485, radius: 40 }, inCombat, {
        p: {
            skill: 'Strength',
            allowMaxed: true,
            targetRange: 'visible',
            food: ['Swordfish'],
            eatBelow: 0.5,
            maxLevelGap: 20,
        },
        until: not(inCombat),
        skip: 4,
    });
const squeeze = (name: string, atX: number, when: Cond[]) =>
    op(name, 'Loose Railing', 'Squeeze-through', [atX, 3500], when);

export default questSteps(ID, {
    name: 'fishing-contest',
    description:
        'Fishing Contest: dwarf start, red vine worms from McGrubor Wood, Morris gate, Bonzo entry, garlic in the pipe, fish giant carp at the pipes, trophy to the dwarf.',
    dialog: true,
    fails: { retry: 3 },
    // The quest tab and the pass, worms, garlic and trophy: fishing and digging cycles do not count.
    flags: { pass: pass.some, worms: worms.ge(WORMS), garlic: 'Garlic', inside, trophy: trophy.some },
    steps: [
        defend('defend-forester', 'Forester'),
        defend('defend-guard', 'Guard dog'),
        talk('turn-in', dwarf, trophy.some),
        task(
            'fish',
            interact,
            {
                target: 'npc',
                name: '^Fishing spot$',
                option: '^Fish$',
                expect: 'You catch',
                tile: { x: 2637, z: 3444 },
                at: { x: 2637, z: 3443, tolerance: 1 },
            },
            [inside, any(ran('garlic').some, '!Garlic'), worms.some, trophy.none],
            { skip: 4 },
        ),
        use('garlic', 'Garlic', 'Wall Pipe', [2637, 3444], [inside, 'Garlic', ran('bonzo').some, ran('garlic').none]),
        talk('bonzo', who('Bonzo', [2640, 3439]), [inside, 'Garlic', ran('bonzo').none], {
            ch: ["I'll enter the competition"],
        }),
        open(
            'gate',
            'Gate',
            [2644, 3441],
            [not(inside), not(inWood), not(out), pass.some, worms.ge(WORMS), trophy.none],
            { on: [2642, 3441] },
        ),
        // The view lags a step after a squeeze: walk on from the railing before the next choice.
        go('settle-in', [2658, 3500], just('squeeze-in'), { bare: true, tol: 1 }),
        go('settle-out', [2664, 3500], just('squeeze-out'), { bare: true, tol: 1 }),
        // Out of the wood the way in, in reverse, so the walker never plans through the locked gate (2649-2650,3469).
        go('exit', [2675, 3465], [out, not(inside), worms.ge(WORMS), pass.some], {
            tol: 2,
            p: { waypoints: [{ x: 2680, z: 3485 }] },
        }),
        op('dig', 'Vine', 'Check', [2630, 3495, 6], [...digging, inWood], {
            retry: 6,
            expect: 'You find a red vine worm',
        }),
        squeeze('squeeze-out', 2660, [inWood, worms.ge(WORMS), not(just('squeeze-out'))]),
        // The Forester's gate (2649,3469) is locked, so the walker must come to the railing around the east side.
        go('approach', [2664, 3500], [...digging, not(inWood), not(inside), not(nearRail)], {
            tol: 1,
            p: {
                waypoints: [
                    { x: 2675, z: 3465 },
                    { x: 2680, z: 3485 },
                ],
            },
        }),
        squeeze('squeeze-in', 2664, [...digging, not(inWood), not(inside), not(just('squeeze-in'))]),
        talk('start', dwarf, [pass.none, not(finished(ID)), trophy.none], {
            bare: true,
            ch: [
                'wondering what was down',
                'Why not',
                'If you were my friend',
                "let's be friends",
                'how am I meant',
                'Fortunately',
            ],
        }),
    ],
});
