// Romeo & Juliet (server/content/scripts/areas/area_varrock/scripts/{juliet,romeo,father_lawrence,apothecary}.rs2).
// Juliet can start the quest herself ("I guess I could find him" -> message, stage 2), so stage 1 never occurs.
// The quest tab shows no stage, so the next step rides on the items held and on where the bot stands (the last
// NPC it talked to): Juliet -> Romeo (message) -> Father Lawrence -> Apothecary -> cadava berries (ground spawn
// south-east of Varrock) -> Apothecary (potion) -> Juliet (potion) -> Romeo (finish). Every conversation is
// harmless in a stage it does not advance, so a restart from any place and inventory walks the chain again.
// The route from Lumbridge avoids the Varrock stone circle dark wizards (learnings/hazards.md) via (3260,3335).
import {
    begun,
    floor,
    get,
    go,
    inv,
    not,
    posZ,
    questSteps,
    stage,
    started,
    talk,
    total,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';

const ID = 'romeojuliet';
const JULIET = who(/Juliet/, [3158, 3425, 3, 1]);
const ROMEO = who(/Romeo/, [3211, 3425, 4, 0]);
const LAWRENCE = who(/Father Lawrence/, [3254, 3475, 3, 0]);
const APOTHECARY = who(/Apothecary/, [3195, 3404, 2, 0]);
const noItems = total(inv('Message'), inv('Cadava berries'), inv('Cadava potion')).none;

export default questSteps(ID, {
    name: 'romeo-juliet',
    description:
        "Romeo & Juliet: Juliet (start, message) -> Romeo -> Father Lawrence -> Apothecary -> cadava berries -> Apothecary -> Juliet -> Romeo; chosen from the held items and the last NPC's place.",
    flags: { message: 'Message', berries: 'Cadava berries', potion: 'Cadava potion' },
    steps: [
        talk('juliet-potion', JULIET, 'Cadava potion', { skip: 8 }),
        talk('apothecary-potion', APOTHECARY, 'Cadava berries', { skip: 8 }),
        talk('romeo-message', ROMEO, 'Message', { skip: 8 }),
        stage(
            [started(ID), noItems],
            talk('romeo-finish', ROMEO, within(3158, 3425, 8, 1), { skip: 8 }),
            get('berries', [3272, 3369, 10], [{ item: 'Cadava berries', count: 1 }], within(3195, 3404, 6, 0), {
                skip: 8,
            }),
            talk('apothecary-start', APOTHECARY, within(3254, 3475, 8, 0), { skip: 8 }),
            talk('lawrence', LAWRENCE, within(3211, 3425, 14, 0), { skip: 8 }),
        ),
        // Out of Lumbridge: approach Varrock from the south-east, past the stone circle.
        go('approach', { x: 3262, z: 3400, level: 0 }, [posZ.lt(3330), floor(0)], {
            tol: 4,
            p: { waypoints: [{ x: 3260, z: 3335 }] },
        }),
        talk('juliet-start', JULIET, not(begun(ID)), { ch: ['I guess I could find him'] }),
        // Started, no items, at no known place: Romeo is the safe probe (finishes the quest at the last stage).
        talk('romeo-probe', ROMEO, [started(ID), noItems], { skip: 8 }),
    ],
});
