// Fishing Contest (server scripts: quests/quest_fishingcompo/scripts/, areas/area_white_wolf_mountain/scripts/mountain_dwarf.rs2,
// areas/area_seers/scripts/{mcgrubors_wood,hemenster/bonzo}.rs2; varp fishingcompo 0 -> 1 started -> 2 in_comp -> 3 garlic_comp ->
// 4 won_comp -> complete). The Mountain dwarf (2821,3487) gives the Fishing pass after the "friend" chain; red vine worms come from
// the Vines in McGrubor's Wood (~2627-2633, 3492-3499, Check with a spade held, one worm each); Morris at the Hemenster gate
// (2642,3441) checks the pass; Bonzo (2641,3439) takes 5 gp; garlic used on a Wall Pipe (2636-2638,3446) moves the Sinister
// Stranger off the pipes spot; the Fishing spot by the pipes (2637,3444) with a worm gives a giant carp (each cast eats a worm,
// the 3rd catch makes Bonzo hand over the trophy); the trophy to the dwarf completes it.
// Start save: lib:fishing-contest-start (Fishing 15, Fishing rod, Spade, Garlic, 100 coins, at 2810,3480).
// Restart-safe: gates read held items and position, never run counts (except the one-shot Bonzo entry).
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, dialog, F, interactUse, locOp, openLoc, talkTo, tile, walk } from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { box, dialogOpen, has, inCombat as fighting, lastIs, px, pz } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';

const ID = 'fishingcompo';
const WORMS = 6;
const n = (v: PlanView, name: string) => v.inv(name);
const inside = (v: PlanView) => box(v, 2625, 2642, 3430, 3450);
const inWood = (v: PlanView) => box(v, 2620, 2661, 3485, 3503);
const nearRail = (v: PlanView) => Math.abs(px(v) - 2664) <= 4 && Math.abs(pz(v) - 3500) <= 4;
const out = (v: PlanView) => px(v) >= 2663 && pz(v) >= 3475;
const pass = (v: PlanView) => n(v, 'Fishing pass');
const worms = (v: PlanView) => n(v, 'Red vine worm');
const trophy = (v: PlanView) => n(v, 'Fishing trophy');
const M3 = { maxFails: 3 };

const dwarf = { npc: '^Mountain Dwarf$', at: at(2821, 3487, 2) };
/** One defend phase per attacker in the wood, the same fight but its target. */
const defend = (name: string, target: string) =>
    phase(
        combat,
        {
            target,
            skill: 'Strength',
            allowMaxed: true,
            targetRange: 'visible',
            area: { x: 2655, z: 3485, radius: 40 },
            food: ['Swordfish'],
            eatBelow: 0.5,
            maxLevelGap: 20,
        },
        { name, when: v => fighting(v), until: v => !fighting(v), ...F(4) },
    );
const squeeze = (name: string, atX: number, when: (v: PlanView) => boolean) =>
    locOp(name, '^Loose Railing$', '^Squeeze-through$', at(atX, 3500), when, M3);

export default questPlan(ID, {
    name: 'fishing-contest',
    description:
        'Fishing Contest: dwarf start, red vine worms from McGrubor Wood, Morris gate, Bonzo entry, garlic in the pipe, fish giant carp at the pipes, trophy to the dwarf.',
    // The quest tab and the pass, worms, garlic and trophy: fishing and digging cycles do not count.
    progress: v =>
        progressFlags(v, ID, [
            ['pass', w => pass(w) > 0],
            ['worms', w => worms(w) >= WORMS],
            ['garlic', w => has(w, 'Garlic')],
            ['inside', inside],
            ['trophy', w => trophy(w) > 0],
        ]),
    phases: [
        dialog('dialog', v => dialogOpen(v), { onFail: 'continue' }),
        defend('defend-forester', 'Forester'),
        defend('defend-guard', 'Guard dog'),
        talkTo('turn-in', { ...dwarf }, v => trophy(v) > 0, M3),
        phase(
            interact,
            {
                target: 'npc',
                name: '^Fishing spot$',
                option: '^Fish$',
                expect: 'You catch',
                tile: tile(2637, 3444),
                at: at(2637, 3443),
            },
            {
                name: 'fish',
                when: v =>
                    inside(v) && (v.runs('garlic') > 0 || n(v, 'Garlic') === 0) && worms(v) > 0 && trophy(v) === 0,
                ...F(4),
            },
        ),
        interactUse(
            'garlic',
            '^Garlic$',
            '^Wall Pipe$',
            at(2637, 3444),
            v => inside(v) && has(v, 'Garlic') && v.runs('bonzo') > 0 && v.runs('garlic') === 0,
            M3,
        ),
        talkTo(
            'bonzo',
            { npc: '^Bonzo$', at: at(2640, 3439) },
            v => inside(v) && has(v, 'Garlic') && v.runs('bonzo') === 0,
            M3,
            { choices: ["I'll enter the competition"] },
        ),
        openLoc(
            'gate',
            '^Gate$',
            at(2644, 3441),
            v => !inside(v) && !inWood(v) && !out(v) && pass(v) > 0 && worms(v) >= WORMS && trophy(v) === 0,
            M3,
            tile(2642, 3441),
        ),
        // The view lags a step after a squeeze: walk on from the railing before the next choice.
        walk('settle-in', { x: 2658, z: 3500 }, v => lastIs(v, 'squeeze-in'), undefined, { tolerance: 1 }),
        walk('settle-out', { x: 2664, z: 3500 }, v => lastIs(v, 'squeeze-out'), undefined, { tolerance: 1 }),
        // Out of the wood the way in, in reverse, so the walker never plans through the locked gate (2649-2650,3469).
        walk('exit', { x: 2675, z: 3465 }, v => out(v) && !inside(v) && worms(v) >= WORMS && pass(v) > 0, M3, {
            tolerance: 2,
            waypoints: [{ x: 2680, z: 3485 }],
        }),
        locOp(
            'dig',
            '^Vine$',
            '^Check$',
            at(2630, 3495, 6),
            v => pass(v) > 0 && worms(v) < WORMS && inWood(v),
            { maxFails: 6 },
            { expect: 'You find a red vine worm' },
        ),
        squeeze('squeeze-out', 2660, v => inWood(v) && worms(v) >= WORMS && !lastIs(v, 'squeeze-out')),
        // The Forester's gate (2649,3469) is locked, so the walker must come to the railing around the east side.
        walk(
            'approach',
            { x: 2664, z: 3500 },
            v => pass(v) > 0 && worms(v) < WORMS && !inWood(v) && !inside(v) && !nearRail(v),
            M3,
            {
                tolerance: 1,
                waypoints: [
                    { x: 2675, z: 3465 },
                    { x: 2680, z: 3485 },
                ],
            },
        ),
        squeeze(
            'squeeze-in',
            2664,
            v => pass(v) > 0 && worms(v) < WORMS && !inWood(v) && !inside(v) && !lastIs(v, 'squeeze-in'),
        ),
        talkTo('start', dwarf, v => pass(v) === 0 && v.quest(ID) !== 'done' && trophy(v) === 0, undefined, {
            choices: [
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
