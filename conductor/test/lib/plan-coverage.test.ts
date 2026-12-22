import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import { definePlan, isPlan, phase, type PlanDef, type PlanView } from '../../lib/plan';
import { coverageWarnings, levelGaps, levelGoals } from '../../lib/plan-coverage';
import { masterKinds, unhandledKinds } from '../../lib/slayer/coverage';
import { slayerPhases, TURAEL_SPOTS, VANNAKA_SPOTS, type SlayerPlanSpec } from '../../lib/slayer-plan';
import bank from '../../tasks/bank';
import combat from '../../tasks/combat';

const area = { x: 2898, z: 9766, radius: 13 };
const ranged = (v: PlanView) => v.level('Ranged');
/** The source a plan like this would have: the plan-equiv corpus draws its numbers and names from it. */
const SOURCE = `
const TIERS = [{ name: 'Shortbow', from: 1, to: 20 }, { name: 'Oak shortbow', from: 20, to: 45 }, { name: 'Magic shortbow', from: 50, to: 99 }];
`;
const fight = (name: string, from: number, to: number) =>
    phase(
        combat,
        { target: 'Man', area, skill: 'Ranged', weapon: name },
        { name: `fight-${from}`, when: v => ranged(v) >= from && ranged(v) < to && v.inv(name) > 0 },
    );
const plan = (phases: PlanDef['phases'], extra: Partial<PlanDef> = {}) =>
    definePlan({ name: 'cov-test', until: v => ranged(v) >= 99, phases, ...extra });

const tiers = (...t: [string, number, number][]) => t.map(([n, a, b]) => fight(n, a, b));
const gaps = (def: PlanDef) => levelGaps(def, SOURCE, 'Ranged', 99);

describe('coverage-level-gap', () => {
    test('reads the skill and the level a plan stops at off its `until`', () => {
        expect(levelGoals(plan(tiers(['Shortbow', 1, 99])))).toEqual([{ skill: 'Ranged', level: 99 }]);
        expect(levelGoals(plan(tiers(['Shortbow', 1, 99]), { until: undefined }))).toEqual([]);
        expect(levelGoals(plan(tiers(['Shortbow', 1, 99]), { until: v => v.inv('Logs') > 5 }))).toEqual([]);
    });

    test('a level no phase can work is named, as a range', () => {
        const def = plan(tiers(['Shortbow', 1, 20], ['Oak shortbow', 20, 45], ['Magic shortbow', 50, 99]));
        expect(gaps(def)).toEqual([45, 46, 47, 48, 49]);
        const w = coverageWarnings(def, SOURCE);
        expect(w).toHaveLength(1);
        expect(w[0]).toStartWith('coverage-level-gap');
        expect(w[0]).toContain('Ranged 45-49');
        expect(w[0]).toContain('stops at Ranged 99');
    });

    test('contiguous tiers leave no gap', () => {
        const def = plan(tiers(['Shortbow', 1, 20], ['Oak shortbow', 20, 50], ['Magic shortbow', 50, 99]));
        expect(gaps(def)).toEqual([]);
        expect(coverageWarnings(def, SOURCE)).toEqual([]);
    });

    test('a bow asked for with `held` is found: the synthetic bows are strung', () => {
        const held = phase(
            combat,
            { target: 'Man', area, skill: 'Ranged', weapon: 'Shortbow' },
            { name: 'held', when: v => ranged(v) < 99 && v.held('Shortbow') > 0 },
        );
        expect(gaps(plan([held]))).toEqual([]);
        expect(gaps(plan([held, ...tiers(['Oak shortbow', 50, 99])]))).toEqual([]);
    });

    test('a plan that starts at a floor is gap-free from it, and a hole of one level is found', () => {
        expect(gaps(plan(tiers(['Oak shortbow', 40, 99])))).toEqual([]);
        const def = plan(tiers(['Shortbow', 1, 20], ['Oak shortbow', 21, 99]));
        expect(gaps(def)).toEqual([20]);
        expect(coverageWarnings(def, SOURCE)[0]).toContain('Ranged 20 ');
    });

    test('a phase that applies at every level (a restock) does not close a gap', () => {
        const restock = phase(bank, { area }, { name: 'restock', when: v => v.inv('Coins') < 100 });
        const always = phase(bank, { area }, { name: 'always' });
        const def = plan([restock, always, ...tiers(['Shortbow', 1, 20], ['Magic shortbow', 50, 99])]);
        expect(gaps(def)).toEqual(Array.from({ length: 30 }, (_, i) => 20 + i));
    });

    test('a phase that names the skill and does not read its level covers every level it applies at', () => {
        const all = phase(
            combat,
            { target: 'Man', area, skill: 'Ranged' },
            { name: 'fight-any', when: v => v.free > 3 },
        );
        expect(gaps(plan([all, ...tiers(['Shortbow', 1, 20])]))).toEqual([]);
    });

    test('a plan with no phase that works the skill has no range to hold a gap', () => {
        const restock = phase(bank, { area }, { name: 'restock' });
        expect(gaps(plan([restock]))).toEqual([]);
    });

    test('needs the plan source: without it the check is skipped', () => {
        const def = plan(tiers(['Shortbow', 1, 20], ['Magic shortbow', 50, 99]));
        expect(coverageWarnings(def)).toEqual([]);
        expect(coverageWarnings(def, SOURCE)).toHaveLength(1);
    });
});

const spec = (spots: SlayerPlanSpec['spots'], reroll: boolean): SlayerPlanSpec => ({
    master: 'Vannaka',
    spots,
    reroll,
});
const slayerPlan = (s: SlayerPlanSpec) => definePlan({ name: 'slayer-test', phases: slayerPhases(s) });

describe('coverage-slayer-kind', () => {
    test("a master's kinds come from the content", () => {
        const kinds = masterKinds('Vannaka');
        expect(kinds).toContain('hill giants');
        expect(kinds).toContain('blue dragons');
        expect(masterKinds('Turael')).toContain('monkeys');
    });

    test('without a reroll every kind with no spot is named', () => {
        const missing = unhandledKinds(spec(VANNAKA_SPOTS, false));
        expect(missing).toContain('bronze dragons');
        expect(missing).not.toContain('hill giants');
        const w = coverageWarnings(slayerPlan(spec(VANNAKA_SPOTS, false)));
        expect(w).toHaveLength(1);
        expect(w[0]).toStartWith('coverage-slayer-kind: Vannaka assigns');
        expect(w[0]).toContain('bronze dragons');
        expect(w[0]).toContain('does not reroll');
    });

    test("a reroll takes back every kind but Turael's own", () => {
        const missing = unhandledKinds(spec(VANNAKA_SPOTS, true));
        // goblins is one of Turael's, which he will not replace; bronze dragons, with no spot, is rerolled
        expect(missing).toContain('goblins');
        expect(missing).not.toContain('bronze dragons');
        expect(missing.every(k => masterKinds('Turael').includes(k))).toBe(true);
        expect(unhandledKinds(spec([...VANNAKA_SPOTS, ...TURAEL_SPOTS], true))).not.toContain('goblins');
    });

    test('a plan that is not a Slayer plan has no kinds to cover', () => {
        expect(coverageWarnings(plan(tiers(['Shortbow', 1, 99])))).toEqual([]);
    });
});

const described = (description?: string) => plan(tiers(['Shortbow', 1, 99]), { description });

describe('coverage-minutes-stop', () => {
    test('a `minutes:` budget in the description or the source is flagged', () => {
        expect(coverageWarnings(described('trains Ranged; run with --until minutes:30'))[0]).toContain('minutes:30');
        const w = coverageWarnings(described(), '// run: bun conductor/run-task.ts bot --plan x --until minutes:5\n');
        expect(w).toHaveLength(1);
        expect(w[0]).toStartWith('coverage-minutes-stop');
        expect(w[0]).toContain('ticks');
    });

    test('ticks budgets and prose about minutes are not', () => {
        expect(coverageWarnings(described('run with --until ticks:3000'))).toEqual([]);
        expect(
            coverageWarnings(described(), '// the key lies in the sewers for a few minutes: take it at once\n'),
        ).toEqual([]);
    });
});

test('a check that throws becomes a warning, not an exception', () => {
    const def = definePlan({ name: 'cov-test', phases: [phase(bank, { area }, { name: 'restock' })] });
    Object.defineProperty(def, 'description', {
        get() {
            throw new Error('boom');
        },
    });
    const w = coverageWarnings(def, '');
    expect(w).toHaveLength(1);
    expect(w[0]).toStartWith('coverage-lint-failed');
    expect(w[0]).toContain('boom');
});

test('a check that throws becomes a warning, not an exception', () => {
    const def = definePlan({ name: 'cov-test', phases: [phase(bank, { area }, { name: 'restock' })] });
    Object.defineProperty(def, 'description', {
        get() {
            throw new Error('boom');
        },
    });
    const w = coverageWarnings(def, '');
    expect(w).toHaveLength(1);
    expect(w[0]).toStartWith('coverage-lint-failed');
    expect(w[0]).toContain('boom');
});

test('the coverage checks run over every promoted plan without throwing', async () => {
    const dir = join(REPO_ROOT, 'conductor/plans');
    const found: string[] = [];
    for (const file of readdirSync(dir).filter(f => f.endsWith('.ts'))) {
        const def = ((await import(join(dir, file))) as { default?: unknown }).default;
        if (!isPlan(def)) continue;
        for (const w of coverageWarnings(def, readFileSync(join(dir, file), 'utf8'))) {
            expect(w).toStartWith('coverage-');
            found.push(`${file}: ${w}`);
        }
    }
    console.log(`coverage warnings over the promoted plans: ${found.length}\n${found.join('\n')}`);
}, 120_000); // loads every promoted plan: ~5.4 s on a loaded machine, past the 5 s default
