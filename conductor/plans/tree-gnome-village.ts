// Tree Gnome Village (server/content/scripts/quests/quest_tree, areas/area_gnome/scripts, quest id tree, varp treequest 0-9),
// start to done, from the quest tab, held items, position and the dialog history.
// Stages (treequest): 0 none; 1 started (Bolren); 2 Montai asked for six logs; 3 logs given; 4 trackers (coordinates only
// matter at the ballista, the gnomes need not be talked to); 5 ballista fired (4 height, 3 x, 5 y); 6 orb of protection
// taken from the chest upstairs in the Khazard stronghold; 7 Bolren took it, the warlord holds the other two; 8 Khazard
// warlord dead (orbs of protection held); 9 Bolren done.
// The quest tab shows only none/started/done, so stages ride on these markers:
//   * six Logs held = stages 1-2 (Montai takes them at stage 2); "as quick as you can" = stage 2 reached;
//   * "braver than most" = stage 4, "reduced to rubble" = stage 5 (ballista fired), the Orb of protection = stage 6,
//     "safeguard this orb" (Bolren) = stage 7, the Orb*s* of protection = stage 8.
// Needs: melee able to kill the Khazard warlord (level 112: Att/Str/Def 80, rune set), swordfish, six Logs.
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, dialog, F, ladderDown, ladderUp, locOp, openLoc, search, talkTo } from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import {
    box,
    dialogOpen,
    heard,
    idCount,
    inCombat as fighting,
    lvl as level,
    nearLoc,
    nearNpc,
    started as questStarted,
} from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const ID = 'tree';
const ORB = 587;
const ORBS = 588;
const FOOD = ['Swordfish'];

const done = (v: PlanView) => v.questDone(ID);
const started = (v: PlanView) => questStarted(v, ID);
const orb = (v: PlanView) => idCount(v, ORB);
const orbs = (v: PlanView) => idCount(v, ORBS);
const logs = (v: PlanView) => v.inv('Logs');
const quick = (v: PlanView) => heard(v, /as quick as you can/i);
const braver = (v: PlanView) => heard(v, /braver than most/i);
const rubble = (v: PlanView) => heard(v, /reduced to rubble/i);
const safeguard = (v: PlanView) => heard(v, /safeguard this orb/i);
// The stronghold compound lies around (2496-2516, 3250-3262); level 1 is the cannon deck with the chest.
const inKeep = (v: PlanView) => box(v, 2496, 2520, 3254, 3264) || box(v, 2500, 2505, 3251, 3253);
const M3 = { maxFails: 3 };
const M4 = { maxFails: 4 };

const MONTAI = { npc: '^Commander Montai$', at: at(2523, 3209, 2) };
const BOLREN = { npc: '^King Bolren$', at: at(2542, 3171, 1) };
/** One defend phase per guard kind, each with its own area. */
const defend = (name: string, target: string, re: RegExp, area: { x: number; z: number; radius: number }) =>
    phase(
        combat,
        { target, area, food: FOOD, maxLevelGap: 80 },
        {
            name,
            when: v => !done(v) && fighting(v) && nearNpc(v, re) && v.inv('Swordfish') > 0,
            until: v => !fighting(v),
            ...F(10),
        },
    );

export default questPlan(ID, {
    name: 'tree-gnome-village',
    description:
        'Tree Gnome Village: Bolren, six logs and the plan to Montai, ballista (4,3,5), wall, ladder, chest orb, Bolren, the Khazard warlord, Bolren.',
    // Start-only: the six Logs go to Montai; a started quest has them or has used them.
    needs: [{ item: 'Logs', count: 6 }],
    needsUnless: v => v.quest(ID) !== 'none',
    phases: [
        // Troopers and commanders in the stronghold and on the battlefield attack: whatever hits is fought first.
        defend('defend-commander', 'Khazard commander', /^khazard commander$/i, { x: 2506, z: 3256, radius: 14 }),
        defend('defend-trooper', 'Khazard trooper', /^khazard trooper$/i, { x: 2515, z: 3235, radius: 40 }),
        ladderDown('ladder-down', at(2503, 3253, 1, 1), v => level(v) === 1 && orb(v) > 0, M4),
        // --- the finish: both orbs to Bolren ---
        talkTo('finish', BOLREN, v => !done(v) && orbs(v) > 0, M3),
        // --- stage 7: the warlord (north of the stronghold) drops the two orbs ---
        phase(
            combat,
            {
                target: 'Khazard warlord',
                area: { x: 2457, z: 3302, radius: 14 },
                food: FOOD,
                maxLevelGap: 80,
                stopOnDialog: false,
            },
            {
                name: 'warlord',
                when: v => started(v) && orbs(v) === 0 && orb(v) === 0 && safeguard(v),
                until: v => orbs(v) > 0,
                ...M4,
            },
        ),
        // --- stage 6: the orb to Bolren ---
        talkTo('give-orb', BOLREN, v => started(v) && orb(v) > 0, M3, { choices: ['I will find the warlord'] }),
        // --- stage 5: into the keep and the chest on the cannon deck ---
        openLoc(
            'open-chest',
            '^Closed chest$',
            at(2506, 3258, 1, 1),
            v => started(v) && level(v) === 1 && orb(v) === 0 && nearLoc(v, /^closed chest$/i),
            F(4),
        ),
        search(
            'search-chest',
            '^Open chest$',
            undefined,
            at(2506, 3258, 1, 1),
            undefined,
            v => started(v) && level(v) === 1 && orb(v) === 0 && nearLoc(v, /^open chest$/i),
            M4,
        ),
        ladderUp(
            'ladder-up',
            at(2503, 3253),
            v => started(v) && level(v) === 0 && inKeep(v) && orb(v) === 0 && rubble(v) && !safeguard(v),
            M4,
        ),
        locOp(
            'wall',
            '^Crumbled wall$',
            '^Climb-over$',
            at(2509, 3251),
            v =>
                started(v) &&
                level(v) === 0 &&
                !inKeep(v) &&
                orb(v) === 0 &&
                orbs(v) === 0 &&
                rubble(v) &&
                !safeguard(v),
            F(4),
        ),
        // --- stage 4: the ballista ---
        dialog('fire-set', v => started(v) && dialogOpen(v) && braver(v) && !rubble(v), M3, {
            choices: ['^0004$', '^0003$', '^0005$'],
        }),
        locOp(
            'fire',
            '^Ballista$',
            '^Fire$',
            at(2509, 3208),
            v => started(v) && braver(v) && !rubble(v) && orb(v) === 0,
            M3,
        ),
        // --- stages 1-3: Montai ---
        talkTo('montai-plan', MONTAI, v => started(v) && logs(v) < 6 && !braver(v) && quick(v), F(4), {
            choices: ['try my best'],
        }),
        talkTo('montai-logs', MONTAI, v => started(v) && logs(v) >= 6 && quick(v), F(4)),
        talkTo('montai-start', MONTAI, v => started(v) && logs(v) >= 6 && !quick(v), F(4), {
            choices: ['gather some wood'],
        }),
        // --- the start ---
        talkTo('bolren', BOLREN, v => v.quest(ID) === 'none', M3, {
            choices: ['Can I help at all', 'I would be glad'],
        }),
    ],
    // The quest tab, the dialog events and the orbs held in order, and the keep; the logs and food are not progress.
    progress: v =>
        progressFlags(v, ID, [
            ['quick', quick],
            ['braver', braver],
            ['rubble', rubble],
            ['safeguard', safeguard],
            ['orb', w => orb(w) > 0],
            ['orbs', w => orbs(w) > 0],
            ['keep', inKeep],
        ]),
});
