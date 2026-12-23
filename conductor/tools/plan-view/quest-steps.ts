// The steps of each quest as a run played them, for the panel's "step 5 of 23" (lib/now/quest-steps.json):
//   bun conductor/tools/plan-view/quest-steps.ts <run folder> > conductor/lib/now/quest-steps.json
// A step is a phase of the quest's plan, in the order they were first played. Run it on the logs of the best run whenever that
// changes; a plan whose phases have been renamed since shows no step until then.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PLAN_LOG } from '../../lib/run-logs';
import { QUESTS } from '../../lib/quests';
import { Tail } from './store';

const dir = process.argv[2];
if (!dir) throw new Error('Usage: bun conductor/tools/plan-view/quest-steps.ts <run folder>');

/** "Lost City" is played by the plan lost-city. */
const planOf = (quest: string): string =>
    quest
        .toLowerCase()
        .replace(/['’!.]/g, '')
        .replace(/^the /, '')
        .replace(/[^a-z0-9]+/g, '-');
/** The quest plans that go by another name. */
const OTHERS = ['waterfall-rush', 'rune-mysteries'];
const quests = new Set([...Object.values(QUESTS).map(q => planOf(q.name)), ...OTHERS]);

const steps: Record<string, string[]> = {};
const missed = new Set(quests);
for (const file of readdirSync(dir).sort()) {
    if (!PLAN_LOG.test(file)) continue;
    const plan = file.replace(/^.*-plan-/, '').replace(/\.ndjson$/, '');
    if (!quests.has(plan)) continue;
    missed.delete(plan);
    const order = (steps[plan] ??= []);
    for (const e of new Tail(join(dir, file)).read())
        if (e.type === 'phase-start' && !order.includes(String(e.phase))) order.push(String(e.phase));
}
console.error(`${Object.keys(steps).length} quests, ${missed.size} not played by a plan of their name`);
console.log(JSON.stringify(steps, null, 4));
