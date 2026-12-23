// Vampire Slayer (server scripts: areas/area_draynor/scripts/morgan.rs2, areas/area_varrock/scripts/harlow.rs2 and
// bartender.rs2, general_use/scripts/cupboards.rs2, quests/quest_vampire/scripts/):
//   Morgan (Draynor, start) -> garlic: open then search the Cupboard upstairs in his house -> Hammer from the Lumbridge
//   General Store -> Beer from the Jolly Boar Inn bartender (2 gp) -> Dr Harlow (same inn): the first talk sets the
//   stage, the second takes the beer and gives the Stake -> Draynor Manor, stairs down (3115,3357) to the crypt ->
//   open the Coffin: Count Draynor (level 34) appears; at low health the stake and hammer in the pack finish him.
// Restart-safe: gates read held items, position and the nearby coffin/Count. Start: any weapon, food, ~10 coins.
// Harlow's first talk offers a choice the second does not: the `harlow` phase answers it, and on the second visit the
// task fails after the beer and stake changed hands (held stake ends the gate), so it is onFail 'continue'.
import type { PlanView } from '@conductor/lib/plan';
import { one } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    begun,
    buy,
    type Cond,
    fight,
    floor,
    go,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    search,
    stage,
    started,
    talk,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';

const ID = 'vampire';
const inCrypt = all(posZ.gt(9700), posX.gt(3060), posX.lt(3100));
const nearManor = within(3110, 3355, 30);
const haveAll = ['Garlic', 'Stake', 'Hammer'];
const countNear: Cond = v => v.state.nearbyNpcs.some(n => n.name === 'Count Draynor');
const searchable = (name: string) => (v: PlanView) =>
    v.state.nearbyLocs.some(l => l.name === name && l.options.some(o => /search/i.test(o)));
const coffinOpen = searchable('Coffin');
const cupboardOpen = searchable('Cupboard');
// The client's loc list lags the cupboard's change for a while: its open message says it opened.
const cupboardMsg = (v: PlanView) =>
    v.state.gameMessages.filter(m => /open the cupboard|clove of garlic/i.test(m.text)).at(-1)?.text ?? '';
const opened: Cond = v => /open the cupboard/i.test(cupboardMsg(v));
const CUP = [3097, 3268, 3, 1] as const;

export default questSteps(ID, {
    name: 'vampire-slayer',
    description:
        'Vampire Slayer: Morgan, garlic (his cupboard), hammer (Lumbridge), beer (Jolly Boar), Dr Harlow (stake), Count Draynor in the manor crypt.',
    dialog: true,
    fails: { retry: 4 },
    steps: [
        stage(
            haveAll,
            // ---- the end: the crypt ----
            stage(
                inCrypt,
                fight('count', 'Count Draynor', [3078, 9772, 12], any(countNear, coffinOpen), {
                    p: {
                        skill: 'Strength',
                        allowMaxed: true,
                        food: ['Swordfish'],
                        eatBelow: 0.4,
                        maxLevelGap: 20,
                        stopOnDialog: true,
                        respawnWaitTicks: 30,
                    },
                    skip: 6,
                }),
                open('coffin', 'Coffin', [3077, 9772, 4, 0], [not(countNear), not(coffinOpen)], { skip: 6 }),
            ),
            stage(
                not(inCrypt),
                // The stairs' options match unanchored, as the base sends them (`stairs` anchors its option).
                op('stairs-down', 'Stairs', /Walk-down/, [3115, 3359, 2, 0], nearManor),
                go('to-manor', { x: 3108, z: 3345 }, not(nearManor), { tol: 3 }),
            ),
        ),
        op('house-down', 'Staircase', /Climb-down/, [3099, 3267, 2, 1], [floor(1), 'Garlic']),
        // ---- Dr Harlow: beer, then the stake ----
        talk('harlow', who('Dr Harlow', [3277, 3492, 5]), ['!Stake', 'Beer', 'Garlic', 'Hammer'], {
            ch: ['Morgan needs your help'],
            skip: 5,
        }),
        stage(
            started(ID),
            talk('beer', who('Bartender', [3279, 3490, 5]), ['!Stake', '!Beer', 'Garlic', 'Hammer'], {
                ch: ['beer please'],
            }),
            buy('hammer', 'Shop keeper', { x: 3212, z: 3247 }, one('Hammer'), ['!Hammer', 'Garlic']),
            // ---- Morgan's house ----
            stage(
                '!Garlic',
                // The client's loc list shows the opened cupboard ~10 s late: the first Search can fail "offers: Open", the
                // second, one wait later, finds it.
                ['garlic-search', 'garlic-search-again'].map(n =>
                    search(n, 'Cupboard', CUP, any(cupboardOpen, opened), { expect: 'garlic', skip: 8 }),
                ),
                op('garlic-open', 'Cupboard', 'Open', CUP, not(opened), { expect: 'open the cupboard', skip: 4 }),
                // After the cupboard shut again (300 ticks) the open message is stale: open it anyway.
                op('garlic-reopen', 'Cupboard', 'Open', CUP, { expect: 'open the cupboard', skip: 4 }),
            ),
        ),
        talk('morgan', who('Morgan', [3098, 3268, 4]), not(begun(ID)), { ch: ['up for an adventure'], bare: true }),
    ],
    // The quest tab, the three things the Count needs as they are gathered, and the crypt.
    flags: { garlic: 'Garlic', hammer: 'Hammer', stake: 'Stake', crypt: inCrypt },
});
