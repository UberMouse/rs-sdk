// What the run watchdog holds a route's legs and Slayer tasks to (lib/leg-pace.ts): writes it from finished runs, and lists
// the work it has nothing for.
//
//   bun conductor/tools/leg-pace.ts --list                       the route's legs and the Slayer kinds without a figure
//   bun conductor/tools/leg-pace.ts <runs directory>... [--out <file>]     builds lib/leg-pace.json anew from these runs
//
// Add a finished run by naming its directory with those of the runs before it: the file keeps nothing of a run left out.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { withoutExpectation } from '../lib/leg-pace';
import { methodRateOf } from '../lib/method-rate';
import type { PlanDef } from '../lib/plan';
import type { LegSpec, RouteDef } from '../lib/route';
import { slayerSpecOf } from '../lib/slayer/coverage';
import { fail, parseCli } from '../lib/util';
import { buildReference, playedIn } from './lib/leg-pace';

const usage = 'usage: bun conductor/tools/leg-pace.ts --list | <runs directory>... [--out <file>]';
const { values, positionals } = parseCli({ list: { type: 'boolean' }, out: { type: 'string' } }, usage);
if (Boolean(values.list) === positionals.length > 0) fail(usage, 2);

if (values.list) {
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
    const ref = buildReference(positionals.map(d => playedIn(resolve(d))));
    writeFileSync(out, `${JSON.stringify(ref, null, 4)}\n`);
    execFileSync(join(REPO_ROOT, 'node_modules/.bin/oxfmt'), [out]);
    console.log(`${Object.keys(ref.legs).length} legs and ${Object.keys(ref.kinds).length} Slayer kinds in ${out}`);
}
