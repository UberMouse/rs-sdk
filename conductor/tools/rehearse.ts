// Rehearses a plan without a server: the real plan runner and engine on a small model of the game
// (conductor/rehearse/game.ts). One plain run, then one run per phase boundary with the plan and its client killed there
// and started again.
//
//   bun conductor/tools/rehearse.ts <plan> [--root <checkout>] [--quest <id>]
//   bun conductor/tools/rehearse.ts <plan> --check [--root <checkout>]
//   bun conductor/tools/rehearse.ts --route <route> --saves <dir> [--leg <name>] [--bank 'Item=n'] [--root <checkout>]
//   bun conductor/tools/rehearse.ts --route <route> --saves <dir> --shelf empty [--without <item,item>] [--leg <name>]
//
// <plan> is a name in conductor/plans/ or a plan file, played from several made-up accounts (rehearse/starts.ts): its
// needs, kit and withdrawals packed or banked, bare or geared. A restart fails when it ends otherwise than the plain
// run; its phases are printed, and the tool exits 1. A plain run that fails is the plan's fault or the model's. `--check`
// says which: it holds the model against every recorded phase run of the plan (conductor/runs of the checkout at --root
// and its worktrees) and prints those it could not have come to.
//
// `--route` rehearses each leg of a route from the save a live account left before it (`<stamp>-before-<leg>.sav` in
// --saves), its preps first.
//
// --die      at each kill the bot also dies: it starts again in Lumbridge with what a death leaves (tools/lib/death.ts),
//            and nothing it dropped. The bank is the start's plus what the plan has banked so far.
// --shelf    plays the legs that buy at the shops' real stock, refill and prices, with the shelves others leave: "full", "empty"
//            (for good) or "trickle" (one in 20 of what comes back is left), then none for every line, `:<item>` or
//            `:<shopkeeper>/<item>`; may be given again, a later one above an earlier. Each leg goes through the real route
//            runner, logged-out waits and new processes included; printed: how it ended, by which code, its ticks and
//            waits. No restarts. The tool exits 1 when a leg is left unmet. Training is "as recorded" (--root).
// --without  items the start is played without, by name: a save often holds what its leg would buy
// --root     the checkout whose recorded runs say what no quest fact knows (a herb identified, a lever pulled)
// --bank     more in the bank at the start of a leg, for a save older than the legs that would have supplied it
//
// What a new quest needs:
// 1. `wiki/quest-facts/<quest>.json`, which is generated: its steps, flags, items and journal. A trigger it lists in
//    `notRead`, or a var a step's conditions ask about that no step or flag sets, is a hole the model has too.
// 2. A plan that ends once that quest is done in the quest tab (`until`), or --quest.
// 3. Only tasks the model plays (rehearse/game.ts `run`); a run that comes to another ends there, saying which.
// 4. `--check` clean on the plan's recorded runs. With none recorded, read the "taken for granted" lines.
// Nothing about a quest is written by hand: moves, spawns, map items, drops and what npcs say come from the game's
// data. Not checked: that a click lands on the right one of two npcs or locs of one name, shop stock and prices without --shelf, a
// conversation's exact pages, how long anything takes, and a plan's branches on a task's outcome code (`last.code`): no
// modelled run ends with one, so a plan that needs one to go on looks stuck here.
// A pass can be wrong where the model is generous: an npc asked again at a later stage takes the same answers ("says it
// again" in the taken-for-granted lines; a live talk may fail on them), a shop asks an item's base value and stocks
// everything, an act only a recorded run knows ("as recorded") ends where that run ended, with no way walked there, and
// without --route the bank is made up, with plenty of the plan's kit and withdrawals.
// Known and no fault of a plan: the model leaves the bot where it stands when a target is within the spot's tolerance, so
// three talks and clicks around one camp look idle to the runner's idle rail. Lost City from a start at the Warrior's camp
// ends that way ("start, chop-leprechaun, shamus done"); a live bot walks to each of them.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { QuestFacts } from '../../wiki/world/quest-facts/types';
import { REPO_ROOT } from '../lib/env';
import { isPlan, type PlanDef } from '../lib/plan';
import type { Leg, LegSpec, RouteDef } from '../lib/route';
import { loadRoutePlans } from '../lib/run-cli';
import { errMessage, fail } from '../lib/util';
import shop from '../tasks/shop';
import { type Learned, NO_QUEST, NotModelled, type Shape } from '../rehearse/game';
import { kindOf, questOf, restartCases } from '../rehearse/cases';
import type { Opts } from '../rehearse/rehearse';
import { objNamed } from '../rehearse/data';
import { learn } from '../rehearse/learned';
import { recordedPhases, refuted, UNSEEN } from '../rehearse/recorded';
import { legsWithSaves, planOfLeg } from '../rehearse/route';
import { playAtShelves } from '../rehearse/shelf-route';
import { shelfRule, Shelves } from '../rehearse/shelves';
import { startsOf } from '../rehearse/starts';

const USAGE =
    "usage: bun conductor/tools/rehearse.ts <plan> [--check] [--die] [--root <checkout>] [--quest <id>]\n       bun conductor/tools/rehearse.ts --route <route> --saves <dir> [--leg <name>] [--bank 'Item=n'] [--shelf <rule>] [--without <item,item>] [--die] [--root <checkout>]";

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
            const why = refuted(r, facts, learn(runs, r.run));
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

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        check: { type: 'boolean', default: false },
        root: { type: 'string', default: REPO_ROOT },
        quest: { type: 'string' },
        route: { type: 'string' },
        saves: { type: 'string' },
        leg: { type: 'string' },
        bank: { type: 'string', default: '' },
        die: { type: 'boolean', default: false },
        shelf: { type: 'string', multiple: true },
        without: { type: 'string', default: '' },
    },
});
/** `--bank`: items by name that legs without a save of their own would have left there. */
const extra = Object.fromEntries(
    (values.bank ? values.bank.split(',') : []).map(row => {
        const [name, n] = row.split('=');
        const obj = objNamed(name!.trim());
        if (!obj || !Number.isInteger(Number(n))) fail(`bad --bank "${row}": <item name>=<count>`, 2);
        return [obj!, Number(n)];
    }),
);
/** One case per phase boundary of each start's plain run, killed and started again there; the cases that failed. */
async function rehearseAll(
    plan: PlanDef,
    facts: QuestFacts,
    starts: Shape[],
    learned: Learned,
    opts: Pick<Opts, 'preps' | 'goal' | 'die'> = {},
): Promise<number> {
    let failed = 0;
    let all = 0;
    let unmet = 0;
    for (const start of starts) {
        const cases = await restartCases(plan, facts, start, learned, opts);
        all += cases.length - 1;
        // A kill that ends as the failing plain run does counts for nothing, and no phase after its failure is tried.
        if (cases[0]!.failure) unmet++;
        for (const [n, c] of cases.entries()) {
            const rows = c.result.phases;
            if (n === 0) {
                for (const g of c.game.assumed) console.log(`taken for granted: ${g}`);
                console.log(`plain: ${rows.map(p => p.phase).join(' ')}`);
            }
            if (!c.failure) continue;
            if (n) failed++;
            console.log(
                `${n ? `${opts.die ? 'death' : 'restart'} after ${n} (${rows[n - 1]!.phase})` : 'no fault'}: ${kindOf(c.failure)}`,
            );
            for (const p of rows.slice(n ? n - 1 : -6, n ? n + 8 : undefined))
                console.log(`    ${p.phase.padEnd(20)} ${p.status}: ${p.reason} (stage ${p.stage}) [${p.holds}]`);
        }
    }
    const kind = opts.die ? 'deaths' : 'restarts';
    console.log(`${plan.name}: ${all - failed} of ${all} ${kind} end as the plain run should`);
    if (unmet) console.log(`${plan.name}: NOT PASSED, the plain run fails from ${unmet} of ${starts.length} starts`);
    return failed + unmet;
}

/** What the recorded runs of these plans under --root came to. */
async function learnedOf(plans: string[], facts: QuestFacts): Promise<Learned> {
    const read = await Promise.all(plans.map(p => recordedPhases(resolve(values.root), p, facts)));
    return learn(read.flatMap(r => r.runs));
}

/** The quest a leg is for, if any. */
const questOfLeg = (leg: Leg) => questOf({ name: leg.name, phases: [], until: leg.until });

/** The legs of `found` that buy, each at the shelves of `--shelf`; how many are left unmet. */
async function atShelves(route: RouteDef, found: { leg: Leg; start: Shape }[]): Promise<number> {
    const gone = new Set(values.without.split(',').map(n => objNamed(n.trim())));
    const kept = (items: Record<string, number> = {}) =>
        Object.fromEntries(Object.entries(items).filter(([o]) => !gone.has(o)));
    const rules = values.shelf!.map(text => {
        try {
            return shelfRule(text);
        } catch (e) {
            return fail(errMessage(e), 2);
        }
    });
    const { plans } = await loadRoutePlans(route);
    const buys = (s: LegSpec) =>
        s.task?.name === shop.name || plans.get(s)?.def.phases.some(p => p.task.name === shop.name);
    let unmet = 0;
    for (const { leg, start } of found.filter(f => [f.leg, ...(f.leg.prep ?? [])].some(buys))) {
        const names = [leg.plan ?? leg.name, ...(leg.prep ?? []).map(p => p.plan ?? p.name)];
        const facts = questOfLeg(leg) ? factsOf(plans.get(leg)!.def, questOfLeg(leg)) : NO_QUEST;
        const r = await playAtShelves({
            route: { ...route, legs: [leg] },
            start: {
                ...start,
                held: kept(start.held),
                worn: start.worn?.filter(o => !gone.has(o)),
                bank: { ...kept(start.bank), ...extra },
            },
            shelves: new Shelves(rules),
            plan: spec => plans.get(spec)!.def,
            source: spec => plans.get(spec)?.source,
            facts: () => facts,
            learned: () => learnedOf(names, facts),
        });
        const met = r.end.stop.kind === 'complete';
        if (!met) unmet++;
        const waited = Math.round(r.waits.reduce((n, w) => n + w.ms, 0) / 60_000);
        console.log(
            `== ${leg.name}, from ${start.name}: ${met ? 'goes on' : 'LEFT UNMET'} after ${r.processes} processes, ` +
                `${r.waits.length} waits logged out (${waited} minutes)`,
        );
        for (const x of r.runs) {
            const lacks = x.soldOut.map(l => `${l.short} ${l.item}`).join(', ');
            console.log(
                `    ${x.row}: ${x.status}${x.code ? ` ${x.code}` : ''}, ${x.ticks} ticks${lacks && `, sold out: ${lacks}`} - ${x.reason}`,
            );
        }
    }
    return unmet;
}

/** The legs of a route, each from the save taken before it; the cases that failed. */
async function rehearseRoute(name: string, dir: string): Promise<number> {
    const { default: route } = (await import(join(REPO_ROOT, 'conductor/routes', `${name}.ts`))) as {
        default: RouteDef;
    };
    let failed = 0;
    const found = legsWithSaves(route, dir, questOfLeg).filter(
        f => values.leg === undefined || values.leg === f.leg.name,
    );
    // A leg with no save is not rehearsed: a run of none must not read as a pass.
    if (!found.length) fail(`no save before ${values.leg ?? 'any leg'} of ${name} in ${dir}`, 2);
    const without = route.legs.filter(l => !l.skip && !found.some(f => f.leg === l)).map(l => l.name);
    if (values.leg === undefined && without.length) console.log(`no save, not rehearsed: ${without.join(', ')}`);
    if (values.shelf) return atShelves(route, found);
    for (const { leg, start } of found) {
        const quest = questOfLeg(leg);
        console.log(`== ${leg.name}, from ${start.name}`);
        const facts = quest ? factsOf(await planOf(leg.plan!), quest) : NO_QUEST;
        const names = [leg.plan ?? leg.name, ...(leg.prep ?? []).map(p => p.plan ?? p.name)];
        const preps = await Promise.all(
            (leg.prep ?? []).map(async p => ({ plan: await planOfLeg(p, planOf), until: p.until })),
        );
        const banked = { ...start, bank: { ...start.bank, ...extra } };
        failed += await rehearseAll(await planOfLeg(leg, planOf), facts, [banked], await learnedOf(names, facts), {
            preps,
            goal: leg.until,
            die: values.die,
        });
    }
    return failed;
}

if (values.route !== undefined) {
    if (positionals.length || values.saves === undefined) fail(USAGE, 2);
    process.exit((await rehearseRoute(values.route, resolve(values.saves))) ? 1 : 0);
}
if (positionals.length !== 1 || values.shelf) fail(USAGE, 2);
const plan = await planOf(positionals[0]!);
const facts = factsOf(plan, values.quest);
if (values.check) process.exit((await check(plan, facts, resolve(values.root))) ? 1 : 0);

const learned = await learnedOf([plan.name], facts);
process.exit((await rehearseAll(plan, facts, startsOf(plan, facts), learned, { die: values.die })) ? 1 : 0);
