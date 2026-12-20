// Lints plans: the errors of lib/plan-lint.ts and the warnings of lib/plan-warnings.ts.
//
//   bun conductor/tools/plan-lint.ts [<plan file>...]     (no file: every promoted plan in conductor/plans/)
//
// Prints `<file>: <problem>` per error and `<file>: warning: <warning>` per warning; exits 1 on an error, 0 otherwise
// (a warning never fails). The same warnings print when `run-task.ts --plan` starts.
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { isPlan } from '../lib/plan';
import { lintPlan } from '../lib/plan-lint';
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
    const def = ((await import(file)) as { default?: unknown }).default;
    if (!isPlan(def)) {
        console.log(`${basename(file)}: does not default-export a plan`);
        errors++;
        continue;
    }
    for (const p of lintPlan(def, readFileSync(file, 'utf8'))) {
        console.log(`${basename(file)}: ${p}`);
        errors++;
    }
    for (const w of planWarnings(def)) {
        console.log(`${basename(file)}: warning: ${w}`);
        warnings++;
    }
}
console.log(`${files.length} plans, ${errors} errors, ${warnings} warnings`);
process.exit(errors > 0 ? 1 : 0);
