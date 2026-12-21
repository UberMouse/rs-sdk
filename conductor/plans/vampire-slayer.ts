// Vampire Slayer (server scripts: areas/area_draynor/scripts/morgan.rs2, areas/area_varrock/scripts/harlow.rs2 and
// bartender.rs2, general_use/scripts/cupboards.rs2, quests/quest_vampire/scripts/):
//   Morgan (Draynor, start) -> garlic: open then search the Cupboard upstairs in his house -> Hammer from the Lumbridge
//   General Store -> Beer from the Jolly Boar Inn bartender (2 gp) -> Dr Harlow (same inn): the first talk sets the
//   stage, the second takes the beer and gives the Stake -> Draynor Manor, stairs down (3115,3357) to the crypt ->
//   open the Coffin: Count Draynor (level 34) appears; at low health the stake and hammer in the pack finish him.
// Restart-safe: gates read held items, position and the nearby coffin/Count. Start: any weapon, food, ~10 coins.
// Harlow's first talk offers a choice the second does not: the `harlow` phase answers it, and on the second visit the
// task fails after the beer and stake changed hands (held stake ends the gate), so it is onFail 'continue'.
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, buy, dialog, F, locOp, one, openLoc, search, stairs, talkTo, walk } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { dialogOpen, lvl, near, px, pz, started as questStarted } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const ID = 'vampire';
const inCrypt = (v: PlanView) => pz(v) > 9700 && px(v) > 3060 && px(v) < 3100;
const nearManor = (v: PlanView) => near(v, 3110, 3355, 30);
const haveAll = (v: PlanView) => v.inv('Garlic') > 0 && v.inv('Stake') > 0 && v.inv('Hammer') > 0;
const countNear = (v: PlanView) => v.state.nearbyNpcs.some(n => n.name === 'Count Draynor');
const coffinOpen = (v: PlanView) =>
    v.state.nearbyLocs.some(l => l.name === 'Coffin' && l.options.some(o => /search/i.test(o)));
const cupboardOpen = (v: PlanView) =>
    v.state.nearbyLocs.some(l => l.name === 'Cupboard' && l.options.some(o => /search/i.test(o)));
// The client's loc list lags the cupboard's change for a while: its open message says it opened.
const cupboardMsg = (v: PlanView) =>
    v.state.gameMessages.filter(m => /open the cupboard|clove of garlic/i.test(m.text)).at(-1)?.text ?? '';
const opened = (v: PlanView) => /open the cupboard/i.test(cupboardMsg(v));
const CUP = at(3097, 3268, 3, 1);
const started = (v: PlanView) => questStarted(v, ID);
const M4 = { maxFails: 4 };

export default questPlan(ID, {
    name: 'vampire-slayer',
    description:
        'Vampire Slayer: Morgan, garlic (his cupboard), hammer (Lumbridge), beer (Jolly Boar), Dr Harlow (stake), Count Draynor in the manor crypt.',
    phases: [
        dialog('dialog', dialogOpen, { onFail: 'continue' }),
        // ---- the end: the crypt ----
        phase(
            combat,
            {
                target: 'Count Draynor',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 3078, z: 9772, radius: 12 },
                food: ['Swordfish'],
                eatBelow: 0.4,
                maxLevelGap: 20,
                stopOnDialog: true,
                respawnWaitTicks: 30,
            },
            {
                name: 'count',
                when: v => inCrypt(v) && haveAll(v) && (countNear(v) || coffinOpen(v)),
                onFail: 'continue',
                maxFails: 6,
            },
        ),
        openLoc(
            'coffin',
            '^Coffin$',
            at(3077, 9772, 4, 0),
            v => inCrypt(v) && haveAll(v) && !countNear(v) && !coffinOpen(v),
            F(6),
        ),
        stairs(
            'stairs-down',
            '^Stairs$',
            'Walk-down',
            at(3115, 3359, 2, 0),
            v => haveAll(v) && !inCrypt(v) && nearManor(v),
            M4,
        ),
        walk('to-manor', { x: 3108, z: 3345 }, v => haveAll(v) && !inCrypt(v) && !nearManor(v), M4, { tolerance: 3 }),
        stairs(
            'house-down',
            '^Staircase$',
            'Climb-down',
            at(3099, 3267, 2, 1),
            v => lvl(v) === 1 && v.inv('Garlic') > 0,
            M4,
        ),
        // ---- Dr Harlow: beer, then the stake ----
        talkTo(
            'harlow',
            { npc: '^Dr Harlow$', at: at(3277, 3492, 5) },
            v => v.inv('Stake') === 0 && v.inv('Beer') > 0 && v.inv('Garlic') > 0 && v.inv('Hammer') > 0,
            F(5),
            { choices: ['Morgan needs your help'] },
        ),
        talkTo(
            'beer',
            { npc: '^Bartender$', at: at(3279, 3490, 5) },
            v =>
                started(v) && v.inv('Stake') === 0 && v.inv('Beer') === 0 && v.inv('Garlic') > 0 && v.inv('Hammer') > 0,
            M4,
            { choices: ['beer please'] },
        ),
        buy(
            'hammer',
            'Shop keeper',
            { x: 3212, z: 3247 },
            one('Hammer'),
            v => started(v) && v.inv('Hammer') === 0 && v.inv('Garlic') > 0,
            M4,
        ),
        // ---- Morgan's house ----
        search(
            'garlic-search',
            '^Cupboard$',
            undefined,
            CUP,
            'garlic',
            v => started(v) && v.inv('Garlic') === 0 && (cupboardOpen(v) || opened(v)),
            F(8),
        ),
        // The client's loc list shows the opened cupboard ~10 s late: the first Search can fail "offers: Open", the
        // second, one wait later, finds it.
        search(
            'garlic-search-again',
            '^Cupboard$',
            undefined,
            CUP,
            'garlic',
            v => started(v) && v.inv('Garlic') === 0 && (cupboardOpen(v) || opened(v)),
            F(8),
        ),
        locOp(
            'garlic-open',
            '^Cupboard$',
            '^Open$',
            CUP,
            v => started(v) && v.inv('Garlic') === 0 && !opened(v),
            F(4),
            {
                expect: 'open the cupboard',
            },
        ),
        // After the cupboard shut again (300 ticks) the open message is stale: open it anyway.
        locOp('garlic-reopen', '^Cupboard$', '^Open$', CUP, v => started(v) && v.inv('Garlic') === 0, F(4), {
            expect: 'open the cupboard',
        }),
        talkTo('morgan', { npc: '^Morgan$', at: at(3098, 3268, 4) }, v => v.quest(ID) === 'none', undefined, {
            choices: ['up for an adventure'],
        }),
    ],
    // The quest tab, the three things the Count needs as they are gathered, and the crypt.
    progress: v =>
        [
            v.quest(ID),
            v.inv('Garlic') > 0 ? 'garlic' : '',
            v.inv('Hammer') > 0 ? 'hammer' : '',
            v.inv('Stake') > 0 ? 'stake' : '',
            inCrypt(v) ? 'crypt' : '',
        ].join('|'),
});
