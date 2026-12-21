// Doric's Quest (server/content/scripts/quests/quest_doric/scripts/quest_doric.rs2, id doric, varp doricquest 0..100):
// Doric (2951,3451) asks for 6 Clay, 4 Copper ore and 2 Iron ore (checked with inv_total, so the pack may hold more), pays 180 gp.
// The ores are mined at the Rimmington mine (clay, copper and iron within x 2968-2987, z 3233-3248), then Doric is told twice:
// once to start (anvils, "Yes, I will get you materials"), once to hand over. Start save: lib:dorics-quest-start.
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, dialog, F, openLoc, talkTo, tile } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { lastDone, started } from '@conductor/plans/lib/view';
import mining from '@conductor/tasks/mining';

const ID = 'doric';
const mine = { x: 2978, z: 3241, radius: 16 };
const doric = { npc: 'Doric', at: at(2951, 3451, 4) };
const haveAll = (v: PlanView) => v.inv('Clay') >= 6 && v.inv('Copper ore') >= 4 && v.inv('Iron ore') >= 2;
// One mining phase per ore, run until the pack holds `n`.
const mineOre = (name: string, rock: 'clay' | 'copper' | 'iron', item: string, n: number) =>
    phase(
        mining,
        { rock, onFull: 'stop', area: mine },
        { name, when: v => v.inv(item) < n, until: v => v.inv(item) >= n },
    );

export default questPlan(ID, {
    name: 'dorics-quest',
    description: "Doric's Quest: mine 6 clay, 4 copper ore and 2 iron ore at Rimmington, talk to Doric twice.",
    // The quest tab and whether the ores are all gathered: mining more of the same does not count.
    progress: v => `${v.quest(ID)}|${haveAll(v) ? 'ores' : ''}`,
    phases: [
        talkTo('hand-over', doric, v => haveAll(v) && started(v, ID) && v.last?.phase !== 'start', undefined, {
            choices: ['Yes, I will get you materials'],
        }),
        // The quest tab lags the dialog's end: a talk with no dialog open waits a few ticks and fails.
        dialog('start-wait', v => haveAll(v) && v.quest(ID) !== 'done' && lastDone(v, 'start'), F(4)),
        // Doric's house has a closed door on its south wall; the walker does not open it (Doric reads as unreachable).
        openLoc(
            'open-door',
            '^Door$',
            at(2949, 3448, 2),
            v => haveAll(v) && v.quest(ID) === 'none' && v.runs('open-door') === 0,
            undefined,
            tile(2949, 3450),
        ),
        talkTo('start', doric, v => haveAll(v) && v.quest(ID) === 'none', undefined, {
            choices: ['I wanted to use your anvils', 'Yes, I will get you materials'],
        }),
        mineOre('mine-clay', 'clay', 'Clay', 6),
        mineOre('mine-copper', 'copper', 'Copper ore', 4),
        mineOre('mine-iron', 'iron', 'Iron ore', 2),
    ],
});
