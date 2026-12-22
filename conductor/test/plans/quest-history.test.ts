// A quest plan must know where it is after a restart that also restarts the client, which empties the dialog and message
// history. A plan that reads its stage from what was said therefore reads the quest journal, too (`readJournal` and
// `written`, lib/quest-steps.ts; or `stageStale` and `stageIs`, lib/quest-stage.ts), or stands below with what tells it the stage instead. To see whether it holds:
//   bun conductor/tools/resume-check.ts <plan> --root <checkout with the runs>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'bun:test';

/**
 * Plans that read the history and no journal: what tells them the stage after a restart; `LOST`, that nothing does and
 * the plan ends (tools/resume-check.ts); or `UNSETTLED`, that they go back to an earlier talk there and nobody has
 * looked in the scripts whether it can be had again. A LOST or UNSETTLED plan reads the journal before it joins a route.
 */
const LOST = 'lost';
const UNSETTLED = 'unsettled';
const WITHOUT_JOURNAL: Record<string, string> = {
    'death-plateau': 'no journal read yet',
    'elemental-workshop':
        "the machines say again how they stand when they are used; no journal tells the puzzle's state",
    'jungle-potion': 'Trufitus gives the clue again (`clue`)',
    'lost-city': 'Shamus tells the way again',

    biohazard: LOST,
    'fight-arena': LOST,
    'tourist-trap': LOST,
    'tree-gnome-village': LOST,

    'big-chompy-bird-hunting': UNSETTLED,
    'demon-slayer': UNSETTLED,
    'dragon-slayer': UNSETTLED,
    'dwarf-cannon': UNSETTLED,
    'fremennik-trials': UNSETTLED,
    'gertrudes-cat': UNSETTLED,
    'grand-tree': UNSETTLED,
    'monks-friend': UNSETTLED,
    'nature-spirit': UNSETTLED,
    'scorpion-catcher': UNSETTLED,
    'shilo-village': UNSETTLED,
    'vampire-slayer': UNSETTLED,
};

const HISTORY = /\b(heard|heardPage|said|saidLine|saidPage|unsaid|recentDialogs|gameMessages)\b/;
const JOURNAL = /\breadJournal\(|\bjournalSays\(|\bstageStale\(/;
const dir = join(import.meta.dir, '../../plans');
const quests = readdirSync(dir)
    .filter(f => f.endsWith('.ts'))
    .map(f => ({ name: f.slice(0, -3), text: readFileSync(join(dir, f), 'utf8') }))
    .filter(({ text }) => /\b(questSteps|questPlan)\(/.test(text));

test('the quest plans are found', () => {
    expect(quests.length).toBeGreaterThan(45);
});

test('a quest plan that reads what was said reads the journal, too, or is listed with what it does instead', () => {
    const bare = quests.filter(({ text }) => HISTORY.test(text) && !JOURNAL.test(text)).map(q => q.name);
    expect(bare.sort()).toEqual(Object.keys(WITHOUT_JOURNAL).sort());
});

test("no plan reads the journal both ways: each names its phase `journal-read` and keeps its own read's age", () => {
    const both = quests.filter(({ text }) => /\breadJournal\(/.test(text) && /\bstageStale\(/.test(text));
    expect(both.map(q => q.name)).toEqual([]);
});
