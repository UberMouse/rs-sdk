// Adds a finished route run to the split timer's reference runs (plan-view/reference-runs.json), or counts it again: its
// ticks per leg, from the logs and saves of its runs directory. Design: conductor/docs/plan-view.md, Path to max.
//
//   bun conductor/tools/split-reference.ts <runs directory> --name <run>      # and --dry to only print
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fail, parseCli } from '../lib/util';
import referenceRuns from './plan-view/reference-runs.json';
import type { ReferenceRun } from './plan-view/splits';
import { SplitsLogs } from './plan-view/splits-logs';

const usage = 'usage: bun conductor/tools/split-reference.ts <runs directory> --name <run> [--dry]';
const { values, positionals } = parseCli({ name: { type: 'string' }, dry: { type: 'boolean' } }, usage);
const [dir] = positionals;
if (!dir || !values.name) fail(usage, 2);

const read = await new SplitsLogs().read(values.name, resolve(dir));
if (!read) fail(`no legs of the route with ticks in ${dir}`);
const { count, runs, complete } = read;
if (!complete) console.warn('the route has not ended complete here: its last legs may be missing');
if (count.before) fail(`${count.before} ticks come before the first leg: this is not a run from the start`);

const order = [...new Set(runs.map(r => r.leg))];
const legs = order.map((leg): [string, number] => [leg, count.legs[leg] ?? 0]);
const total = legs.reduce((a, [, t]) => a + t, 0);
if (total !== count.ticks) fail(`the legs add up to ${total}, the run to ${count.ticks}`);
for (const [leg, ticks] of legs) console.log(`${String(ticks).padStart(7)}  ${leg}`);
console.log(`${String(count.ticks).padStart(7)}  ${values.name}, ${legs.length} legs`);

if (!values.dry) {
    const others = (referenceRuns as unknown as ReferenceRun[]).filter(r => r.name !== values.name);
    const all = [...others, { name: values.name, ticks: count.ticks, legs }];
    const file = join(import.meta.dir, 'plan-view/reference-runs.json');
    writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`);
    console.log(`written to ${file}`);
}
