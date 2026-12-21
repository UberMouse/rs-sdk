// Rune Mysteries (wiki/quests/rune-mysteries.md) as talk phases, chosen from the inventory so it resumes
// at any stage: Duke Horacio (Lumbridge castle, 2nd floor) gives the air talisman; Sedridor (Wizards' Tower
// basement, via the ground floor ladder, never upstairs: a lesser demon lives on the top floor) takes it and
// gives the research package; Aubury (Varrock rune shop) takes the package, and on a second talk gives the
// research notes; Sedridor takes the notes: the quest is complete and the talisman comes back.
// Dialog texts from server/content/scripts/areas/{area_lumbridge/duke_horacio,area_wizard_tower/sedridor,area_varrock/aubury}.rs2.
import { talkTo } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';

const duke = { npc: 'Duke Horacio', at: { x: 3211, z: 3221, level: 1 } };
const sedridor = { npc: 'Sedridor', at: { x: 3104, z: 9570, level: 0, tolerance: 2 } };
const aubury = { npc: 'Aubury', at: { x: 3252, z: 3402, tolerance: 2 } };

export default questPlan('runemysteries', {
    name: 'rune-mysteries',
    description:
        'Rune Mysteries: Duke Horacio -> Sedridor -> Aubury (package, then notes) -> Sedridor; resumes from the inventory.',
    phases: [
        // The finish: Sedridor takes the notes (no choices) and completes the quest.
        talkTo('sedridor-notes', sedridor, v => v.inv(/^notes$/i) > 0),
        // Aubury has the package: talk again for his notes.
        talkTo(
            'aubury-notes',
            aubury,
            v => v.runs('aubury-package') > 0 && v.inv('Research package') === 0 && v.inv(/^notes$/i) === 0,
        ),
        talkTo('aubury-package', aubury, v => v.inv('Research package') > 0, undefined, {
            choices: ['sent here with a package'],
        }),
        talkTo(
            'sedridor-talisman',
            sedridor,
            v => v.inv('Air talisman') > 0 && v.runs('sedridor-talisman') === 0,
            undefined,
            { choices: ['looking for the head wizard', 'Ok, here you are', 'Yes, certainly'] },
        ),
        talkTo('duke', duke, undefined, undefined, { choices: ['quests for me', 'Sure, no problem'] }),
    ],
    // The quest tab and the item handed on: talisman, package, notes.
    progress: v =>
        [
            v.quest('runemysteries'),
            v.inv('Air talisman') > 0 ? 'talisman' : '',
            v.inv('Research package') > 0 ? 'package' : '',
            v.inv(/^notes$/i) > 0 ? 'notes' : '',
        ].join('|'),
});
