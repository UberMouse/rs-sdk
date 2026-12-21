// Romeo & Juliet (server/content/scripts/areas/area_varrock/scripts/{juliet,romeo,father_lawrence,apothecary}.rs2).
// Juliet can start the quest herself ("I guess I could find him" -> message, stage 2), so stage 1 never occurs.
// The quest tab shows no stage, so the next step rides on the items held and on where the bot stands (the last
// NPC it talked to): Juliet -> Romeo (message) -> Father Lawrence -> Apothecary -> cadava berries (ground spawn
// south-east of Varrock) -> Apothecary (potion) -> Juliet (potion) -> Romeo (finish). Every conversation is
// harmless in a stage it does not advance, so a restart from any place and inventory walks the chain again.
// The route from Lumbridge avoids the Varrock stone circle dark wizards (learnings/hazards.md) via (3260,3335).
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, F, talkTo, walk } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { has, nearSpot, started } from '@conductor/plans/lib/view';
import pickup from '@conductor/tasks/pickup';

const ID = 'romeojuliet';
const juliet = { npc: 'Juliet', at: at(3158, 3425, 3, 1) };
const romeo = { npc: 'Romeo', at: at(3211, 3425, 4, 0) };
const lawrence = { npc: 'Father Lawrence', at: at(3254, 3475, 3, 0) };
const apothecary = { npc: 'Apothecary', at: at(3195, 3404, 2, 0) };
const BERRIES = { x: 3272, z: 3369, radius: 10 };

const atJuliet = (v: PlanView) => nearSpot(v, juliet.at, 8, 1);
const atRomeo = (v: PlanView) => nearSpot(v, romeo.at, 14, 0);
const atLawrence = (v: PlanView) => nearSpot(v, lawrence.at, 8, 0);
const atApothecary = (v: PlanView) => nearSpot(v, apothecary.at, 6, 0);
const live = (v: PlanView) => started(v, ID);
const noItems = (v: PlanView) => v.inv('Message') + v.inv('Cadava berries') + v.inv('Cadava potion') === 0;

export default questPlan(ID, {
    name: 'romeo-juliet',
    description:
        "Romeo & Juliet: Juliet (start, message) -> Romeo -> Father Lawrence -> Apothecary -> cadava berries -> Apothecary -> Juliet -> Romeo; chosen from the held items and the last NPC's place.",
    phases: [
        talkTo('juliet-potion', juliet, v => has(v, 'Cadava potion'), F(8)),
        talkTo('apothecary-potion', apothecary, v => has(v, 'Cadava berries'), F(8)),
        talkTo('romeo-message', romeo, v => has(v, 'Message'), F(8)),
        talkTo('romeo-finish', romeo, v => live(v) && noItems(v) && atJuliet(v), F(8)),
        phase(
            pickup,
            { area: BERRIES, items: [{ item: 'Cadava berries', count: 1 }] },
            { name: 'berries', when: v => live(v) && noItems(v) && atApothecary(v), ...F(8) },
        ),
        talkTo('apothecary-start', apothecary, v => live(v) && noItems(v) && atLawrence(v), F(8)),
        talkTo('lawrence', lawrence, v => live(v) && noItems(v) && atRomeo(v), F(8)),
        // Out of Lumbridge: approach Varrock from the south-east, past the stone circle.
        walk(
            'approach',
            { x: 3262, z: 3400, level: 0 },
            v => (v.state.player?.worldZ ?? 9999) < 3330 && (v.state.player?.level ?? 0) === 0,
            undefined,
            { tolerance: 4, waypoints: [{ x: 3260, z: 3335 }] },
        ),
        talkTo('juliet-start', juliet, v => v.quest(ID) === 'none', undefined, {
            choices: ['I guess I could find him'],
        }),
        // Started, no items, at no known place: Romeo is the safe probe (finishes the quest at the last stage).
        talkTo('romeo-probe', romeo, v => live(v) && noItems(v), F(8)),
    ],
    // The quest tab and the quest item in the pack (message, berries, potion) in the order they come.
    progress: v =>
        [
            v.quest(ID),
            v.inv('Message') > 0 ? 'message' : '',
            v.inv('Cadava berries') > 0 ? 'berries' : '',
            v.inv('Cadava potion') > 0 ? 'potion' : '',
        ].join('|'),
});
