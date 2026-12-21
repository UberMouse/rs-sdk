// Hazeel Cult, Carnillean (good) side (server/content/scripts/quests/quest_hazeelcult, quest id hazeelcult, varps
// hazeelcultquest 0-9, hazeelcult_valves, hazeelcult_side).
// Route: Ceril (mansion, 2565,3271) starts it; Clivet in the sewer cave (cave entrance 2585,3233 -> sewer 2570,9682) is refused
// ("You're crazy"), which sets side good and removes him; the five surface sewer valves are set (1,2,4,5 Turn-right, 3 Turn-left;
// the bits are cumulative so the raft only reaches the hideout with all five); the raft at (2567,9679) takes the bot to the
// hideout (2606,9692); Alomone (level 13, 2609,9670) is killed and drops the Carnillean armour; the raft back to the entrance,
// the stairs up (2570,9683 -> 2587,3237), Ceril UPSTAIRS (level 1, 2573,3268: on level 0 he says "come upstairs" and stops)
// takes the armour, then the cupboard at (2573,3267) (Open, then Search with Ceril and Jones near) accuses Jones: quest done.
// The evil side needs the poison on the kitchen range, the amulet, the same valves, the crate key, the chest scroll and a
// second raft trip: longer, so this plan takes the fight (Alomone is weak).
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, F, locOp, openLoc, search, stairs, talkTo, tile, walk } from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { has, lvl, nearNpc, px, pz, ran, started } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const ID = 'hazeelcult';
const underground = (v: PlanView) => pz(v) >= 9000;
const surface = (v: PlanView) => !underground(v);
const hasArmour = (v: PlanView) => has(v, 'Carnillean armour');
const valvesSet = (v: PlanView) => ran(v, 'valve5');
const gaveArmour = (v: PlanView) => ran(v, 'give-armour');
const clivetDone = (v: PlanView) => ran(v, 'clivet') || ran(v, 'stairs-up-valves');
const clivetNear = (v: PlanView) => nearNpc(v, /^Clivet$/i);
const atHideout = (v: PlanView) => underground(v) && px(v) >= 2595 && pz(v) < 9700;
const alomoneNear = (v: PlanView) => nearNpc(v, /^Alomone$/i);
const atEntrance = (v: PlanView) => underground(v) && px(v) < 2580;
const M3 = { maxFails: 3 };
const CUPBOARD = tile(2573, 3267, 1);
const AT_CUPBOARD = at(2574, 3267, 1, 1);

const VALVE = (n: number, x: number, z: number, option: string) =>
    locOp(
        `valve${n}`,
        '^Sewer valve$',
        option,
        at(x, z, 2),
        v => surface(v) && clivetDone(v) && v.runs(`valve${n}`) === 0 && (n === 1 || ran(v, `valve${n - 1}`)),
        F(8),
        { tile: tile(x, z) },
    );
const stairsUp = (name: string, when: (v: PlanView) => boolean) =>
    stairs(name, '^Stairs$', '^Climb-up$', at(2570, 9683, 2), when, M3, { tile: tile(2570, 9683) });
const enterCave = (name: string, when: (v: PlanView) => boolean) =>
    locOp(name, '^Cave entrance$', '^Enter$', at(2585, 3233, 2), when, M3);

export default questPlan(ID, {
    name: 'hazeel-cult',
    description:
        'Hazeel Cult, Carnillean side: Ceril, refuse Clivet, five sewer valves, raft, kill Alomone for the armour, raft back, Ceril upstairs, cupboard.',
    requires: {
        'combat able to kill Alomone (level 13)': v => (v.state.player?.combatLevel ?? 0) >= 20,
    },
    // The quest tab and the stages passed (Clivet refused, valves set, armour taken and handed in, cupboard opened).
    progress: v =>
        progressFlags(v, ID, [
            ['clivet', clivetDone],
            ['valves', valvesSet],
            ['armour', hasArmour],
            ['gave', gaveArmour],
            ['cupboard', w => ran(w, 'open-cupboard')],
        ]),
    phases: [
        // --- the end: Jones exposed in the cupboard upstairs ---
        search(
            'search-cupboard-wait',
            '^Cupboard$',
            CUPBOARD,
            AT_CUPBOARD,
            undefined,
            v => gaveArmour(v) && ran(v, 'open-cupboard') && v.runs('search-cupboard-wait') === 0,
            F(4),
        ),
        search(
            'search-cupboard',
            '^Cupboard$',
            CUPBOARD,
            AT_CUPBOARD,
            undefined,
            v => gaveArmour(v) && ran(v, 'open-cupboard') && ran(v, 'search-cupboard-wait'),
            M3,
        ),
        openLoc(
            'open-cupboard',
            '^Cupboard$',
            AT_CUPBOARD,
            v => gaveArmour(v) && v.runs('open-cupboard') === 0,
            M3,
            CUPBOARD,
        ),
        talkTo(
            'give-armour',
            { npc: '^Ceril Carnillean$', at: at(2573, 3268, 2, 1) },
            v => hasArmour(v) && surface(v) && !gaveArmour(v),
            M3,
            { choices: [] },
        ),
        // --- back from the hideout ---
        stairsUp('stairs-up', v => atEntrance(v) && hasArmour(v)),
        locOp('raft-back', '^Raft$', '^Board$', at(2606, 9691, 2), v => atHideout(v) && hasArmour(v), M3),
        walk('to-alomone', { x: 2608, z: 9673 }, v => atHideout(v) && !hasArmour(v) && !alomoneNear(v), M3, {
            tolerance: 2,
        }),
        phase(
            combat,
            {
                target: 'Alomone',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2608, z: 9672, radius: 10 },
                food: ['Swordfish'],
                eatBelow: 0.5,
                loot: ['Carnillean armour'],
                maxLevelGap: 60,
            },
            { name: 'alomone', when: v => atHideout(v) && !hasArmour(v), until: v => hasArmour(v), ...M3 },
        ),
        // --- the valves are set: the raft to the hideout ---
        locOp('raft', '^Raft$', '^Board$', at(2568, 9680, 2), v => atEntrance(v) && valvesSet(v) && !hasArmour(v), M3, {
            tile: tile(2567, 9679),
        }),
        enterCave('enter-cave-2', v => surface(v) && valvesSet(v) && !hasArmour(v) && !gaveArmour(v)),
        VALVE(5, 2609, 3243, '^Turn-right$'),
        VALVE(4, 2597, 3263, '^Turn-right$'),
        VALVE(3, 2585, 3245, '^Turn-left$'),
        VALVE(2, 2572, 3263, '^Turn-right$'),
        VALVE(1, 2562, 3247, '^Turn-right$'),
        // --- the sewer cave: refuse Clivet, then up for the valves ---
        stairsUp('stairs-up-valves', v => atEntrance(v) && !clivetNear(v) && !valvesSet(v) && !hasArmour(v)),
        talkTo('clivet', { npc: '^Clivet$', at: at(2567, 9682, 2) }, v => atEntrance(v) && clivetNear(v), M3, {
            choices: ['What do you mean', "You're crazy"],
        }),
        enterCave('enter-cave', v => surface(v) && started(v, ID) && !clivetDone(v)),
        // --- the start ---
        talkTo(
            'ceril',
            { npc: '^Ceril Carnillean$', at: at(2565, 3271, 3) },
            v => v.quest(ID) === 'none' && lvl(v) === 0,
            M3,
            { choices: ["What's wrong", 'Yes, of course'] },
        ),
    ],
});
