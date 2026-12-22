// Rehearses a quest plan without a server: the real plan runner and engine on a small model of the game
// (conductor/rehearse/game.ts), started from several accounts, with acts that do nothing, results that lie, and the
// plan killed and started again. Thousands of runs cost what one live run does.
//
//   bun conductor/tools/rehearse.ts <plan> [--cases <n>] [--faults drop,misreport,cut,kill,lose] [--starts <file>|recorded]
//                                   [--seed <n>] [--root <checkout>] [--quest <id>]
//   bun conductor/tools/rehearse.ts <plan> --check [--root <checkout>]
//
// <plan> is a name in conductor/plans/ or a plan file. Prints one line per kind of failure: the phase, the reason, how
// many cases, and one seed; `--seed <n>` runs that case alone and prints its phases. Exits 1 when a case failed. The
// first case of each start has no fault and no kill: a failure among those says so, and is either the plan's own or
// the model's. `--check` says which: it holds the model against every recorded phase run of the plan (conductor/runs
// of the checkout at --root and its worktrees) and prints those it could not have come to.
//
// --cases    default 100; case n starts from start n (they repeat) with random seed n
// --faults   default all but `lose` (a quest item gone, which the quest gives again); `none` for none. `cut` ends a talk just
//            before the server saves what it told. No two faults fall on acts in a row
// --starts   a JSON list of accounts (Shape in rehearse/game.ts), or `recorded`: those of the plan's recorded runs.
//            Default: the plan's needs, kit and withdrawals packed or banked, bare or geared (rehearse/starts.ts)
//
// What a new quest needs:
// 1. `wiki/quest-facts/<quest>.json`, which is generated: its steps, flags, items and journal. A trigger it lists in
//    `notRead`, or a var a step's conditions ask about that no step or flag sets, is a hole the model has too.
// 2. A plan that ends once that quest is done in the quest tab (`until`), or --quest.
// 3. Only tasks the model plays (rehearse/game.ts `run`); a case that comes to another ends there, saying which.
// 4. `--check` clean on the plan's recorded runs. With none recorded, read the "taken for granted" lines.
// Nothing about a quest is written by hand: moves, spawns, map items, drops and what npcs say come from the game's
// data. Not checked: that a click lands on the right one of two npcs or locs of one name, shop stock and prices, a
// conversation's exact pages, how long anything takes, and a plan's branches on a task's outcome code (`last.code`): no
// modelled run ends with one, so a plan that needs one to go on looks stuck here.
// Known and no fault of a plan: the model leaves the bot where it stands when a target is within the spot's tolerance, so
// three talks and clicks around one camp look idle to the runner's idle rail. Lost City from a start at the Warrior's camp
// ends that way ("start, chop-leprechaun, shamus done"); a live bot walks to each of them.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { QuestFacts } from '../../wiki/world/quest-facts/types';
import { REPO_ROOT } from '../lib/env';
import { isPlan, type PlanDef } from '../lib/plan';
import { fail } from '../lib/util';
import { NotModelled, type Shape } from '../rehearse/game';
import { type Fault, FAULTS, questOf, rehearseCase } from '../rehearse/cases';
import { recordedPhases, recordedStarts, refuted, UNSEEN } from '../rehearse/recorded';
import { startsOf } from '../rehearse/starts';

const USAGE =
    'usage: bun conductor/tools/rehearse.ts <plan> [--cases n] [--faults drop,misreport,cut,kill,lose] [--starts <file>|recorded] [--seed n] [--check] [--root <checkout>] [--quest <id>]';

async function planOf(name: string): Promise<PlanDef> {
    const file = name.endsWith('.ts') ? resolve(name) : join(REPO_ROOT, 'conductor/plans', `${name}.ts`);
    if (!existsSync(file)) fail(`no plan ${file}\n${USAGE}`, 2);
    const { default: plan } = (await import(file)) as { default?: unknown };
    if (!isPlan(plan)) fail(`${file} does not default-export a plan`, 2);
    return plan as PlanDef;
}

function factsOf(plan: PlanDef, quest = questOf(plan)): QuestFacts {
    if (!quest) fail(`no quest in the tab ends ${plan.name}: name it with --quest`, 2);
    const file = join(REPO_ROOT, 'wiki/quest-facts', `${quest}.json`);
    if (!existsSync(file)) fail(`no quest facts for ${quest}: ${file} is generated, not written by hand`, 2);
    return JSON.parse(readFileSync(file, 'utf8')) as QuestFacts;
}

/** Counts the recorded phase runs the model could not have come to, printing them. */
async function check(plan: PlanDef, facts: QuestFacts, root: string): Promise<number> {
    const { runs, unread } = await recordedPhases(root, plan.name, facts);
    const left = new Map<string, number>();
    let bad = 0;
    let unseen = 0;
    for (const r of runs)
        try {
            const why = refuted(r, facts);
            if (why === UNSEEN) unseen++;
            if (!why || why === UNSEEN) continue;
            bad++;
            console.log(why);
        } catch (e) {
            if (!(e instanceof NotModelled)) throw e;
            left.set(e.message, (left.get(e.message) ?? 0) + 1);
        }
    for (const [why, n] of left) console.log(`left out: ${n} runs, ${why}`);
    if (unread) console.log(`left out: ${unread} runs with params their task no longer takes`);
    if (unseen) console.log(`left out: ${unseen} runs with nothing to see (cut short, run again, or the quest over)`);
    const tried = runs.length - unseen - [...left.values()].reduce((a, b) => a + b, 0);
    console.log(`${plan.name}: the model comes to ${tried - bad} of ${tried} recorded phase runs`);
    if (!tried) fail('nothing to hold the model against: is --root the checkout with the runs?', 1);
    return bad;
}

/** A failure as its kind: the numbers in it (seeds, tiles, counts) do not make another, its stage does. */
const kindOf = (f: { phase: string; reason: string }) => {
    const [, why, stage = ''] = /^(.*?)( \(stage \d+\))?$/s.exec(f.reason)!;
    return `${f.phase}: ${why!.replace(/\d+/g, 'n').slice(0, 220)}${stage}`;
};

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        cases: { type: 'string', default: '100' },
        faults: { type: 'string', default: FAULTS.filter(f => f !== 'lose').join(',') },
        starts: { type: 'string' },
        seed: { type: 'string' },
        check: { type: 'boolean', default: false },
        root: { type: 'string', default: REPO_ROOT },
        quest: { type: 'string' },
    },
});
if (positionals.length !== 1) fail(USAGE, 2);
const count = (flag: 'cases' | 'seed') => {
    const n = Number(values[flag]);
    if (!Number.isInteger(n) || n < 1) fail(`bad --${flag} "${values[flag]}": a whole number from 1`, 2);
    return n;
};
const faults = values.faults === 'none' ? [] : values.faults.split(',');
for (const f of faults) if (!FAULTS.includes(f as Fault)) fail(`bad --faults "${f}": ${FAULTS.join(', ')} or none`, 2);

const plan = await planOf(positionals[0]!);
const facts = factsOf(plan, values.quest);
if (values.check) process.exit((await check(plan, facts, resolve(values.root))) ? 1 : 0);

let starts: Shape[];
if (values.starts === undefined) starts = startsOf(plan, facts);
else if (values.starts === 'recorded')
    starts = recordedStarts((await recordedPhases(resolve(values.root), plan.name, facts)).runs);
else starts = JSON.parse(readFileSync(values.starts, 'utf8')) as Shape[];
if (!starts.length)
    fail(`no starts: ${values.starts === 'recorded' ? 'no recorded run began the quest' : 'an empty list'}`, 2);

const one = values.seed === undefined ? null : count('seed');
const seeds = one === null ? Array.from({ length: Math.max(count('cases'), starts.length) }, (_, i) => i + 1) : [one];
const kinds = new Map<string, { seeds: number[]; plain: number; starts: Set<string> }>();
const granted = new Set<string>();
const stops = new Set<string>();
for (const seed of seeds) {
    const c = await rehearseCase(plan, facts, starts, seed, faults as Fault[]);
    for (const a of c.game.assumed) granted.add(a);
    for (const p of c.result.stopped) stops.add(p);
    if (one !== null) {
        console.log(
            `case ${seed}: ${c.start.name}; ${c.plain ? 'no faults' : faults.join(', ')}; killed at ${c.kills.join(', ') || 'no tick'}`,
        );
        for (const p of c.result.phases) console.log(`  ${p.phase.padEnd(20)} ${p.status}: ${p.reason}`);
        console.log(`  ${c.result.status}: ${c.result.reason} (stage ${c.game.stage} of ${facts.complete})`);
    }
    if (!c.failure) continue;
    const kind = kindOf(c.failure);
    const k = kinds.get(kind) ?? { seeds: [], plain: 0, starts: new Set<string>() };
    kinds.set(kind, k);
    k.seeds.push(seed);
    k.starts.add(c.start.name);
    if (c.plain) k.plain++;
}
for (const g of granted) console.log(`taken for granted: ${g}`);
if (stops.size) console.log(`one fault stops the plan in: ${[...stops].join(', ')} (started again each time)`);
let failed = 0;
for (const [kind, k] of [...kinds].sort((a, b) => b[1].seeds.length - a[1].seeds.length)) {
    failed += k.seeds.length;
    const from = k.starts.size === 1 ? `, only from "${[...k.starts][0]}"` : '';
    const plain = k.plain ? `, ${k.plain} without any fault` : '';
    console.log(`${kind}: ${k.seeds.length} cases${plain}${from}, --seed ${k.seeds[0]}`);
}
console.log(
    `${plan.name} (${facts.id}): ${seeds.length - failed} of ${seeds.length} cases end with the quest done, from ${starts.length} starts`,
);
process.exit(failed ? 1 : 0);
