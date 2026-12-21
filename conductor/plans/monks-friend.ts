// Monk's Friend (quest id drunkmonk; wiki/quests/monks-friend.md; script server/content/scripts/quests/quest_drunkmonk):
// Brother Omad (monastery 2604,3209) sends you for the child's blanket in the thieves' den under the ring of stones
// (a ladder appears at 2561,3222 once Omad has told you; the blanket lies below), then for Brother Cedric (2614,3259, drunk
// in the forest by the zoo), who wants a jug of water and then a log, and last back to Omad, who throws the party.
// Buys a jug in the Khazard general store, fills it at a sink, chops one log by the zoo. The quest tab shows
// none/started/done only, so the stage is the highest one whose line is in the dialog history (stages only go up); with
// nothing in the history a plain talk with Omad puts a line back.
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    at,
    buy,
    dialog,
    F,
    ladderDown,
    ladderUp,
    one,
    openLoc,
    talkTo,
    tile,
    walk,
} from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { lastIs, lvl, px, pz, started as questStarted } from '@conductor/plans/lib/view';
import fill from '@conductor/tasks/fill';
import pickup from '@conductor/tasks/pickup';
import woodcutting from '@conductor/tasks/woodcutting';

const ID = 'drunkmonk';

// one line per stage, in quest order (Omad's and Cedric's pages)
const MARKERS = [
    /secret cave|have the blanket/i, // 0 told by Omad
    /sleeping well|off to bed/i, // 1 blanket handed in
    /won't be far/i, // 2 sent to look for Cedric
    /jug of water/i, // 3 Cedric wants water
    /fix this cart|that's better/i, // 4 water given
    /need some wood|get some wood/i, // 5 Cedric wants wood
    /almost done|i'll be there soon/i, // 6 logs given: back to Omad
];

const underground = (v: PlanView) => pz(v) > 9000;
const surface = (v: PlanView) => pz(v) < 6000 && lvl(v) === 0;
const started = (v: PlanView) => questStarted(v, ID);
const stage = (v: PlanView) => {
    let best = -1;
    for (const p of v.state.recentDialogs) {
        const t = p.text.join(' ');
        MARKERS.forEach((m, i) => {
            if (i > best && m.test(t)) best = i;
        });
    }
    return best;
};
const jug = (v: PlanView) => v.inv('Jug');
const water = (v: PlanView) => v.inv('Jug of water');
const logs = (v: PlanView) => v.inv('Logs');
const blanket = (v: PlanView) => v.inv("Child's blanket");

// Omad wanders out to the passage west of the chapel door (2602,3209); the closed door (it swings shut again) makes him
// unreachable from inside, which an Omad talk reports as a failure. A walk's "no path" failure is not this case: it
// carries no code, so it does not send the plan to the door
const omadBlocked = (v: PlanView) => v.last?.status === 'failed' && v.last.code === 'unreachable' && px(v) >= 2603;

const omad = { npc: '^Brother Omad$', at: at(2604, 3209, 4) };
const cedric = { npc: '^Brother Cedric$', at: at(2614, 3259, 4) };
const ZOO_TREES = { x: 2610, z: 3260, radius: 12 };

export default questPlan(ID, {
    name: 'monks-friend',
    description: "Monk's Friend: blanket from the thieves' den, then water and a log for Brother Cedric, back to Omad.",
    phases: [
        // a level-up page (the first log) left open blocks the next talk
        dialog('dismiss', v => v.state.dialog?.isOpen === true, { onFail: 'continue' }),
        openLoc('omad-door', '^Door$', at(2603, 3209), v => surface(v) && omadBlocked(v), { maxFails: 2 }),
        // --- the party ---
        talkTo('party', omad, v => started(v) && stage(v) >= 6 && surface(v), F(6)),
        // --- Cedric ---
        talkTo('cedric-wood', cedric, v => started(v) && stage(v) === 5 && logs(v) > 0 && surface(v)),
        talkTo(
            'cedric-help',
            cedric,
            v => started(v) && surface(v) && logs(v) > 0 && ((stage(v) === 3 && water(v) > 0) || stage(v) === 4),
            undefined,
            { choices: ["Yes, I'd be happy"] },
        ),
        talkTo('cedric-ask', cedric, v => started(v) && stage(v) === 2 && surface(v)),
        // --- the things Cedric asks for ---
        phase(
            woodcutting,
            { tree: 'tree', area: ZOO_TREES, onFull: 'drop' },
            {
                name: 'chop',
                when: v =>
                    started(v) &&
                    surface(v) &&
                    logs(v) === 0 &&
                    stage(v) >= 2 &&
                    stage(v) <= 5 &&
                    (water(v) > 0 || stage(v) >= 4),
                until: v => logs(v) > 0,
            },
        ),
        phase(
            fill,
            { container: 'Jug', area: { x: 2629, z: 3311, radius: 8 } },
            { name: 'fill', when: v => jug(v) > 0 && water(v) === 0 && v.quest(ID) !== 'done' && surface(v) },
        ),
        buy(
            'buy-jug',
            'Shop keeper',
            { x: 2641, z: 3171 },
            one('Jug'),
            v => v.quest(ID) !== 'done' && jug(v) === 0 && water(v) === 0 && stage(v) < 4 && surface(v),
            { maxFails: 4 },
        ),
        // --- the blanket ---
        ladderUp(
            'den-out',
            at(2561, 9621, 1, 0),
            v => underground(v) && blanket(v) > 0 && !lastIs(v, 'den-out'),
            undefined,
            { tile: tile(2561, 9622) },
        ),
        // an ordinary cellar ladder (2566,3227) leads to a sealed room (2565,9627), not the den: climb back out
        ladderUp('wrong-room', at(2565, 9627, 1, 0), v => underground(v) && pz(v) >= 9625 && !lastIs(v, 'wrong-room')),
        walk('room-settle', { x: 2562, z: 3223, level: 0 }, v => lastIs(v, 'wrong-room', 'den-out'), F(3), {
            tolerance: 2,
        }),
        phase(
            pickup,
            { area: { x: 2570, z: 9606, radius: 4 }, items: [{ item: "Child's blanket", count: 1 }] },
            { name: 'blanket', when: v => underground(v) && blanket(v) === 0 },
        ),
        talkTo('hand-blanket', omad, v => started(v) && blanket(v) > 0 && surface(v), F(6)),
        ladderDown(
            'den-in',
            at(2562, 3223),
            v => started(v) && stage(v) === 0 && blanket(v) === 0 && surface(v) && !lastIs(v, 'den-in'),
            { maxFails: 4 },
            { tile: tile(2561, 3222) },
        ),
        // the climb ends on its animation, before the move down shows in the view: settle there
        walk('den-settle', { x: 2561, z: 9622, level: 0 }, v => surface(v) && lastIs(v, 'den-in'), F(3), {
            tolerance: 6,
        }),
        // --- Omad ---
        talkTo('omad-cedric', omad, v => started(v) && stage(v) === 1 && surface(v), F(6), {
            choices: ["Who's Brother Cedric", 'Where should I look'],
        }),
        talkTo('start', omad, v => v.quest(ID) === 'none' && surface(v), F(6), {
            choices: ["Why can't you sleep", 'Can I help at all'],
        }),
        talkTo('probe', omad, v => started(v) && stage(v) < 0 && surface(v), F(6)),
    ],
    // The stage from the dialog history, the blanket and the place: the jug, water and logs of a buy/fill/chop cycle are not progress.
    progress: v => [v.quest(ID), stage(v), blanket(v) > 0 ? 'blanket' : '', underground(v) ? 'den' : ''].join('|'),
});
