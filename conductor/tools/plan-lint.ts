// Lints plans: the errors of tools/lib/plan-lint.ts and the warnings of lib/plan-warnings.ts.
//
//   bun conductor/tools/plan-lint.ts [<plan file>...]     (no file: every promoted plan in conductor/plans/)
//
// An error is also a plan that will not load (a phase name used twice).
// Prints `<file>: <problem>` per error and `<file>: warning: <warning>` per warning; exits 1 on an error, 0 otherwise
// (a warning never fails). The same warnings print when `run-task.ts --plan` starts.
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { isPlan } from '../lib/plan';
import { lintPlan, TRIES_UNDECIDED, untriedPhases } from './lib/plan-lint';
import { errMessage } from '../lib/util';
import { planWarnings } from '../lib/plan-warnings';

const PLANS_DIR = join(REPO_ROOT, 'conductor/plans');
const given = process.argv.slice(2);
const files = given.length
    ? given.map(f => resolve(f))
    : readdirSync(PLANS_DIR)
          .filter(f => f.endsWith('.ts'))
          .sort()
          .map(f => join(PLANS_DIR, f));

let errors = 0;
let warnings = 0;
for (const file of files) {
    let def: unknown;
    try {
        def = ((await import(file)) as { default?: unknown }).default;
    } catch (e) {
        // definePlan throws on a plan it refuses (a phase name used twice): an error here, before a launch finds it
        console.log(`${basename(file)}: can't load: ${errMessage(e)}`);
        errors++;
        continue;
    }
    if (!isPlan(def)) {
        console.log(`${basename(file)}: does not default-export a plan`);
        errors++;
        continue;
    }
    const source = readFileSync(file, 'utf8');
    for (const p of lintPlan(def, source)) {
        console.log(`${basename(file)}: ${p}`);
        errors++;
    }
    const untried = TRIES_UNDECIDED.has(def.name) ? untriedPhases(def).length : 0;
    if (untried) {
        console.log(
            `${basename(file)}: warning: ${untried} phases set maxFails without onFail: no second try (undecided)`,
        );
        warnings++;
    }
    for (const w of planWarnings(def, source)) {
        console.log(`${basename(file)}: warning: ${w}`);
        warnings++;
    }
}
console.log(`${files.length} plans, ${errors} errors, ${warnings} warnings`);
process.exit(errors > 0 ? 1 : 0);
