// What the run watchdog holds a route's legs and Slayer tasks to (lib/leg-pace.ts): writes it from finished runs, and lists
// the work it has nothing for.
//
//   bun conductor/tools/leg-pace.ts --list                       the route's legs and the Slayer kinds without a figure
//   bun conductor/tools/leg-pace.ts <runs directory>... [--fill] [--out <file>]
//                                                                puts these runs in lib/leg-pace.json; those in it stay, a run
//                                                                named again replaces its own. --fill: only for the legs and
//                                                                kinds it has nothing for (runs of an older plan)
//   bun conductor/tools/leg-pace.ts --report <runs directory>    the reports of all its legs, as a run says them when each ends
import { execFileSync } from 'node:child_process';
import { readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { PACE_REFERENCE, withoutExpectation } from '../lib/leg-pace';
import { reportOf } from '../lib/leg-report-logs';
import { methodRateOf } from '../lib/method-rate';
import type { PlanDef } from '../lib/plan';
import type { LegSpec, RouteDef } from '../lib/route';
import { slayerSpecOf } from '../lib/slayer/coverage';
import { PLAN_LOG } from '../lib/run-logs';
import { fail, parseCli } from '../lib/util';
import { filledFrom, playedIn, withRuns } from './lib/leg-pace';

const usage =
    'usage: bun conductor/tools/leg-pace.ts --list | --report <runs directory> | <runs directory>... [--fill] [--out <file>]';
const { values, positionals } = parseCli(
    { list: { type: 'boolean' }, report: { type: 'string' }, fill: { type: 'boolean' }, out: { type: 'string' } },
    usage,
);
if ([values.list, values.report, positionals.length > 0].filter(Boolean).length !== 1) fail(usage, 2);

if (values.report) {
    const dir = resolve(values.report);
    for (const f of readdirSync(dir)
        .filter(x => PLAN_LOG.test(x))
        .sort()) {
        const line = reportOf(join(dir, f));
        if (line) console.log(`${basename(f).slice(0, 16)} ${line}`);
    }
} else if (values.list) {
    const { default: route } = (await import('../routes/ironman')) as { default: RouteDef };
    const kinds = new Set<string>();
    const legs: { name: string; measuredMethod: boolean }[] = [];
    const add = async (name: string, spec: LegSpec) => {
        const def = spec.plan
            ? ((await import(`../plans/${spec.plan}.ts`)) as { default: PlanDef }).default
            : undefined;
        for (const s of (def && slayerSpecOf(def.phases))?.spots ?? []) kinds.add(s.key);
        legs.push({ name, measuredMethod: methodRateOf(def?.method, def?.rateSkill) !== undefined });
    };
    for (const leg of route.legs) {
        await add(leg.name, leg);
        for (const prep of leg.prep ?? []) await add(`${leg.name}/${prep.name}`, prep);
    }
    const none = withoutExpectation(legs, [...kinds]);
    const main = none.legs.filter(l => !l.includes('/'));
    // the same few errands stand before many legs
    const preps = Map.groupBy(
        none.legs.filter(l => l.includes('/')),
        l => l.slice(l.indexOf('/') + 1),
    );
    console.log(`legs without a figure, ${main.length} of ${route.legs.length}: ${main.join(', ')}`);
    console.log(
        `preps without a figure, by name and the legs they stand before: ${[...preps].map(([p, l]) => `${p} ${l.length}`).join(', ')}`,
    );
    console.log(`Slayer kinds without a figure, ${none.kinds.length} of ${kinds.size}: ${none.kinds.join(', ')}`);
} else {
    const out = resolve(values.out ?? join(REPO_ROOT, 'conductor/lib/leg-pace.json'));
    const ref = (values.fill ? filledFrom : withRuns)(
        PACE_REFERENCE,
        positionals.map(d => playedIn(resolve(d))),
    );
    // beside it and then in its place: a run may start at any moment and read it
    const tmp = join(dirname(out), `.${process.pid}.${basename(out)}`);
    writeFileSync(tmp, `${JSON.stringify(ref, null, 4)}\n`);
    execFileSync(join(REPO_ROOT, 'node_modules/.bin/oxfmt'), [tmp]);
    renameSync(tmp, out);
    console.log(`${Object.keys(ref.legs).length} legs and ${Object.keys(ref.kinds).length} Slayer kinds in ${out}`);
}
