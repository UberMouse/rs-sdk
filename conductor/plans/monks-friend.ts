// Monk's Friend (quest id drunkmonk; wiki/quests/monks-friend.md; script server/content/scripts/quests/quest_drunkmonk):
// Brother Omad (monastery 2604,3209) sends you for the child's blanket in the thieves' den under the ring of stones
// (a ladder appears at 2561,3222 once Omad has told you; the blanket lies below), then for Brother Cedric (2614,3259, drunk
// in the forest by the zoo), who wants a jug of water and then a log, and last back to Omad, who throws the party.
// Buys a jug in the Khazard general store, fills it at a sink, chops one log by the zoo. The quest tab shows
// none/started/done only, so the stage is the highest one whose line is in the dialog history (stages only go up); with
// nothing in the history a plain talk with Omad puts a line back.
import type { PlanView } from '@conductor/lib/plan';
import { one } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    begun,
    buy,
    cont,
    down,
    finished,
    floor,
    get,
    go,
    inv,
    just,
    not,
    open,
    posX,
    posZ,
    questSteps,
    stage,
    started,
    talk,
    tally,
    task,
    up,
    who,
} from '@conductor/plans/lib/quest-steps';
import fill from '@conductor/tasks/fill';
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

const underground = posZ.gt(9000);
const surface = all(posZ.lt(6000), floor(0));
const live = started(ID);
/** The quest stage: the highest marker in the dialog history, -1 with none. */
const reached = tally((v: PlanView) => {
    let best = -1;
    for (const p of v.state.recentDialogs) {
        const t = p.text.join(' ');
        MARKERS.forEach((m, i) => {
            if (i > best && m.test(t)) best = i;
        });
    }
    return best;
});
const jug = inv('Jug');
const water = inv('Jug of water');
const logs = inv('Logs');
const blanket = inv("Child's blanket");

// Omad wanders out to the passage west of the chapel door (2602,3209); the closed door (it swings shut again) makes him
// unreachable from inside. An Omad talk walks to him first, so this code means the talk's own walk did not get through.
// A plan walk's "no path" failure is not this case: it carries no code, so it does not send the plan to the door
const omadBlocked = all(v => v.last?.status === 'failed' && v.last.code === 'unreachable', posX.ge(2603));

const omad = who('Brother Omad', [2604, 3209, 4]);
const cedric = who('Brother Cedric', [2614, 3259, 4]);
const ZOO_TREES = { x: 2610, z: 3260, radius: 12 };

export default questSteps(ID, {
    name: 'monks-friend',
    description: "Monk's Friend: blanket from the thieves' den, then water and a log for Brother Cedric, back to Omad.",
    steps: [
        // a level-up page (the first log) left open blocks the next talk
        cont('dismiss', (v: PlanView) => v.state.dialog?.isOpen === true, { skip: true }),
        stage(
            surface,
            open('omad-door', 'Door', [2603, 3209], omadBlocked, { retry: 2 }),
            stage(
                live,
                // --- the party ---
                talk('party', omad, reached.ge(6), { skip: 6 }),
                // --- Cedric ---
                talk('cedric-wood', cedric, [reached.is(5), logs.some]),
                talk('cedric-help', cedric, [logs.some, any(all(reached.is(3), water.some), reached.is(4))], {
                    ch: ["Yes, I'd be happy"],
                }),
                talk('cedric-ask', cedric, reached.is(2)),
                // --- the things Cedric asks for ---
                task(
                    'chop',
                    woodcutting,
                    { tree: 'tree', area: ZOO_TREES, onFull: 'drop' },
                    [logs.none, reached.ge(2), reached.le(5), any(water.some, reached.ge(4))],
                    {
                        until: logs.some,
                        leftOut: ['tree:east-ardougne:4', 'tree:kandarin:0'].map(site => ({
                            site,
                            reason: 'one log: any of the trees held will do',
                        })),
                    },
                ),
            ),
            task('fill', fill, { container: 'Jug', area: { x: 2629, z: 3311, radius: 8 } }, [
                jug.some,
                water.none,
                not(finished(ID)),
            ]),
            buy(
                'buy-jug',
                'Shop keeper',
                { x: 2641, z: 3171 },
                one('Jug'),
                [not(finished(ID)), jug.none, water.none, reached.lt(4)],
                { retry: 4 },
            ),
        ),
        // --- the blanket ---
        stage(
            underground,
            up('den-out', [2561, 9621, 1, 0], [blanket.some, not(just('den-out'))], { on: [2561, 9622] }),
            // an ordinary cellar ladder (2566,3227) leads to a sealed room (2565,9627), not the den: climb back out
            up('wrong-room', [2565, 9627, 1, 0], [posZ.ge(9625), not(just('wrong-room'))]),
        ),
        go('room-settle', { x: 2562, z: 3223, level: 0 }, just('wrong-room', 'den-out'), { tol: 2, skip: 3 }),
        get('blanket', [2570, 9606, 4], [{ item: "Child's blanket", count: 1 }], [underground, blanket.none]),
        stage(
            surface,
            talk('hand-blanket', omad, [live, blanket.some], { skip: 6 }),
            down('den-in', [2562, 3223], [live, reached.is(0), blanket.none, not(just('den-in'))], {
                on: [2561, 3222],
                retry: 4,
            }),
            // the climb ends on its animation, before the move down shows in the view: settle there
            go('den-settle', { x: 2561, z: 9622, level: 0 }, just('den-in'), { tol: 6, skip: 3 }),
            // --- Omad ---
            talk('omad-cedric', omad, [live, reached.is(1)], {
                ch: ["Who's Brother Cedric", 'Where should I look'],
                skip: 6,
            }),
            talk('start', omad, not(begun(ID)), { ch: ["Why can't you sleep", 'Can I help at all'], skip: 6 }),
            talk('probe', omad, [live, reached.lt(0)], { skip: 6 }),
        ),
    ],
    // The stage from the dialog history, the blanket and the place: the jug, water and logs of a buy/fill/chop cycle are not progress.
    progress: v => [v.quest(ID), reached(v), blanket.some(v) ? 'blanket' : '', underground(v) ? 'den' : ''].join('|'),
});
