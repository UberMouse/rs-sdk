import { describe, expect, test } from 'bun:test';
import { definePlan, phase, type PlanDef } from '../../../lib/plan';
import { foughtAgainProblems, lintPlan, lintSource } from '../../../tools/lib/plan-lint';
import combat from '../../../tasks/combat';
import waitTask from '../../../tasks/wait';

/** A plan of `wait` phases with these names; the lint reads the source text separately. */
const plan = (...names: string[]): PlanDef =>
    definePlan({ name: 'lint-test', phases: names.map(name => phase(waitTask, { ticks: 1 }, { name })) });

/** The reason-matching problem at `line` for `call`. */
const flagged = (line: number, call: string) =>
    `line ${line}: ${call} matches a reason's text, which may be reworded: branch on \`last.code\``;

/** The problems of a plan of one phase with these options. */
const tries = (opts: object, defaults?: PlanDef['defaults']) =>
    lintPlan(
        definePlan({
            name: 'lint-test',
            ...(defaults && { defaults }),
            phases: [phase(waitTask, { ticks: 1 }, { name: 'a', ...opts })],
        }),
        '',
    );

/** A plan of the one phase `a` with these options, and of a fight. */
const waiting = (opts: object) =>
    definePlan({ name: 'lint-test', phases: [phase(waitTask, { ticks: 1 }, { name: 'a', ...opts })] });
const fought = (opts: object) =>
    definePlan({
        name: 'lint-test',
        phases: [phase(combat, { target: 'Goblin', area: { x: 1, z: 1, radius: 5 } }, { name: 'a', ...opts })],
    });

describe('lintPlan', () => {
    test("the client's combat flag read off the player is refused; an NPC's inCombat is not", () => {
        for (const read of ['v.state.player?.combat.inCombat', 'v.state.player?.combat?.inCombat'])
            expect(lintPlan(plan('a'), `const p = v => ${read} === true;`)).toEqual([
                expect.stringContaining('use `inCombat` of plans/lib/view.ts'),
            ]);
        expect(lintPlan(plan('a'), 'const p = v => v.state.nearbyNpcs.some(n => n.inCombat);')).toEqual([]);
    });

    test('asking whether a phase was tried is refused where a failure is tried again: that asks if it was done', () => {
        const again = waiting({ onFail: 'retry', maxFails: 3 });
        const asked = [
            "v.runs('a') > 0",
            "v.runs('a') === 0",
            "v.runs('a') < 1",
            "ran('a').some",
            "ran('a').none",
            "ran(v, 'a')",
        ];
        for (const ask of asked) {
            expect(lintPlan(again, `const p = v => ${ask};`)).toEqual([
                `line 1: ${ask} counts failed runs of "a", which is tried again after one: ask \`did\` or \`v.timesDone\` (tried at all is meant: TRIED_IS_MEANT in tools/lib/plan-lint.ts)`,
            ]);
            // skipped after a failure, or the end of the plan: tried is as good as done
            for (const opts of [{ onFail: 'continue', maxFails: 3 }, {}])
                expect(lintPlan(waiting(opts), `const p = v => ${ask};`)).toEqual([]);
        }
        for (const fine of ["v.runs('a') < 2", "ran('a').lt(3)", "did('a').some", "v.timesDone('a') > 0"])
            expect(lintPlan(again, `const p = v => ${fine};`)).toEqual([]);
        expect(lintPlan(again, "const p = v => v.timesDone('b') > 0;")).toHaveLength(1);
    });

    test("a fight on plain 'retry' has its reason, and no reason outlives its fight", () => {
        const again = fought({ onFail: 'retry', maxFails: 3 });
        expect(foughtAgainProblems(again)).toEqual([expect.stringContaining('no reason in FOUGHT_AGAIN')]);
        expect(foughtAgainProblems(again, { a: 'looks at food' })).toEqual([]);
        expect(foughtAgainProblems(again, { '*': 'looks at food' })).toEqual([]);
        for (const opts of [{ onFail: 'fail' }, { onFail: 'continue' }, { onFail: () => 'retry' }, {}]) {
            expect(foughtAgainProblems(fought(opts))).toEqual([]);
            expect(foughtAgainProblems(fought(opts), { a: 'old' })).toHaveLength(1);
        }
    });

    test('maxFails without onFail is a problem: the first failure would end the plan', () => {
        expect(tries({ maxFails: 3 })).toEqual([expect.stringContaining('the first failure of a ends the plan')]);
        expect(tries({}, { maxFails: 3 })).toHaveLength(1);
        // one failure is what it says; the rest say what a failure means
        expect(tries({ maxFails: 1 })).toEqual([]);
        expect(tries({ maxFails: 3, onFail: 'retry' })).toEqual([]);
        expect(tries({ maxFails: 3 }, { onFail: 'continue' })).toEqual([]);
        expect(tries({})).toEqual([]);
    });

    test('a phase name used twice is a problem (definePlan refuses it at load; the lint reports it on a plan built otherwise)', () => {
        const def = { ...plan('a', 'b'), phases: [...plan('agility').phases, ...plan('agility').phases] };
        expect(lintPlan(def, '')).toEqual([
            'phase name(s) used twice: agility; give a repeated task a distinct `name`',
        ]);
    });

    test('a phase whose params do not parse against its task schema', () => {
        const def = definePlan({ name: 'lint-test', phases: [phase(waitTask, { ticks: 0 }, { name: 'nap' })] });
        const problems = lintPlan(def, '');
        expect(problems).toHaveLength(1);
        expect(problems[0]).toStartWith('phase "nap" has invalid params: ticks:');
    });

    test.each([
        ["v.runs('gone')", 'runs(...)'],
        ["ran(v, 'gone')", 'ran(...)'],
        ["v.lastDone('a', 'gone')", 'lastDone(...)'],
        ["v.lastFailed('gone')", 'lastFailed(...)'],
        ["lastWas(v, 'gone')", 'lastWas(...)'],
        ["lastIs(v, 'a', 'gone')", 'lastIs(...)'],
        ["v.last?.phase === 'gone'", '.phase ==='],
        ["v.last.phase !== 'gone'", '.phase !=='],
        ["'gone' === v.last.phase", '.phase ==='],
    ])('a dangling phase name in %s', (expr, context) => {
        expect(lintPlan(plan('a'), `\nconst p = v => ${expr};`)).toEqual([
            `line 2: ${context} names "gone", which is no phase of plan "lint-test"`,
        ]);
    });

    test('an item pattern that takes a pickaxe for an axe, and one that does not', () => {
        expect(lintPlan(plan('a'), 'const has = v => v.inv(/axe$/i) > 0;')).toEqual([
            'line 1: /axe$/i matches both "Bronze axe" and "Bronze pickaxe"',
        ]);
        expect(lintPlan(plan('a'), 'const has = v => v.inv(/ axe$/i) > 0 && v.inv(/^pickaxe|axe$/g) > 0;')).toEqual([
            'line 1: /^pickaxe|axe$/g matches both "Bronze axe" and "Bronze pickaxe"',
        ]);
    });

    test("matching a reason's text is flagged, naming last.code", () => {
        const src = [
            "const a = v => v.last?.status === 'failed' && /attacked/.test(v.last.reason ?? '');",
            'const b = v => !!v.last?.reason.match(/unreachable/);',
            "const c = ({ reason }) => reason.includes('dialog');",
            "const d = v => v.last?.code === 'dialog' || /Dad/.test(v.last.reason);",
            "const e = v => v.last?.reason.startsWith('Cannot');",
            "const f = v => v.last?.reason.endsWith('blocked');",
            "const g = v => v.last?.reason.indexOf('wall') >= 0;",
            "const h = v => v.last?.reason === 'no food';",
            "const i = v => 'no food' !== v.last?.reason;",
            "const j = v => v.last?.code === 'x' && v.last.reason === 'game text';",
        ].join('\n');
        expect(lintPlan(plan('a'), src)).toEqual([
            flagged(1, "/attacked/.test(v.last.reason ?? '')"),
            flagged(2, 'v.last?.reason.match(/unreachable/)'),
            flagged(3, "reason.includes('dialog')"),
            flagged(4, '/Dad/.test(v.last.reason)'),
            flagged(5, "v.last?.reason.startsWith('Cannot')"),
            flagged(6, "v.last?.reason.endsWith('blocked')"),
            flagged(7, "v.last?.reason.indexOf('wall')"),
            flagged(8, "v.last?.reason === 'no food'"),
            flagged(9, "'no food' !== v.last?.reason"),
        ]);
    });
});

describe('shared plan helpers', () => {
    const IMPORT = "import { ladderUp, openLoc as door } from '@conductor/plans/lib/phases';\n";

    test("an imported builder's first argument names a phase; its other strings do not", () => {
        const src = `${IMPORT}const ps = [ladderUp('a', at(1, 2), v => true), door('gone', '^Door$', undefined, v => true)];`;
        expect(lintPlan(plan('a'), src)).toEqual([
            'line 2: openLoc(...) names "gone", which is no phase of plan "lint-test"',
        ]);
    });

    test('a relative import is a problem: run-task copies only the plan file', () => {
        expect(lintPlan(plan('a'), "import { px } from './lib/view';")).toEqual([
            "line 1: imports './lib/view': import shared plan helpers from '@conductor/plans/lib/...'",
        ]);
        expect(lintPlan(plan('a'), "import { px } from '@conductor/plans/lib/view';")).toEqual([]);
    });

    test("lintSource reads a shared module against an importing plan's phases, without the plan's own checks", () => {
        const def = { ...plan('a'), phases: [...plan('a').phases, ...plan('a').phases] };
        expect(lintSource(def, "export const p = v => lastDone(v, 'a') || v.runs('b') > 0;")).toEqual([
            'line 1: runs(...) names "b", which is no phase of plan "lint-test"',
        ]);
    });
});
