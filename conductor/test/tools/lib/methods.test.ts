import { describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Measured } from '../../../../wiki/world/methods';
import type { CycleRates } from '../../../../wiki/world/model/cycle';
import { readGameData } from '../../../../wiki/world/model/families/index';
import { readObjNames } from '../../../../wiki/world/model/items';
import { fromWorldMethod, measuredFigures, methodModel } from '../../../../wiki/world/model/method';
import type { Tools } from '../../../../wiki/world/model/profile';
import type { Skill } from '../../../../wiki/world/model/server';
import {
    checkPlanMethods,
    formatMeasured,
    formatMethodRuns,
    measuredFloor,
    type MethodRunsInput,
    methodRuns,
    type RunStart,
    runStart,
} from '../../../tools/lib/methods';
import { errorResult } from '../../../lib/run-cli';
import { readStartState, type TimedResult } from '../../../lib/runs';
import { WORLD } from '../../../lib/world-index';
import { readConfigs } from '../../../../wiki/world/sources/configs';

describe('checkPlanMethods', () => {
    test('a plan naming a method world.json lacks, or one that does not list it back, fails', () => {
        expect(
            checkPlanMethods(
                [
                    { name: 'a', method: 'gone' },
                    { name: 'b', method: 'iron-drop' },
                ],
                [{ id: 'iron-drop' }],
            ).errors,
        ).toEqual([
            'plan a names method gone, which world.json does not have',
            'plan b names method iron-drop, whose plans (none) leave it out',
        ]);
    });
});

const HOUR = 3_600_000;
const TOOLS: Tools = {
    axe: [{ obj: 'rune_axe', level: 0 }],
    pickaxe: [
        { obj: 'rune_pickaxe', level: 41 },
        { obj: 'adamant_pickaxe', level: 31 },
        { obj: 'bronze_pickaxe', level: 1 },
    ],
};
const IRON = { id: 'iron-bank', plans: ['iron-bulk'], skill: 'mining' as const, levels: { mining: 15 } };

/** A logged result: a plan run's (`partOf` absent) or one of its phase runs'. */
function result(
    t: number,
    task: string,
    o: Partial<Pick<TimedResult, 'runId' | 'partOf' | 'durationMs' | 'xpGained' | 'levelsGained'>> = {},
): TimedResult {
    const base = errorResult({ task, bot: 'tester', params: {} }, 'r', o.durationMs ?? 1000);
    return { ...base, status: 'done', runId: o.runId ?? `${task}-${t}`, logFile: `${o.runId ?? task}-${t}`, ...o, t };
}

/** Two iron-bulk runs of half an hour, their phase runs, and a run of another plan. */
const RESULTS: TimedResult[] = [
    result(10, 'mining', { partOf: 'run-1' }),
    result(20, 'bank', { partOf: 'run-1' }),
    result(30, 'plan:iron-bulk', {
        runId: 'run-1',
        durationMs: HOUR / 2,
        xpGained: { Mining: 60_000, Smithing: 9_999 },
        levelsGained: { Mining: { from: 60, to: 61 } },
    }),
    result(40, 'plan:chop-burn', { runId: 'run-x', durationMs: HOUR, xpGained: { Mining: 1 } }),
    result(50, 'mining', { partOf: 'run-2' }),
    result(60, 'plan:iron-bulk', { runId: 'run-2', durationMs: HOUR / 2, xpGained: { Mining: 40_000 } }),
];

/**
 * The phase runs' starts, by log file: run-1 started at Mining 60 and picked up a rune pickaxe in its second phase;
 * run-2 started at Mining 62 holding none.
 */
const STARTS: Record<string, RunStart> = {
    'mining-10': { levels: { mining: 60, smithing: 40 }, held: ['Bronze pickaxe'] },
    'bank-20': { levels: { mining: 60 }, held: ['Rune pickaxe', 'Iron ore'] },
    'mining-50': { levels: { mining: 62 }, held: [] },
};
/** Both runs started at Mining 60 with the rune pickaxe. */
const SAME: Record<string, RunStart> = { ...STARTS, 'mining-50': { levels: { mining: 60 }, held: ['Rune pickaxe'] } };

/** A floor of 4,000 XP/h per Mining level the run started at. */
const perLevel = (_: unknown, m: Measured) => ({ xpPerHour: { mining: m.level.mining! * 4_000 } }) as CycleRates;

/** The game's obj config names by display name. */
const OBJ_NAMES = readObjNames(readConfigs('obj'));
/** The worn objs each method here reads: a melee method every one, a superheat one the staff of fire, others none. */
const WORN_READ: Record<string, 'all' | ReadonlySet<string>> = {
    giants: 'all',
    superheat: new Set(['staff_of_fire']),
};

function input(o: Partial<MethodRunsInput> = {}): MethodRunsInput {
    return {
        bot: 'tester',
        command: 'stats.ts tester --methods',
        methods: [IRON],
        results: RESULTS,
        start: r => STARTS[r.logFile],
        tools: TOOLS,
        wornRead: m => WORN_READ[m.id] ?? new Set(),
        objName: OBJ_NAMES,
        floor: perLevel,
        ...o,
    };
}

/** A melee method over the iron-bulk runs (the plan's name is all methodRuns matches on). */
const GIANTS = {
    id: 'giants',
    plans: ['iron-bulk'],
    skill: 'attack' as const,
    levels: { attack: 40, strength: 1, defence: 1, hitpoints: 10 },
};
/** The base levels of the seven skills the combat level is taken from. */
const COMBAT = { attack: 60, strength: 55, defence: 50, hitpoints: 58, prayer: 43, ranged: 30, magic: 33 };
/** A start at COMBAT and Mining 70, wearing `worn` (by display name), with `o` over those levels. */
const fighter = (worn: string[], o: Record<string, number> = {}): RunStart => ({
    levels: { ...COMBAT, mining: 70, ...o },
    held: ['Lobster', ...worn],
    worn,
});
const SCIMITAR = fighter(['Rune scimitar', 'Amulet of power']);
/** Every phase run of run-1 starts at `run1`, of run-2 at `run2`. */
const byRun = (run1: RunStart, run2: RunStart) => (run: TimedResult) => (run.partOf === 'run-1' ? run1 : run2);

/** The GIANTS entry of run-1 started at SCIMITAR and run-2 at `run2`. */
const giantsEntry = (run2: RunStart) =>
    methodRuns(input({ methods: [GIANTS], start: byRun(SCIMITAR, run2) }))[0]!.entry;

/** A start at Magic 50 and Smithing 40, wearing `worn`. */
const caster = (worn: string[]): RunStart => ({ levels: { magic: 50, smithing: 40 }, held: worn, worn });

/** The iron-bank entry with the plan runs of RESULTS logged at `tickMs`. */
const atTickMs = (tickMs?: number) =>
    methodRuns(
        input({ results: RESULTS.map(r => (r.task === 'plan:iron-bulk' ? { ...r, ...(tickMs && { tickMs }) } : r)) }),
    )[0]!;

describe('methodRuns at another tick length', () => {
    test('equal wall time is twice the game time at 200 ms: half the XP per game hour', () => {
        expect(atTickMs().xpPerHour.mining).toBe(100_000);
        expect(atTickMs(200)).toMatchObject({ hours: 2, xpPerHour: { mining: 50_000 } });
    });

    test('runs whose tick length was not measured are left out and reported', () => {
        const mark = (id: (r: (typeof RESULTS)[number]) => boolean) =>
            RESULTS.map(r => (id(r) ? { ...r, tickMs: 400, tickMsAssumed: true as const } : r));
        const plans = RESULTS.filter(r => r.task === 'plan:iron-bulk');
        const one = methodRuns(input({ results: mark(r => r === plans[0]) }))[0]!;
        expect(one).toMatchObject({ runs: 1, unmeasuredTickRuns: 1, hours: 0.5 });
        expect(formatMethodRuns([one]).join('\n')).toContain('1 more run left out: tick length not measured');
        const all = methodRuns(input({ results: mark(r => plans.includes(r)) }))[0]!;
        expect(all).toMatchObject({ runs: 0, unmeasuredTickRuns: 2 });
        expect(formatMethodRuns([all])).toEqual([
            `${all.method} (plans: ${all.plans.join(', ')})`,
            '  2 runs left out: tick length not measured',
        ]);
        expect(methodRuns(input())[0]!.unmeasuredTickRuns).toBeUndefined();
    });
});

describe('methodRuns', () => {
    test("the method's plans' whole runs: its skills' XP over their total hours, other plans and skills left out", () => {
        const [r] = methodRuns(input());
        // (60,000 + 40,000) Mining XP over 2 x 0.5 h; Smithing is not the method's, chop-burn not its plan.
        expect(r).toMatchObject({ method: 'iron-bank', runs: 2, hours: 1, xpPerHour: { mining: 100_000 } });
        expect(r!.last).toBe(new Date(60).toISOString().slice(0, 10));
    });

    test("a run's tool is the best one held at any of its phase runs' starts that the checker allows at its level", () => {
        expect(methodRuns(input())[0]!.perRun.map(p => p.tool)).toEqual(['rune_pickaxe', null]);
        // At Mining 35 the rune pickaxe (41) is above the level: the bronze one is the best usable.
        const low: Record<string, RunStart> = {
            ...STARTS,
            'mining-10': { levels: { mining: 35 }, held: ['Bronze pickaxe'] },
        };
        expect(methodRuns(input({ start: r => low[r.logFile] }))[0]!.perRun[0]!.tool).toBe('bronze_pickaxe');
    });

    test("the gap is the runs' XP over the XP each run's floor at its own start makes in its hours", () => {
        const [r] = methodRuns(input());
        // run-1: floor 60 x 4,000 = 240,000/h x 0.5 h = 120,000 XP; measured 60,000 = 50%.
        // run-2: floor 62 x 4,000 = 248,000/h x 0.5 h = 124,000 XP; measured 40,000 = 32.3%.
        // All: 100,000 / (120,000 + 124,000) = 40.98% -> 41%. Floor 244,000 XP over 1 h = 244,000/h,
        // 144,000/h above the measured 100,000/h. (The earliest run's floor alone, 240,000/h, would read 41.7%.)
        expect(r!.perRun.map(p => [p.floor, p.pct])).toEqual([
            [{ mining: 240_000 }, { mining: 50 }],
            [{ mining: 248_000 }, { mining: 32.3 }],
        ]);
        expect(r!.floor).toEqual({ mining: 244_000 });
        expect(r!.gap).toEqual({ mining: { pct: 41, shortfall: 144_000 } });
    });

    test('runs with no recorded start count in neither side of the gap', () => {
        const [r] = methodRuns(input({ start: run => (run.partOf === 'run-1' ? undefined : STARTS[run.logFile]) }));
        // run-2 alone: 40,000 XP / (248,000/h x 0.5 h = 124,000 XP) = 32.3%; 80,000/h measured, 168,000/h short.
        expect([r!.excluded, r!.counted]).toEqual([1, { runs: 1, hours: 0.5, xpPerHour: { mining: 80_000 } }]);
        expect(r!.xpPerHour).toEqual({ mining: 100_000 });
        expect(r!.floor).toEqual({ mining: 248_000 });
        expect(r!.gap).toEqual({ mining: { pct: 32.3, shortfall: 168_000 } });
    });

    test('the entry is withheld when the runs started at different levels, or with different tools', () => {
        expect(methodRuns(input())[0]!.entry).toBeUndefined();
        const tools: Record<string, RunStart> = { ...SAME, 'mining-50': { levels: { mining: 60 }, held: [] } };
        expect(methodRuns(input({ start: r => tools[r.logFile] }))[0]!.entry).toBeUndefined();
    });

    test('the entry is present when every counted run started at the same levels and tool, and is what the floor is rated at', () => {
        const seen: Measured[] = [];
        const [r] = methodRuns(
            input({
                start: run => SAME[run.logFile],
                floor: (m, measured) => {
                    seen.push(measured);
                    return perLevel(m, measured);
                },
            }),
        );
        expect(r!.entry).toEqual({
            xpPerHour: { mining: 100_000 },
            level: { mining: 60 },
            tool: 'rune_pickaxe',
            bot: 'tester',
            date: new Date(60).toISOString().slice(0, 10),
            hours: 1,
            from: 'stats.ts tester --methods',
        });
        // Each run's floor is rated at its own start levels and tool.
        expect(seen.map(m => [m.level, m.tool])).toEqual([
            [{ mining: 60 }, 'rune_pickaxe'],
            [{ mining: 60 }, 'rune_pickaxe'],
        ]);
        // 100,000 XP / (240,000/h x 1 h) = 41.7%.
        expect(r!.gap).toEqual({ mining: { pct: 41.7, shortfall: 140_000 } });
    });

    describe('a combat method: worn objs and every combat-level skill', () => {
        test("the entry records every combat-level skill and the worn objs by config name, the floor's too", () => {
            const seen: Measured[] = [];
            const [r] = methodRuns(
                input({
                    methods: [GIANTS],
                    start: byRun(SCIMITAR, SCIMITAR),
                    floor: (_, m, skill) => {
                        if (skill === 'attack') seen.push(m);
                        return { xpPerHour: {} } as CycleRates;
                    },
                }),
            );
            // Prayer, Ranged and Magic are trained by no melee style but set the combat level; Mining is left out.
            expect(r!.entry).toMatchObject({ level: COMBAT, worn: ['rune_scimitar', 'amulet_of_power'] });
            expect(r!.entry!.tool).toBeUndefined();
            expect(seen.map(m => [m.level, m.worn])).toEqual([
                [COMBAT, ['rune_scimitar', 'amulet_of_power']],
                [COMBAT, ['rune_scimitar', 'amulet_of_power']],
            ]);
            expect(formatMeasured(r!.entry!, r!.toolKind)).toContain("    worn: ['rune_scimitar', 'amulet_of_power'],");
        });

        test('runs that wore different objs, or started at a different untrained combat skill, have no entry', () => {
            expect(giantsEntry(fighter(['Rune scimitar']))).toBeUndefined();
            expect(giantsEntry(fighter(['Rune scimitar', 'Amulet of power'], { prayer: 44 }))).toBeUndefined();
            // A Mining level, which a melee method neither trains nor reads, doesn't split them.
            expect(giantsEntry(fighter(['Rune scimitar', 'Amulet of power'], { mining: 71 }))).toBeDefined();
        });
    });

    describe('a skilling method: only the worn objs its families read', () => {
        test('a superheat pair with and without the staff of fire splits; the staff alone is recorded', () => {
            const SUPER = {
                id: 'superheat',
                plans: ['iron-bulk'],
                skill: 'magic' as const,
                levels: { magic: 43, smithing: 30 },
            };
            const entry = (run1: string[], run2: string[]) =>
                methodRuns(input({ methods: [SUPER], start: byRun(caster(run1), caster(run2)) }))[0]!.entry;
            expect(entry(['Staff of fire', 'Iron full helm'], ['Iron full helm'])).toBeUndefined();
            expect(entry(['Staff of fire', 'Iron full helm'], ['Staff of fire'])!.worn).toEqual(['staff_of_fire']);
        });
    });
});

describe('readStartState / runStart', () => {
    const state = {
        skills: [
            { name: 'Mining', level: 58, baseLevel: 60, experience: 273_742 },
            { name: 'Stat23', level: 1, baseLevel: 1, experience: 0 },
        ],
        inventory: [{ name: 'Rune pickaxe' }],
        equipment: [{ name: 'Bronze axe' }],
    };

    /** A recording of `header` then `state` then a command, next to log file `log`, as the Recorder writes one. */
    function recording(dir: string, params: unknown): string {
        const log = join(dir, 'run.ndjson');
        const lines = [
            { k: 'h', v: 1, run: { task: 'mining', bot: 'b', runId: 'r', logFile: log, params, stops: [] }, at: 1 },
            { k: 'p', d: state },
            { k: 'c', id: 1, tick: 1, cmd: { type: 'scan' } },
        ];
        writeFileSync(join(dir, 'run.ticks.ndjson.gz'), gzipSync(lines.map(l => JSON.stringify(l) + '\n').join('')));
        return log;
    }

    test("a run's first recorded state, read past a header longer than the first read", () => {
        const dir = mkdtempSync(join(tmpdir(), 'methods-start-'));
        try {
            // 200 KB of random hex compresses to ~100 KB: more than the 64 KB first read.
            const log = recording(dir, { blob: randomBytes(100_000).toString('hex') });
            const start = readStartState(log)!;
            expect(runStart(start)).toEqual({
                levels: { mining: 60 },
                held: ['Rune pickaxe', 'Bronze axe'],
                worn: ['Bronze axe'],
            });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('measuredFloor (world.json)', () => {
    test("each committed measured figure's floor is the one the training pages set it beside", () => {
        const model = methodModel(readGameData());
        const floor = measuredFloor(WORLD, model);
        const ctx = { world: WORLD, ...model };
        let checked = 0;
        // Every skill a figure measured, not only the method's own: a combat method rates each for its best style.
        for (const wm of WORLD.methods) {
            const m = fromWorldMethod(wm, WORLD);
            const skills = new Set((wm.measured ?? []).flatMap(e => Object.keys(e.xpPerHour) as Skill[]));
            for (const skill of skills)
                for (const f of measuredFigures(m, skill, ctx)) {
                    expect(floor(wm, f.measured, skill).xpPerHour[skill] ?? 0).toBe(f.floor);
                    checked++;
                }
        }
        expect(checked).toBeGreaterThan(0);
    });
});
