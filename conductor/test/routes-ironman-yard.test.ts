// The rest of Prayer in part 8: the ghasts, and the Bone Yard only for an account that lost what they are hunted with.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from '../lib/env';
import { definePlan, phase, type PlanResult } from '../lib/plan';
import { defineRoute, type LegSpec, taskLegPlan } from '../lib/route';
import { type LegRun, type RouteDeps, runRoute } from '../lib/route-run';
import { routeView } from '../lib/route-view';
import type { LegFailure } from '../lib/leg-failures';
import { waitsFor } from '../lib/route-needs';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import { xpForLevel } from '../lib/xp';
import { ghastHp } from '../plans/ghast-food';
import wait from '../tasks/wait';
import { world } from './world';

const { def } = await loadRoute('ironman', REPO_ROOT);
const YARD = 'bone-yard-prayer';
const GHASTS = 'ghast-prayer';
const { plans } = await loadRoutePlans(def, REPO_ROOT);
const legs = def.legs.filter(l => [YARD, GHASTS].includes(l.name));

const result = (over: Partial<PlanResult>): PlanResult => ({
    task: 'plan',
    bot: 'tester',
    runId: 'run',
    status: 'done',
    reason: 'plan until met',
    params: {},
    durationMs: 0,
    loops: 0,
    stepRuns: {},
    lastStep: null,
    xpGained: {},
    levelsGained: {},
    inventoryDelta: {},
    finalPos: null,
    hp: null,
    inCombat: null,
    screenshots: [],
    logFile: '/logs/run.ndjson',
    phases: [],
    recent: [],
    ...over,
});
const KIT = { 'Druid pouch': 60, 'Silver sickle(b)': 1 };
const died = result({ status: 'failed', reason: 'died', code: 'died' });

/** Plays the two legs with this bank; `ends` is how the plans end, the last for good. One that ends done has Prayer 99. */
async function play(bank: Record<string, number>, ...given: (PlanResult | { over: Partial<RouteDeps> })[]) {
    const deps = given.flatMap(g => ('over' in g ? [g.over] : []))[0];
    const ends = given.flatMap(g => ('over' in g ? [] : [g]));
    // with every skill, as an account has them: the coins of the later legs are asked of them (`coinsAhead`)
    let state: BotWorldState = world({ ...world('lumbridge').build(), inventory: [] })
        .player({ at: { x: 3094, z: 3492 } })
        .skill('Slayer', 99)
        .skill('Prayer', 92)
        .skill('Herblore', 93)
        .build();
    const ran: string[] = [];
    const records: Record<string, LegFailure> = {};
    /** Every failure ever noted, also one cleared since. */
    const noted: string[] = [];
    const set = (row: string, rec: LegFailure | null) => {
        if (rec) noted.push(row);
        if (rec) records[row] = rec;
        else delete records[row];
    };
    const rows: string[] = [];
    const over: string[] = [];
    const refills: string[] = [];
    const runLeg = async (lr: LegRun) => {
        ran.push(lr.leg.name);
        const r = (ends.length > 1 ? ends.shift() : ends[0]) ?? result({});
        const next = r.status === 'done' && !lr.prepFor ? world(state).skill('Prayer', 99).build() : state;
        state = { ...next, tick: state.tick + 50 };
        return r;
    };
    const r = await runRoute(defineRoute({ name: 'r', legs }), {
        bot: 'tester',
        tickMs: 200,
        stops: [],
        plan: spec => definePlan({ name: spec.plan ?? 'task', phases: [phase(wait, { ticks: 1 })] }),
        readState: () => state,
        bank: new Map([['Swordfish', 200], ...Object.entries(bank)]),
        runLeg,
        runPrep: runLeg,
        appendJournal: row => void rows.push(`${row.leg} ${row.status}${row.goalMet ? ' met' : ''}`),
        legMet: file => void over.push(file),
        legRefill: file => void refills.push(file),
        failures: { records: {}, set },
        epilogue: () => {},
        ...deps,
    });
    return { stop: r.stop, ran, rows, over, refills, noted, failed: Object.keys(records) };
}

describe('the rest of Prayer', () => {
    test('is made on the ghasts, and the Wilderness is not entered', async () => {
        expect(await play(KIT)).toMatchObject({ stop: { kind: 'complete' }, ran: [GHASTS] });
    });
    test('a death there is played on from', async () => {
        expect(await play(KIT, died, result({}))).toMatchObject({ stop: { kind: 'complete' }, ran: [GHASTS, GHASTS] });
    });
    test('a death that takes the last pouch ends the hunt, and the yard makes the rest', async () => {
        const last = { ...died, bankDelta: { 'Druid pouch': -60 } };
        expect(await play(KIT, last, result({}))).toMatchObject({ stop: { kind: 'complete' }, ran: [GHASTS, YARD] });
    });
    test('a goal met in a death is on record as met, the last death it may have as well, and the leg as not failed', async () => {
        const last = { ...died, bankDelta: { 'Druid pouch': -60 } };
        for (const deaths of [1, 3]) {
            const before = Array.from({ length: deaths - 1 }, () => died);
            const r = await play(KIT, ...before, last, result({}));
            expect(r.rows).toEqual([
                ...before.map(() => `${GHASTS} failed`),
                `${GHASTS} failed`,
                `${GHASTS} done met`,
                `${YARD} done met`,
            ]);
            expect([r.failed, r.over]).toEqual([[], ['/logs/run.ndjson']]);
        }
    });
    /** The plan's end for want of food: `ate` gone from the bank, `xp` made. */
    const short = (deadEnd: string, code: PlanResult['code'], ate: number, xp = 0) =>
        result({
            status: 'failed',
            reason: deadEnd,
            code,
            deadEnd,
            bankDelta: { Swordfish: -ate },
            xpGained: xp ? { Prayer: xp } : {},
        });
    const fished = result({ bankDelta: { Swordfish: 200 }, xpGained: { Fishing: 9000 } });
    const YARD_KIT = { ...KIT, 'Druid pouch': 0 };
    test('out of fish or food in the middle it fetches more and goes on for as long as it makes XP, and no failure is noted', async () => {
        const ghasts = short('no-fish', 'plan-requires', 200, 5000);
        const r = await play(KIT, ghasts, fished, ghasts, fished, ghasts, fished, result({}));
        expect(r).toMatchObject({ stop: { kind: 'complete' }, noted: [] });
        expect(r.ran).toEqual([GHASTS, 'ghast-food', GHASTS, 'ghast-food', GHASTS, 'ghast-food', GHASTS]);
        expect(r.refills).toHaveLength(3);
        const y = await play(YARD_KIT, short('no-food', 'no-phase', 195), fished, result({}));
        expect(y).toMatchObject({ stop: { kind: 'complete' }, ran: [YARD, 'yard-food', YARD], failed: [] });
    });
    test('short twice in a row with no Prayer XP is a failure, and XP between them gives the free one back', async () => {
        const flat = short('no-food', 'no-phase', 200);
        const r = await play(YARD_KIT, flat, fished, flat, fished, result({}));
        expect(r).toMatchObject({
            stop: { kind: 'failed', leg: YARD },
            ran: [YARD, 'yard-food', YARD],
            failed: [YARD],
        });
        // the second is no refill: its log is not marked as one
        expect(r.refills).toHaveLength(1);
        const some = short('no-food', 'no-phase', 200, 300);
        const g = await play(YARD_KIT, flat, fished, some, fished, flat, fished, result({}));
        expect(g).toMatchObject({ stop: { kind: 'complete' }, failed: [] });
        expect(g.ran.filter(l => l === 'yard-food')).toHaveLength(3);
    });
    test('two flat ends on record: a try that makes XP takes them off, so two more give a further try, and without it none', async () => {
        const flat = short('no-food', 'no-phase', 200);
        for (const xp of [0, 300]) {
            const records: Record<string, LegFailure> = {};
            const set = (row: string, rec: LegFailure | null) => {
                if (rec) records[row] = rec;
                else delete records[row];
            };
            // each start is a try of the leg; the ledger is what they share
            const start = (...ends: PlanResult[]) =>
                play(YARD_KIT, { over: { failures: { records: { ...records }, set } } }, ...ends);
            await start(flat, fished, flat);
            expect(records[YARD]).toMatchObject({ count: 1, short: true });
            // another word for what ran last is the same short end
            const some = { ...short('no-food', 'no-phase', 200, xp), reason: 'no-food (last: eat-up)' };
            await (xp ? start(some, fished, flat, fished, flat) : start(flat, fished, flat));
            const next = await start(result({}));
            expect([xp, next.stop.kind, next.ran]).toEqual(xp ? [xp, 'complete', [YARD]] : [xp, 'repeat-failure', []]);
        }
    });
    test('started with the bank unread, what the plan saw in it goes before an old count, and it is fished for', async () => {
        const end = { ...short('no-food', 'no-phase', 0), bankDelta: {} };
        const unread = { bank: null, oldBank: new Map([['Swordfish', 200], ...Object.entries(YARD_KIT)]) };
        const open = new Map(Object.entries({ ...YARD_KIT, Swordfish: 5 }));
        let ran = 0;
        const bankSeen = () => (ran++ === 0 ? open : null);
        const r = await play(YARD_KIT, { over: { ...unread, bankSeen } }, end, fished, result({}));
        expect(r).toMatchObject({ stop: { kind: 'complete' }, ran: [YARD, 'yard-food', YARD], failed: [] });
    });
    test("a death that takes the yard's food is fished for before it goes back, with Herblore done or not", async () => {
        const gone = { ...died, bankDelta: { Swordfish: -190 } };
        const refilled = result({ bankDelta: { Swordfish: 30 } });
        const r = await play({ ...KIT, 'Druid pouch': 0 }, gone, refilled, result({}));
        expect(r).toMatchObject({ stop: { kind: 'complete' }, ran: [YARD, 'yard-food', YARD] });
    });
    test('ghasts that fail for any other reason do not send it to the yard', async () => {
        const r = await play(KIT, result({ status: 'failed', reason: 'stuck', code: 'no-phase' }));
        expect(r).toMatchObject({ stop: { kind: 'failed', leg: GHASTS }, ran: [GHASTS] });
    });
    test('without the pouch or the sickle, which nobody gives twice, the yard makes it', async () => {
        for (const lost of Object.keys(KIT)) {
            const r = await play({ ...KIT, [lost]: 0 });
            expect(r).toMatchObject({ stop: { kind: 'complete' }, ran: [YARD] });
        }
    });
});

test('Slayer, whose bones come first, holds the ghasts back', () => {
    const sources = {
        plan: (l: LegSpec) => plans.get(l)?.def ?? taskLegPlan(l),
        source: (l: LegSpec) => plans.get(l)?.source,
    };
    const slayer = def.legs.find(l => l.name === 'slayer-99')!;
    for (const leg of legs) expect(waitsFor(leg, slayer, sources)?.length).toBeGreaterThan(0);
});

const seen = (bank: Record<string, number>, herblore: number, prayer = 92) =>
    routeView(
        world()
            .player({ at: { x: 3094, z: 3492 } })
            .skill('Prayer', prayer, xpForLevel(prayer))
            .skill('Herblore', herblore)
            .build(),
        new Map(Object.entries({ ...KIT, ...bank })),
    );

describe('the fish of the hunt', () => {
    const food = legs[0]!.prep!.find(p => p.name === 'ghast-food')!;
    test('kebabs and small fish do not count, whether Herblore still wants its own or is done', () => {
        for (const herblore of [93, 99]) {
            const small: Record<string, number>[] = [
                { Kebab: 200 },
                { Kebab: 200, Tuna: 5 },
                { Salmon: 100 },
                { Trout: 100 },
            ];
            for (const bank of small) expect(food.until(seen({ Coins: 100, ...bank }, herblore))).toBe(false);
            expect(food.until(seen({ Coins: 100, Tuna: 60 }, herblore))).toBe(true);
        }
    });
    test('the plan that fetches them stops where the prep is met, and wants fewer near 99', () => {
        const plan = plans.get(food)!.def;
        const short = seen({ Coins: 100, Tuna: 40 }, 99);
        expect([plan.until!(short), food.until(short)]).toEqual([false, false]);
        const met = seen({ Coins: 100, Tuna: Math.ceil(ghastHp(short) / 10) }, 99);
        expect([plan.until!(met), food.until(met)]).toEqual([true, true]);
        expect(ghastHp(seen({}, 99, 98))).toBeLessThan(ghastHp(short));
    });
});

describe('the way to the hunt', () => {
    const out = legs[0]!.prep!.find(p => p.name === 'walk-out')!;
    const there = (x: number, z: number, tuna: number) => {
        const w = world().player({ at: { x, z } }).skill('Prayer', 92, xpForLevel(92)).skill('Herblore', 99);
        return out.until(routeView(w.build(), new Map(Object.entries({ ...KIT, Tuna: tuna }))));
    };
    test('from Morytania it goes on there, after a Slayer kill as after a restart, unless it lacks the fish', () => {
        expect(there(3462, 3382, 100)).toBe(true);
        expect(there(3429, 3538, 100)).toBe(true);
        expect(there(3429, 3538, 5)).toBe(false);
    });
    test('from a dungeon it comes out first', () => expect(there(2900, 9766, 100)).toBe(false));
});
