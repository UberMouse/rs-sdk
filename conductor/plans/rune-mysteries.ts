// Rune Mysteries (wiki/quests/rune-mysteries.md) as talk phases, chosen from the inventory so it resumes
// at any stage: Duke Horacio (Lumbridge castle, 2nd floor) gives the air talisman; Sedridor (Wizards' Tower
// basement, via the ground floor ladder, never upstairs: a lesser demon lives on the top floor) takes it and
// gives the research package; Aubury (Varrock rune shop) takes the package, and on a second talk gives the
// research notes; Sedridor takes the notes: the quest is complete and the talisman comes back.
// Dialog texts from server/content/scripts/areas/{area_lumbridge/duke_horacio,area_wizard_tower/sedridor,area_varrock/aubury}.rs2.
import { inv, questSteps, ran, talk, who } from '@conductor/plans/lib/quest-steps';

// The NPC names are unanchored patterns, as the plan always matched them.
const duke = who(/Duke Horacio/, { x: 3211, z: 3221, level: 1 });
const sedridor = who(/Sedridor/, { x: 3104, z: 9570, level: 0, tolerance: 2 });
const aubury = who(/Aubury/, { x: 3252, z: 3402, tolerance: 2 });
const notes = inv(/^notes$/i);
const pkg = inv('Research package');

export default questSteps('runemysteries', {
    name: 'rune-mysteries',
    description:
        'Rune Mysteries: Duke Horacio -> Sedridor -> Aubury (package, then notes) -> Sedridor; resumes from the inventory.',
    // The quest tab and the item handed on: talisman, package, notes.
    flags: { talisman: 'Air talisman', package: 'Research package', notes: notes.some },
    steps: [
        // The finish: Sedridor takes the notes (no choices) and completes the quest.
        talk('sedridor-notes', sedridor, notes.some),
        // Aubury has the package: talk again for his notes.
        talk('aubury-notes', aubury, [ran('aubury-package').some, pkg.none, notes.none]),
        talk('aubury-package', aubury, pkg.some, { ch: ['sent here with a package'] }),
        talk('sedridor-talisman', sedridor, ['Air talisman', ran('sedridor-talisman').none], {
            ch: ['looking for the head wizard', 'Ok, here you are', 'Yes, certainly'],
        }),
        talk('duke', duke, { ch: ['quests for me', 'Sure, no problem'] }),
    ],
});
