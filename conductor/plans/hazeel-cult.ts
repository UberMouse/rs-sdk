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
import {
    all,
    any,
    begun,
    type Cond,
    fight,
    floor,
    go,
    held,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    did,
    ran,
    search,
    stage,
    stairs,
    started,
    talk,
    who,
} from '@conductor/plans/lib/quest-steps';
import { nearNpc } from '@conductor/plans/lib/view';

const ID = 'hazeelcult';
const underground = posZ.ge(9000);
const surface = not(underground);
const hasArmour = held('Carnillean armour');
const valvesSet = ran('valve5').some;
const gaveArmour = did('give-armour').some;
const clivetDone = any(did('clivet').some, did('stairs-up-valves').some);
const clivetNear: Cond = v => nearNpc(v, /^Clivet$/i);
const atHideout = all(underground, posX.ge(2595), posZ.lt(9700));
const alomoneNear: Cond = v => nearNpc(v, /^Alomone$/i);
const atEntrance = all(underground, posX.lt(2580));
const CUPBOARD = [2573, 3267, 1] as const;
const AT_CUPBOARD = [2574, 3267, 1, 1] as const;

const VALVE = (n: number, x: number, z: number, option: string) =>
    op(
        `valve${n}`,
        'Sewer valve',
        option,
        [x, z, 2],
        [surface, clivetDone, ran(`valve${n}`).none, ...(n === 1 ? [] : [ran(`valve${n - 1}`).some])],
        { skip: 8, on: [x, z] },
    );
const stairsUp = (name: string, when: Cond[]) =>
    stairs(name, 'Stairs', 'Climb-up', [2570, 9683, 2], when, { on: [2570, 9683] });
const enterCave = (name: string, when: Cond[]) => op(name, 'Cave entrance', 'Enter', [2585, 3233, 2], when);

export default questSteps(ID, {
    name: 'hazeel-cult',
    description:
        'Hazeel Cult, Carnillean side: Ceril, refuse Clivet, five sewer valves, raft, kill Alomone for the armour, raft back, Ceril upstairs, cupboard.',
    requires: {
        'combat able to kill Alomone (level 13)': v => (v.state.player?.combatLevel ?? 0) >= 20,
    },
    fails: { retry: 3 },
    // The quest tab and the stages passed (Clivet refused, valves set, armour taken and handed in, cupboard opened).
    flags: {
        clivet: clivetDone,
        valves: valvesSet,
        armour: hasArmour,
        gave: gaveArmour,
        cupboard: did('open-cupboard').some,
    },
    steps: [
        // --- the end: Jones exposed in the cupboard upstairs ---
        stage(
            gaveArmour,
            search(
                'search-cupboard-wait',
                'Cupboard',
                AT_CUPBOARD,
                [did('open-cupboard').some, ran('search-cupboard-wait').none],
                { on: CUPBOARD, skip: 4 },
            ),
            search(
                'search-cupboard',
                'Cupboard',
                AT_CUPBOARD,
                [did('open-cupboard').some, ran('search-cupboard-wait').some],
                {
                    on: CUPBOARD,
                },
            ),
            open('open-cupboard', 'Cupboard', AT_CUPBOARD, did('open-cupboard').none, { on: CUPBOARD }),
        ),
        talk('give-armour', who('Ceril Carnillean', [2573, 3268, 2, 1]), [hasArmour, surface, not(gaveArmour)], {
            ch: [],
        }),
        // --- back from the hideout ---
        stairsUp('stairs-up', [atEntrance, hasArmour]),
        op('raft-back', 'Raft', 'Board', [2606, 9691, 2], [atHideout, hasArmour]),
        go('to-alomone', [2608, 9673], [atHideout, not(hasArmour), not(alomoneNear)], { tol: 2 }),
        fight('alomone', 'Alomone', [2608, 9672, 10], [atHideout, not(hasArmour)], {
            p: {
                skill: 'Strength',
                allowMaxed: true,
                food: ['Swordfish'],
                eatBelow: 0.5,
                loot: ['Carnillean armour'],
                maxLevelGap: 60,
            },
            retryUnhurt: 3,
            until: hasArmour,
        }),
        // --- the valves are set: the raft to the hideout ---
        op('raft', 'Raft', 'Board', [2568, 9680, 2], [atEntrance, valvesSet, not(hasArmour)], { on: [2567, 9679] }),
        enterCave('enter-cave-2', [surface, valvesSet, not(hasArmour), not(gaveArmour)]),
        VALVE(5, 2609, 3243, 'Turn-right'),
        VALVE(4, 2597, 3263, 'Turn-right'),
        VALVE(3, 2585, 3245, 'Turn-left'),
        VALVE(2, 2572, 3263, 'Turn-right'),
        VALVE(1, 2562, 3247, 'Turn-right'),
        // --- the sewer cave: refuse Clivet, then up for the valves ---
        stairsUp('stairs-up-valves', [atEntrance, not(clivetNear), not(valvesSet), not(hasArmour)]),
        talk('clivet', who('Clivet', [2567, 9682, 2]), [atEntrance, clivetNear], {
            ch: ['What do you mean', "You're crazy"],
        }),
        enterCave('enter-cave', [surface, started(ID), not(clivetDone)]),
        // --- the start ---
        talk('ceril', who('Ceril Carnillean', [2565, 3271, 3]), [not(begun(ID)), floor(0)], {
            ch: ["What's wrong", 'Yes, of course'],
        }),
    ],
});
