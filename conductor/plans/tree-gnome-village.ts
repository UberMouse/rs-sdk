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
import type { PlanView } from '@conductor/lib/plan';
import {
    any,
    begun,
    cont,
    dialogOpen,
    down,
    fight,
    finished,
    floor,
    heard,
    inBox,
    inCombat,
    inv,
    nearLoc,
    not,
    op,
    open,
    questSteps,
    search,
    stage,
    started,
    talk,
    tally,
    up,
    who,
} from '@conductor/plans/lib/quest-steps';
import { idCount, nearNpc } from '@conductor/plans/lib/view';

const ID = 'tree';
const ORB = 587;
const ORBS = 588;
const FOOD = ['Swordfish'];

const done = finished(ID);
const orb = tally(v => idCount(v, ORB));
const orbs = tally(v => idCount(v, ORBS));
const logs = inv('Logs');
const quick = heard(/as quick as you can/i);
const braver = heard(/braver than most/i);
const rubble = heard(/reduced to rubble/i);
const safeguard = heard(/safeguard this orb/i);
// The stronghold compound lies around (2496-2516, 3250-3262); level 1 is the cannon deck with the chest.
const inKeep = any(inBox(2496, 2520, 3254, 3264), inBox(2500, 2505, 3251, 3253));

const MONTAI = who('Commander Montai', [2523, 3209, 2]);
const BOLREN = who('King Bolren', [2542, 3171, 1]);
/** One defend phase per guard kind, each with its own area. */
const defend = (name: string, target: string, re: RegExp, area: readonly [number, number, number]) =>
    fight(name, target, area, [not(done), inCombat, (v: PlanView) => nearNpc(v, re), 'Swordfish'], {
        p: { food: FOOD, maxLevelGap: 80 },
        until: not(inCombat),
        skip: 10,
    });

export default questSteps(ID, {
    name: 'tree-gnome-village',
    description:
        'Tree Gnome Village: Bolren, six logs and the plan to Montai, ballista (4,3,5), wall, ladder, chest orb, Bolren, the Khazard warlord, Bolren.',
    // Start-only: the six Logs go to Montai; a started quest has them or has used them.
    needs: [{ item: 'Logs', count: 6 }],
    needsUnless: begun(ID),
    fails: { retry: 3 },
    steps: [
        // Troopers and commanders in the stronghold and on the battlefield attack: whatever hits is fought first.
        defend('defend-commander', 'Khazard commander', /^khazard commander$/i, [2506, 3256, 14]),
        defend('defend-trooper', 'Khazard trooper', /^khazard trooper$/i, [2515, 3235, 40]),
        down('ladder-down', [2503, 3253, 1, 1], [floor(1), orb.some], { retry: 4 }),
        // --- the finish: both orbs to Bolren ---
        talk('finish', BOLREN, [not(done), orbs.some]),
        stage(
            started(ID),
            // --- stage 7: the warlord (north of the stronghold) drops the two orbs ---
            fight('warlord', 'Khazard warlord', [2457, 3302, 14], [orbs.none, orb.none, safeguard], {
                p: { food: FOOD, maxLevelGap: 80, stopOnDialog: false },
                until: orbs.some,
                retryUnhurt: 4,
            }),
            // --- stage 6: the orb to Bolren ---
            talk('give-orb', BOLREN, orb.some, { ch: ['I will find the warlord'] }),
            // --- stage 5: into the keep and the chest on the cannon deck ---
            stage(
                [floor(1), orb.none],
                open('open-chest', 'Closed chest', [2506, 3258, 1, 1], nearLoc(/^closed chest$/i), { skip: 4 }),
                search('search-chest', 'Open chest', [2506, 3258, 1, 1], nearLoc(/^open chest$/i), { retry: 4 }),
            ),
            stage(
                [floor(0), orb.none, rubble, not(safeguard)],
                up('ladder-up', [2503, 3253], inKeep, { retry: 4 }),
                op('wall', 'Crumbled wall', 'Climb-over', [2509, 3251], [not(inKeep), orbs.none], { skip: 4 }),
            ),
            // --- stage 4: the ballista ---
            stage(
                [braver, not(rubble)],
                cont('fire-set', dialogOpen, { ch: ['^0004$', '^0003$', '^0005$'] }),
                op('fire', 'Ballista', 'Fire', [2509, 3208], orb.none),
            ),
            // --- stages 1-3: Montai ---
            talk('montai-plan', MONTAI, [logs.lt(6), not(braver), quick], { ch: ['try my best'], skip: 4 }),
            stage(
                logs.ge(6),
                talk('montai-logs', MONTAI, quick, { skip: 4 }),
                talk('montai-start', MONTAI, not(quick), { ch: ['gather some wood'], skip: 4 }),
            ),
        ),
        // --- the start ---
        talk('bolren', BOLREN, not(begun(ID)), { ch: ['Can I help at all', 'I would be glad'] }),
    ],
    // The quest tab, the dialog events and the orbs held in order, and the keep; the logs and food are not progress.
    flags: { quick, braver, rubble, safeguard, orb: orb.some, orbs: orbs.some, keep: inKeep },
});
