// Doric's Quest (server/content/scripts/quests/quest_doric/scripts/quest_doric.rs2, id doric, varp doricquest 0..100):
// Doric (2951,3451) asks for 6 Clay, 4 Copper ore and 2 Iron ore (checked with inv_total, so the pack may hold more), pays 180 gp.
// The ores are mined at the Rimmington mine (clay, copper and iron within x 2968-2987, z 3233-3248), then Doric is told twice:
// once to start (anvils, "Yes, I will get you materials"), once to hand over. Start save: lib:dorics-quest-start.
import {
    all,
    cont,
    inv,
    just,
    lastDone,
    not,
    open,
    questSteps,
    ran,
    started,
    talk,
    task,
    who,
} from '@conductor/plans/lib/quest-steps';
import mining from '@conductor/tasks/mining';

const ID = 'doric';
const DORIC = who(/Doric/, [2951, 3451, 4]);
const haveAll = all(inv('Clay').ge(6), inv('Copper ore').ge(4), inv('Iron ore').ge(2));
const mineOre = (name: string, rock: 'clay' | 'copper' | 'iron', item: string, n: number) =>
    task(name, mining, { rock, onFull: 'stop', area: { x: 2978, z: 3241, radius: 16 } }, inv(item).lt(n), {
        until: inv(item).ge(n),
    });

export default questSteps(ID, {
    name: 'dorics-quest',
    description: "Doric's Quest: mine 6 clay, 4 copper ore and 2 iron ore at Rimmington, talk to Doric twice.",
    // Whether the ores are all gathered: mining more of the same does not count.
    flags: { ores: haveAll },
    steps: [
        talk('hand-over', DORIC, [haveAll, started(ID), not(just('start'))], { ch: ['Yes, I will get you materials'] }),
        // The quest tab lags the dialog's end: a talk with no dialog open waits a few ticks and fails.
        cont('start-wait', [haveAll, v => !v.questDone(ID), lastDone('start')], { skip: 4 }),
        // Doric's house has a closed door on its south wall; the walker does not open it (Doric reads as unreachable).
        open('open-door', 'Door', [2949, 3448, 2], [haveAll, v => v.quest(ID) === 'none', ran('open-door').none], {
            on: [2949, 3450],
        }),
        talk('start', DORIC, [haveAll, v => v.quest(ID) === 'none'], {
            ch: ['I wanted to use your anvils', 'Yes, I will get you materials'],
        }),
        mineOre('mine-clay', 'clay', 'Clay', 6),
        mineOre('mine-copper', 'copper', 'Copper ore', 4),
        mineOre('mine-iron', 'iron', 'Iron ore', 2),
    ],
});
