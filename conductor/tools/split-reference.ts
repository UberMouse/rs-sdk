// Adds a finished route run to the split timer's reference runs (plan-view/reference-runs.json), or counts it again: its
// ticks per leg, and how far it was when, from the logs and saves of its runs directory. Design: conductor/docs/plan-view.md, Path to max.
//
//   bun conductor/tools/split-reference.ts <runs directory> --name <run>      # and --dry to only print
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fail, parseCli } from '../lib/util';
import referenceRuns from './plan-view/reference-runs.json';
import { type Curve, progressOf, type ReferenceRun, type Steps, thin } from './plan-view/split-pace';
import { sectionsOf } from './plan-view/split-sections';
import { SplitsLogs } from './plan-view/splits-logs';

const usage = 'usage: bun conductor/tools/split-reference.ts <runs directory> --name <run> [--dry]';
const { values, positionals } = parseCli({ name: { type: 'string' }, dry: { type: 'boolean' } }, usage);
const [dir] = positionals;
if (!dir || !values.name) fail(usage, 2);

/** How far a kept curve may be off the run, in ticks and as a share of its section: the larger counts. */
const OFF_TICKS = 15;
const OFF_SHARE = 0.005;
/** Steps closer together than this, in ticks and as a share of the leg, are one. */
const STEP_TICKS = 15;
const STEP_SHARE = 0.04;

const read = await new SplitsLogs().read(values.name, resolve(dir), Date.now(), [], true);
if (!read) fail(`no legs of the route with ticks in ${dir}`);
const { count, route, complete } = read;
if (!complete) console.warn('the route has not ended complete here: its last legs may be missing');
if (count.before) fail(`${count.before} ticks come before the first leg: this is not a run from the start`);

const legs = Object.entries(count.legs);
const total = legs.reduce((a, [, t]) => a + t, 0);
if (total !== count.ticks) fail(`the legs add up to ${total}, the run to ${count.ticks}`);
for (const [leg, ticks] of legs) console.log(`${String(ticks).padStart(7)}  ${leg}`);
console.log(`${String(count.ticks).padStart(7)}  ${values.name}, ${legs.length} legs`);

const sections = sectionsOf(Object.keys(count.legs), route);
const progress = progressOf(count.trail, sections);
const curves: Record<string, Curve> = {};
for (const [id, curve] of progress.curves) {
    const end = curve.at(-1)![1];
    // XP that no longer grows says nothing more
    const useful = curve.filter(([xp], i) => xp !== curve[i - 1]?.[0] || xp !== curve[i + 1]?.[0]);
    if (useful.at(-1)![0] > useful[0]![0])
        curves[id] = thin(useful, Math.max(OFF_TICKS, OFF_SHARE * end)).map(([xp, t]) => [Math.round(xp), t]);
}
const steps: Record<string, Steps> = {};
for (const [leg, all] of progress.steps) {
    const ticks = count.legs[leg]!;
    const apart = Math.max(STEP_TICKS, STEP_SHARE * ticks);
    const kept: Steps = [];
    for (const step of all) if (step[1] - (kept.at(-1)?.[1] ?? 0) >= apart && ticks - step[1] >= apart) kept.push(step);
    // a leg judged by XP needs none
    if (kept.length && !sections.get(leg)!.main?.includes(leg) && !leg.includes('/')) steps[leg] = kept;
}
console.log(
    `curves: ${Object.entries(curves)
        .map(([id, c]) => `${id} ${c.length}`)
        .join(', ')}; steps of ${Object.keys(steps).length} legs`,
);

if (!values.dry) {
    const others = (referenceRuns as unknown as ReferenceRun[]).filter(r => r.name !== values.name);
    const all = [...others, { name: values.name, ticks: count.ticks, legs, curves, steps }];
    const file = join(import.meta.dir, 'plan-view/reference-runs.json');
    // a pair to a line, as oxfmt has it
    writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`);
    console.log(`written to ${file}`);
}
