// The promoted plans (conductor/plans/) against the curated methods (world.json `methods`): a plan's `method` and a
// method's `plans` record the same link, so neither drifts. Plans that name no method are printed as a to-do list.
// Every promoted plan also passes tools/lib/plan-lint.ts, and so does each shared module of conductor/plans/lib/.
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { checkPlanMethods } from '../tools/lib/methods';
import { paramKeys, unknownParams } from '../lib/param-keys';
import { definePlan, isPlan, phase as phaseOf, type PlanDef, type PlanView } from '../lib/plan';
import {
    FOUGHT_AGAIN,
    lintPlan,
    lintSource,
    ONE_TRY,
    TRIED_IS_MEANT,
    TRIES_DECIDED,
    TRIES_OFF_ROUTE,
    unsaidFights,
} from '../tools/lib/plan-lint';
import { fight, questSteps, task } from '../plans/lib/quest-steps';
import combat from '../tasks/combat';
import { planWarnings } from '../lib/plan-warnings';
import type { RouteDef } from '../lib/route';
import { WORLD } from '../lib/world-index';

const PLANS_DIR = join(REPO_ROOT, 'conductor/plans');
const ROUTES_DIR = join(REPO_ROOT, 'conductor/routes');

/** Each promoted plan's file, default export and source text, in file order. */
async function promotedPlans(): Promise<{ file: string; def: PlanDef; source: string }[]> {
    const out: { file: string; def: PlanDef; source: string }[] = [];
    for (const file of readdirSync(PLANS_DIR)
        .filter(f => f.endsWith('.ts'))
        .sort()) {
        const path = join(PLANS_DIR, file);
        const def = ((await import(path)) as { default?: unknown }).default;
        if (!isPlan(def)) throw new Error(`conductor/plans/${file} does not default-export a plan`);
        out.push({ file, def, source: readFileSync(path, 'utf8') });
    }
    return out;
}

test('every promoted plan and every method agree on the plans that run each method', async () => {
    const plans = (await promotedPlans()).map(p => p.def);
    const { errors, unlinked } = checkPlanMethods(plans, WORLD.methods);
    if (unlinked.length)
        console.log(`promoted plans with no method (to do: add a method record, or leave): ${unlinked.join(', ')}`);
    expect(errors).toEqual([]);
});

test('every promoted plan passes the plan lint', async () => {
    const problems = (await promotedPlans()).flatMap(({ file, def, source }) =>
        lintPlan(def, source).map(p => `conductor/plans/${file}: ${p}`),
    );
    expect(problems).toEqual([]);
});

// The kit is fetched whole or not at all (`kitUnless`), and the bank check knows no `least`: a field of the other would be silently ignored.
test('an entry has only the fields its list reads: `least` in a kit, `when` and `unless` in bankNeeds', async () => {
    const strays = (await promotedPlans()).flatMap(({ def }) => [
        ...(def.kit ?? []).filter(n => n.when ?? n.unless).map(() => `${def.name}: kit`),
        ...(def.needs ?? []).filter(n => n.when ?? n.unless ?? n.least).map(() => `${def.name}: needs`),
        ...(def.bankNeeds ?? []).filter(n => n.least).map(() => `${def.name}: bankNeeds`),
    ]);
    expect(strays).toEqual([]);
});

test('every plan in the lists of reasons is a promoted plan', async () => {
    const names = new Set((await promotedPlans()).map(p => p.def.name));
    for (const list of [ONE_TRY, FOUGHT_AGAIN, TRIED_IS_MEANT])
        expect(Object.keys(list).filter(n => !names.has(n))).toEqual([]);
});

/** The name of every plan a route plays, preps included. */
async function routePlans(): Promise<Set<string>> {
    const names = new Set<string>();
    for (const file of readdirSync(ROUTES_DIR).filter(f => f.endsWith('.ts'))) {
        const { default: route } = (await import(join(ROUTES_DIR, file))) as { default: RouteDef };
        for (const leg of route.legs)
            for (const spec of [leg, ...(leg.prep ?? [])]) if (spec.plan) names.add(spec.plan);
    }
    return names;
}

test('no route plays a plan whose tries nobody has priced: work them out, and move it to TRIES_DECIDED', async () => {
    const played = await routePlans();
    expect(played.has('ks-prep')).toBe(true);
    expect([...TRIES_OFF_ROUTE].filter(n => played.has(n))).toEqual([]);
    const promoted = new Set((await promotedPlans()).map(p => p.def.name));
    expect([...TRIES_OFF_ROUTE].filter(n => !promoted.has(n))).toEqual([]);
});

test('the tries decided on are the ones the plans have, and none costs much more than 300 ticks', async () => {
    const plans = new Map((await promotedPlans()).map(p => [p.def.name, p.def]));
    for (const [name, phases] of Object.entries(TRIES_DECIDED))
        for (const [phase, ticks] of Object.entries(phases)) {
            const found = plans.get(name)?.phases.find(p => p.name === phase);
            expect([name, phase, found?.onFail !== undefined && (found.maxFails ?? 1) > 1]).toEqual([
                name,
                phase,
                true,
            ]);
            expect([name, phase, ticks <= 330]).toEqual([name, phase, true]);
        }
});

test("a fight does not get the plan's default tries unsaid", () => {
    const at = { x: 3231, z: 3295, radius: 8 };
    const fought = (onFail?: 'fail' | 'retry') =>
        definePlan({
            name: 'draft',
            description: 'a draft',
            defaults: { onFail: 'retry', maxFails: 3 },
            until: () => false,
            phases: [phaseOf(combat, { target: 'Chicken', area: at }, { name: 'hens', ...(onFail && { onFail }) })],
        });
    expect(unsaidFights(fought())).toEqual(['hens']);
    expect(unsaidFights(fought('retry'))).toEqual([]);
    const draft = (own: object) => () =>
        questSteps('cook', {
            name: 'draft',
            description: 'a draft',
            fails: { retry: 3 },
            until: () => false,
            steps: [fight('hens', 'Chicken', at, own), task('hens-b', combat, { target: 'Chicken', area: at }, own)],
        });
    expect(draft({})).toThrow("fight hens: the plan's `fails` would try it again");
    expect(draft({ once: true })).not.toThrow();
    expect(draft({ skip: 3 })).not.toThrow();
});

// A shared module's phase names (a `lastDone(v, 'x')`, a builder's name) are checked against each plan that imports it.
test('every shared plan module passes the plan lint against each plan importing it', async () => {
    const plans = await promotedPlans();
    const lib = join(PLANS_DIR, 'lib');
    const problems: string[] = [];
    for (const file of readdirSync(lib).filter(f => f.endsWith('.ts'))) {
        const source = readFileSync(join(lib, file), 'utf8');
        const spec = new RegExp(`from '@conductor/plans/lib/${file.replace(/\.ts$/, '')}'`);
        for (const plan of plans.filter(p => spec.test(p.source)))
            problems.push(
                ...lintSource(plan.def, source).map(p => `conductor/plans/lib/${file} (for ${plan.file}): ${p}`),
            );
    }
    expect(problems).toEqual([]);
});

const isKit = (w: string) => w.startsWith('kit-assumed');
const notKit = (w: string) => !isKit(w);

// Warnings do not fail the suite (conductor/tools/plan-lint.ts prints them); the plans fixed for one stay clean.
test('the plans fixed for a plan warning stay clean', async () => {
    const plans = await promotedPlans();
    const total = plans.reduce((n, { def }) => n + planWarnings(def).length, 0);
    console.log(`plan warnings over ${plans.length} promoted plans: ${total} (bun conductor/tools/plan-lint.ts)`);
    const { def: fixed } = plans.find(p => p.file === 'earth-runecraft-28.ts')!;
    expect(planWarnings(fixed).filter(notKit)).toEqual([]);
    // `kit` is new: the plans that declare one are clean, the rest are a to-do list.
    for (const { file, def } of plans)
        if (def.kit?.length)
            expect(
                planWarnings(def)
                    .filter(isKit)
                    .map(w => `${file}: ${w}`),
            ).toEqual([]);
});

// A plain `z.object` drops a key it does not have, so a misspelt or stale param would run on the task's default.
// Checked on each phase's value as the loaded plan holds it, spreads and helper-built params included.
test("no promoted plan's phase passes a top-level param its task does not take", async () => {
    const unlisted: string[] = [];
    const dropped: string[] = [];
    for (const { file, def } of await promotedPlans())
        for (const p of def.phases) {
            if (!paramKeys(p.task.params)) unlisted.push(`${file}: phase "${p.name}" (${p.task.name})`);
            const keys = unknownParams(p.task.params, p.params ?? {});
            if (keys.length) dropped.push(`${file}: phase "${p.name}" (${p.task.name}) drops ${keys.join(', ')}`);
        }
    expect(unlisted).toEqual([]);
    expect(dropped).toEqual([]);
});

// A plan a route runs starts from whatever the legs before it left: a supply it does not declare stops the route there.
test('every plan a route runs declares its supplies', async () => {
    const ran = new Set<string>();
    for (const file of readdirSync(ROUTES_DIR).filter(f => f.endsWith('.ts'))) {
        const route = ((await import(join(ROUTES_DIR, file))) as { default: RouteDef }).default;
        for (const leg of route.legs)
            for (const spec of [leg, ...(leg.prep ?? [])]) if (spec.plan) ran.add(`${spec.plan}.ts`);
    }
    const plans = (await promotedPlans()).filter(p => ran.has(p.file));
    expect(plans.length).toBe(ran.size);
    expect(
        plans.flatMap(({ file, def }) =>
            planWarnings(def)
                .filter(w => isKit(w) || w.startsWith('assumed-items'))
                .map(w => `conductor/plans/${file}: ${w}`),
        ),
    ).toEqual([]);
});

test('the plans axe pattern takes every real axe and not a broken one, pickaxe, battleaxe or thrownaxe', () => {
    const axe = /^(?!broken ).* axe$/i;
    for (const name of ['Bronze axe', 'Steel axe', 'Rune axe', 'Dragon axe']) expect(axe.test(name)).toBe(true);
    for (const name of ['Broken axe', 'Bronze pickaxe', 'Bronze battleaxe', 'Bronze thrownaxe'])
        expect(axe.test(name)).toBe(false);
});

// A route hands these its bank record, so their first look at the bank is skipped; it must still happen when the pack
// holds what only that visit cleared.
test('a plan handed the bank record opens the bank at its start only when the pack needs clearing', async () => {
    const plans = await promotedPlans();
    const cases = [
        { file: 'knight-coins.ts', phase: 'check-bank', kept: 'Shark' },
        { file: 'slayer-supplies.ts', phase: 'open', kept: 'Coins' },
        { file: 'guild-runes-ironman.ts', phase: 'bank-coins', kept: 'Law rune' },
    ];
    for (const c of cases) {
        const { def } = plans.find(p => p.file === c.file)!;
        const when = def.phases.find(p => p.name === c.phase)!.when!;
        const holding = (...names: string[]) =>
            when({
                floor: 0,
                state: { player: { worldX: 2660 }, inventory: names.map(name => ({ name, count: 1 })) },
                bank: () => 0,
                runs: () => 0,
                inv: () => 0,
                free: 28 - names.length,
                coins: 0,
                purse: { need: 0, keep: 0 },
            } as unknown as PlanView);
        expect([c.file, holding(c.kept)]).toEqual([c.file, false]);
        expect([c.file, holding(c.kept, 'Bones')]).toEqual([c.file, true]);
    }
});
