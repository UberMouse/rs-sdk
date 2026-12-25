import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import { wait } from '../../core/op';
import { definePlan, phase, type PlanDef, type PlanResult, type PlanView } from '../../lib/plan';
import { NO_BANK_REACHED } from '../../lib/banks';
import { REPO_ROOT } from '../../lib/env';
import { loadRoute } from '../../lib/run-cli';
import { xpForLevel } from '../../lib/xp';
import { memoryDeaths } from '../../lib/deaths';
import { type GainWatch, NO_GAIN_CODE } from '../../lib/gain-watch';
import { legMayLogOut } from '../../lib/leaving';
import { LEFT_MS, restockBook } from '../../lib/restock';
import { gains, needsLost, waitsFor } from '../../lib/route-needs';
import { type FailureLedger, type LegFailure, PROGRESS_CEILING } from '../../lib/leg-failures';
import { defineRoute, type Leg, type LegSpec } from '../../lib/route';
import { type PutOffLeg } from '../../lib/route-choice';
import { hasItsCoins } from '../../lib/route-coins';
import { type RouteResult, STATUS_IN_DOUBT_CODE } from '../../lib/route-result';
import { type LegRun, type RouteDeps, runRoute } from '../../lib/route-run';
import { routeView } from '../../lib/route-view';
import { giveLoginBack, routeFailureLedger } from '../../lib/route-failures';
import { routeOutput } from '../../lib/supervise';
import { defineTask } from '../../lib/task';
import { withWayOut } from '../../plans/lib/way-out';
import wayOut from '../../plans/way-out';
import { z } from 'zod/v4';
import { checkStops } from '../../lib/stop';
import { type World, world } from '../world';

const work = defineTask({
    name: 'work',
    description: 'does something',
    params: z.object({}),
    steps: [
        {
            name: 'work',
            when: () => true,
            *run() {
                yield* wait('a tick', () => true, 1);
                return { done: 'worked' };
            },
        },
    ],
});
const planOf = (name: string, more: Partial<PlanDef> = {}) => definePlan({ name, phases: [phase(work, {})], ...more });
const level = (skill: string, n: number) => (v: PlanView) => v.level(skill) >= n;
const leg = (name: string, skill: string, more: Partial<Leg> = {}): Leg => ({
    name,
    plan: name,
    trains: [skill],
    until: level(skill, 10),
    ...more,
});

/** agility's 10 is asked for by the quest alone; woodcutting and thieving need nothing of the others. */
const AGILITY = leg('agility', 'Agility');
const WOOD = leg('wood', 'Woodcutting');
const THIEF = leg('thief', 'Thieving');
const TROLL: Leg = { name: 'troll', plan: 'troll', until: v => v.questDone('troll') };

/** The route's view of a bot whose bank is seen, and holds nothing asked for. */
const viewOf = (w: World): PlanView => routeView(w.build(), new Map([['Rope', 1]]));

/** One with Slayer 20 at `xp`. */
const bot = (xp: number) => viewOf(world().skill('Slayer', 20, xp).skill('Mining', 40, 7));

/** A bot that has lost these for good: deaths are counted as told, none of them with a gain. */
const bookOf = (lost: string[] = []) => Object.assign(memoryDeaths(), { lost });

/** Plans of which that of leg `mine` has these too, and a text that names what it does not list. */
const minePlan = (more: Partial<PlanDef>) => ({
    plan: (spec: LegSpec) => planOf(spec.plan!, spec.name === 'mine' ? more : {}),
    source: () => "'Bronze axe', 'Vial'",
});

const endOf = (code: string) => ({ code }) as unknown as Partial<PlanResult>;

/** A run that is done, with one phase. */
const doneRun = (name: string) => ({
    ...({ status: 'done', reason: 'stub', runId: 'r', recent: [], xpGained: {} } as unknown as PlanResult),
    phases: [{ phase: name, statuses: { done: 1 } }] as unknown as PlanResult['phases'],
});

type Try = 'done' | 'fails' | 'capped';
interface Setup {
    /** Each leg's tries in order, the last one repeated; default done. */
    tries?: Record<string, Try[]>;
    over?: Partial<RouteDeps>;
    records?: Record<string, LegFailure>;
    start?: BotWorldState;
    /** Fields a failed run's result carries too. */
    end?: Partial<PlanResult>;
    /** Fields a done run's result carries. */
    doneEnd?: Partial<PlanResult>;
    /** Called as a leg is run. */
    onRun?(leg: string): void;
    onLeg?(run: LegRun): void;
}

/** One process of the route on a mutable state, with what it ran and put off. */
async function play(
    legs: Leg[],
    { tries = {}, over = {}, records = {}, start, end, doneEnd, onRun, onLeg }: Setup = {},
) {
    let state =
        start ??
        // not where a death leaves the bot
        world()
            .tick(100)
            .player({ at: { x: 3000, z: 3000 } })
            .skill('Agility', 1)
            .skill('Woodcutting', 1)
            .skill('Thieving', 1)
            .skill('Mining', 1)
            .build();
    const ran: string[] = [];
    const putOff: PutOffLeg[] = [];
    const ledger: FailureLedger = {
        records: { ...records },
        set: (row, rec) => {
            if (rec) records[row] = rec;
            else delete records[row];
        },
    };
    const runLeg: RouteDeps['runLeg'] = async lr => {
        const name = lr.leg.name;
        const list = tries[name] ?? ['done'];
        const how = list[Math.min(ran.filter(r => r === name).length, list.length - 1)]!;
        ran.push(name);
        onRun?.(name);
        onLeg?.(lr);
        state = { ...state, tick: state.tick + 50 };
        const skill = { agility: 'Agility', wood: 'Woodcutting', thief: 'Thieving', mine: 'Mining' }[name];
        if (how === 'done' && skill) state = { ...world(state).skill(skill, 10).build(), tick: state.tick };
        const cap = lr.stops.find(s => s.kind === 'ticks');
        return {
            task: `plan:${name}`,
            bot: 'tester',
            runId: `${name}-${ran.length}`,
            status: how === 'done' || how === 'capped' ? 'done' : 'failed',
            reason: how === 'capped' && cap?.kind === 'ticks' ? `reached ${cap.ticks} ticks` : `${name} ${how}`,
            params: {},
            durationMs: 1,
            loops: 1,
            stepRuns: {},
            lastStep: null,
            xpGained: {},
            levelsGained: {},
            inventoryDelta: {},
            finalPos: null,
            hp: null,
            inCombat: null,
            screenshots: [],
            logFile: '',
            phases: [],
            recent: [],
            ...(how === 'done' ? doneEnd : end),
        } satisfies PlanResult;
    };
    const result: RouteResult = await runRoute(defineRoute({ name: 'r', legs }), {
        bot: 'tester',
        stops: [],
        plan: spec => planOf(spec.plan!),
        readState: () => state,
        runLeg,
        runPrep: runLeg,
        appendJournal: () => {},
        failures: ledger,
        fingerprintOf: () => 'same',
        goOn: { onPutOff: p => void putOff.push(p) },
        ...over,
    });
    return { result, ran, putOff, records };
}

/** A bot of 87 Hitpoints at `hp`. */
const hurt = (hp: number) => world().skill('Agility', 1).skill('Mining', 1).player({ hp, maxHp: 87 }).build();

/** What the supervisor counts of these `LEG` lines. */
const legsMet = (rows: object[]) => {
    const out = routeOutput(() => {});
    for (const row of rows) out.line(`LEG ${JSON.stringify(row)}`);
    return out.legsMet();
};

/** Two legs, the first with enough as it is, and a shelf worth its waits or not (`worth`: no more). */
const satisfied = (worth: boolean) => [leg('agility', 'Agility', { enough: () => true, waitFor: () => worth }), WOOD];

/** A count of waits for shelves with `left` of them left. */
const waitBook = (left = 6, first: string | null = null, satOut = false) => {
    const done: string[] = [];
    const waited: string[] = [];
    return {
        done,
        waited,
        restocks: {
            wait: (row: string) => (waited.length < left ? waited.push(row) : null),
            done: (row: string) => void done.push(row),
            looked: () => {},
            isBare: () => false,
            left: () => waited.length < left,
            satOut: () => satOut,
            waiting: () => first,
            played: () => {},
            playing: () => {},
            ended: () => {},
            cutOff: () => null,
            seen: () => {},
            said: () => {},
            isLast: () => false,
            crashes: () => 0,
            leave: () => {},
            isLeft: () => false,
            made: () => {},
            isMade: () => false,
            reached: () => {},
            idle: () => {},
        },
    };
};

/** What a leg's plan is told of the waits, `left` of them. */
const toldWith = async (left: number, satOut = false) => {
    const runs: LegRun['waitsOut'][] = [];
    const b = waitBook(left, null, satOut);
    await play([AGILITY], {
        over: { goOn: { restocks: b.restocks } },
        onLeg: lr => runs.push(lr.waitsOut),
    });
    return runs;
};

/** Processes one after another on the same files, a minute between them; what each ran. */
const processes = () => {
    const dir = mkdtempSync(join(tmpdir(), 'left-'));
    let now = 0;
    const book = (watch?: Pick<GainWatch, 'last' | 'waiting'>) =>
        restockBook({
            path: join(dir, 'restocks.json'),
            warn: () => {},
            now: () => now,
            ...(watch && { gains: watch }),
        });
    return {
        start: (legs: Leg[], setup: Setup = {}) => {
            now += 60_000;
            return play(legs, { ...setup, over: { goOn: { restocks: book() }, wallNow: () => now, ...setup.over } });
        },
        book,
        later: (ms: number) => void (now += ms),
        now: () => now,
        clean: () => rmSync(dir, { recursive: true }),
    };
};

/** A route whose shelf waits are used up, on the clock of `p`. */
const noWaits = (p: ReturnType<typeof processes>): Partial<RouteDeps> => ({
    goOn: { restocks: waitBook(0).restocks },
    wallNow: p.now,
});
const lack = { shop: 'Aubury', item: 'Mind rune', short: 100, each: 10 };
const soldOut = { soldOut: [lack] };
/** The same of a leg that ends in the shop. */
const atShelf = { ...soldOut, atCounter: true as const };
const short = (b: ReturnType<typeof waitBook> | null, more: Setup = {}, legs = [AGILITY, WOOD]) =>
    play(legs, {
        tries: { agility: ['fails'] },
        end: soldOut,
        ...more,
        over: { goOn: b ? { restocks: b.restocks } : {} },
    });

/** A leg for want of an item at a shelf no record calls bare. */
const forBare = (begun = false) =>
    leg('wood', 'Woodcutting', { ifBare: { at: 'thief', item: 'Mind rune', begun: () => begun } });
const ranFrom = async (from: string | undefined, one: Leg) =>
    (
        await play([AGILITY, one], {
            over: { ...(from && { from }), goOn: { restocks: waitBook().restocks } },
        })
    ).ran;

/** The end of a run beside something that attacks on sight, as run-task.ts makes it. */
const watched = (goOn = true) => {
    const out = legMayLogOut({ status: 'failed', ...atShelf }, goOn);
    return {
        ...atShelf,
        ...(out && { epilogue: { ended: 'logged out', actions: [] } }),
    } as unknown as Partial<PlanResult>;
};
/** The public run's gnome-errands, 2026-12-23: a new process, so a login, until the leg is off the route's hands. */
const logins = async (end: Partial<PlanResult>, legs = [AGILITY, WOOD]) => {
    const p = processes();
    const records: Record<string, LegFailure> = {};
    const runs: { ran: string[]; kind: string }[] = [];
    while (runs.length < 6 && runs.at(-1)?.kind !== 'put-off') {
        const { ran, result } = await p.start(legs, { tries: { agility: ['fails'] }, end, records });
        runs.push({ ran, kind: result.stop.kind });
    }
    p.clean();
    return { runs, records };
};

describe('a leg that gained nothing for too long', () => {
    const NO_GAIN = { ...endOf(NO_GAIN_CODE), status: 'stuck' as const };
    const setup = (more: Setup = {}): Setup => ({ tries: { agility: ['fails'] }, end: NO_GAIN, ...more });

    test('ends the route for a new login once, and is put off for the next leg after that, over the processes', async () => {
        const records: Record<string, LegFailure> = {};
        const first = await play([AGILITY, WOOD], setup({ records }));
        expect(first.ran).toEqual(['agility']);
        expect(first.result.stop).toMatchObject({ kind: 'relog', leg: 'agility', code: NO_GAIN_CODE });
        expect(first.putOff).toEqual([]);
        expect(records.agility).toMatchObject({ relogged: true, count: 1 });

        const second = await play([AGILITY, WOOD], setup({ records }));
        // not again as soon as another leg is done: its hour runs
        expect(second.ran).toEqual(['agility', 'wood']);
        expect(second.putOff).toMatchObject([{ leg: 'agility', code: NO_GAIN_CODE }]);
        expect(second.result.stop.kind).toBe('put-off');
    });

    test('gets no second login though it gained something each time, or failed another way between', async () => {
        const records: Record<string, LegFailure> = {};
        const gained = setup({ records, end: { ...NO_GAIN, xpGained: { Agility: 5 } } });
        expect((await play([AGILITY, WOOD], gained)).result.stop.kind).toBe('relog');
        await play([AGILITY, WOOD], setup({ records, end: endOf('no-phase') }));
        expect(records.agility!.relogged).toBe(true);
        const third = await play([AGILITY, WOOD], gained);
        expect(third.ran).toContain('wood');
        expect(third.result.stop.kind).toBe('put-off');
    });

    test('is not refused for good: once what held it up may be gone it is played again', async () => {
        for (const xpGained of [{}, { Agility: 5 }] as Record<string, number>[]) {
            const p = processes();
            const records: Record<string, LegFailure> = {};
            const lost = setup({ records, end: { ...NO_GAIN, xpGained } });
            await p.start([AGILITY], lost);
            await p.start([AGILITY], lost);
            // the only one left: the route ends, and not for good, so the supervisor looks again every ten minutes
            const meanwhile = await p.start([AGILITY], { records });
            expect(meanwhile.ran).toEqual([]);
            expect(meanwhile.result.stop.kind).toBe('put-off');
            p.later(LEFT_MS);
            const { ran, result } = await p.start([AGILITY], { records });
            expect(ran).toEqual(['agility']);
            expect(result.stop.kind).toBe('complete');
            p.clean();
        }
    });

    test('lets the others play though each of its runs gains XP and logs the bot out itself', async () => {
        const end = { ...NO_GAIN, xpGained: { Agility: 5 }, epilogue: { ended: 'logged out', actions: [] } };
        const { runs } = await logins(end as unknown as Partial<PlanResult>);
        expect(runs.slice(0, 3).map(r => r.ran[0])).toEqual(['agility', 'agility', 'wood']);
    });

    test('has one login with its preps, whichever of them asks for it', async () => {
        const records: Record<string, LegFailure> = {};
        const runes = { name: 'runes', plan: 'runes', until: (v: PlanView) => v.level('Mining') >= 10 };
        const legs = [leg('agility', 'Agility', { prep: [runes] }), WOOD];
        const first = await play(legs, { records, tries: { runes: ['fails'] }, end: NO_GAIN });
        expect(first.result.stop.kind).toBe('relog');
        expect(records.agility).toMatchObject({ relogged: true, count: 0 });
        // the prep is done now, and its row with it
        const start = world().tick(100).skill('Agility', 1).skill('Woodcutting', 1).skill('Mining', 10).build();
        const second = await play(legs, { records, start, tries: { agility: ['fails'] }, end: NO_GAIN });
        expect(second.ran).toEqual(['agility', 'wood']);
        expect(second.result.stop.kind).toBe('put-off');
    });

    test('is played again in the same process once its hour is over, after the leg that is on by then', async () => {
        for (const [each, ran] of [
            [LEFT_MS / 3, ['agility', 'wood', 'thief']],
            [LEFT_MS / 2, ['agility', 'wood', 'thief', 'agility']],
        ] as const) {
            let now = 0;
            const records: Record<string, LegFailure> = {};
            await play([AGILITY], setup({ records, over: { wallNow: () => now } }));
            const r = await play([AGILITY, WOOD, THIEF], {
                records,
                tries: { agility: ['fails', 'done'] },
                end: NO_GAIN,
                onRun: () => void (now += each),
                over: { wallNow: () => now },
            });
            expect(r.ran).toEqual([...ran]);
            expect(r.result.stop.kind).toBe(ran.length === 4 ? 'complete' : 'put-off');
        }
    });

    test('has it still when it never came, or its plan was changed', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'login-'));
        const path = join(dir, 'route-failures.json');
        const once = (print = 'same') =>
            play(
                [AGILITY, WOOD],
                setup({ over: { failures: routeFailureLedger(path, 'r'), fingerprintOf: () => print } }),
            );
        expect((await once()).result.stop.kind).toBe('relog');
        giveLoginBack(path, 'r', 'agility');
        expect((await once()).result.stop.kind).toBe('relog');
        expect((await once('fixed')).result.stop.kind).toBe('relog');
        expect((await once('fixed')).result.stop.kind).toBe('put-off');
        rmSync(dir, { recursive: true });
    });

    test('has it again once it has been done, and none where the ledger cannot be written', async () => {
        const records: Record<string, LegFailure> = {};
        await play([AGILITY], setup({ records }));
        await play([AGILITY], { records });
        expect(records).toEqual({});
        const broken: FailureLedger = {
            records: {},
            set: () => {
                throw new Error('disk full');
            },
        };
        const r = await play([AGILITY, WOOD], setup({ over: { failures: broken } }));
        expect(r.ran.slice(0, 2)).toEqual(['agility', 'wood']);
    });
});

describe('runRoute with goOn', () => {
    test('a failed leg is put off, the legs that need nothing of it play on, and it is tried again after them', async () => {
        const { result, ran, putOff } = await play([AGILITY, WOOD, THIEF], { tries: { agility: ['fails', 'done'] } });
        expect(ran).toEqual(['agility', 'wood', 'thief', 'agility']);
        expect(result.stop.kind).toBe('complete');
        expect(result.putOff).toBeUndefined();
        expect(putOff).toEqual([{ leg: 'agility', kind: 'failed', reason: 'agility fails', tries: 1 }]);
    });

    describe('a leg short of what a shelf ran out of', () => {
        test('ends the route at once, for its time, with no failure recorded and no other leg played', async () => {
            const { result, ran, records } = await short(waitBook());
            expect(ran).toEqual(['agility']);
            expect(result.stop).toMatchObject({ kind: 'restock', code: 'restock', leg: 'agility', waitMs: 400_000 });
            expect(result.stop.reason).toContain('100 Mind rune at Aubury; wait 1 of 6');
            expect(records).toEqual({});
        });

        test('goes its own way once the waits are used up, and with nobody to count them', async () => {
            for (const b of [waitBook(0), null]) {
                const { result, ran, records } = await short(b);
                expect(ran).toEqual(['agility', 'wood', 'agility']);
                expect(result.stop.kind).toBe('put-off');
                expect(records.agility).toMatchObject({ count: 2 });
            }
        });

        test('waits before a dead end the leg would go on after, but not where it has enough', async () => {
            const end = { ...soldOut, ranOut: true as const, deadEnd: 'runes-short' };
            const deadEnds = [leg('agility', 'Agility', { deadEnds: ['runes-short'] }), WOOD];
            expect((await short(waitBook(), { end }, deadEnds)).result.stop.kind).toBe('restock');
            expect((await short(waitBook(0), { end }, deadEnds)).ran).toEqual(['agility', 'wood']);
            const b = waitBook();
            await short(b, { end }, [leg('agility', 'Agility', { enough: () => true }), WOOD]);
            expect(b.waited).toEqual([]);
        });

        test('waits after a failed run whose goal hangs on an unread bank, not after one that ended done', async () => {
            const banked = leg('agility', 'Agility', {
                until: v => {
                    const n = v.bank('Mind rune');
                    return n !== undefined && n > 0;
                },
            });
            const waitsAfter = async (status: 'failed' | 'done') => {
                const b = waitBook();
                // an old record is what the runner has behind a paid door
                const over = { goOn: { restocks: b.restocks }, bank: null, oldBank: new Map<string, number>() };
                await play([banked], { tries: { agility: ['fails'] }, end: { ...soldOut, status }, over });
                return b.waited.length;
            };
            expect([await waitsAfter('failed'), await waitsAfter('done')]).toEqual([1, 0]);
        });

        test('waits though it has enough where the leg says what is worth it, then goes on', async () => {
            const end = { ...soldOut, status: 'done' as const };
            expect((await short(waitBook(), { end }, satisfied(false))).result.stop.kind).toBe('restock');
            const used = await short(waitBook(0), { end }, satisfied(false));
            expect(used.ran).toEqual(['agility', 'wood']);
            expect(used.putOff).toEqual([]);
            expect((await short(waitBook(), { end }, satisfied(true))).ran).toEqual(['agility', 'wood']);
        });

        const atEnd = { end: { ranOut: true as const, deadEnd: 'short' } };

        test('a leg passed at its dead end is not played again by the next process until another is done', async () => {
            const p = processes();
            const legs = [leg('agility', 'Agility', { deadEnds: ['short'] }), WOOD, THIEF];
            const start = async (wood: Try, over: Partial<RouteDeps> = {}) => {
                const tries: Record<string, Try[]> = { agility: ['fails'], wood: [wood], thief: ['fails'] };
                return p.start(legs, { tries, ...atEnd, over });
            };
            expect((await start('fails')).ran).toEqual(['agility', 'wood', 'thief']);
            const next = await start('fails', { fingerprintOf: () => 'same' });
            expect(next.ran).toEqual(['wood', 'thief']);
            expect(next.result.warnings?.join()).toContain(
                'left behind by an earlier process, no leg done since or its stand-in still to do: agility',
            );
            expect((await start('done')).ran).not.toContain('agility');
            // wood done since may have brought what it lacked
            expect((await start('fails')).ran).toContain('agility');
            expect((await start('fails')).ran).not.toContain('agility');
            expect((await start('fails', { fingerprintOf: () => 'new' })).ran).toContain('agility');
            expect((await start('fails', { fingerprintOf: () => 'new', from: 'agility' })).ran).toContain('agility');
            p.clean();
        });

        // cleared by any process that did nothing, it took turns with the blocked leg: 30 replays in 60 processes
        test('beside a leg blocked for good it comes back once an hour, not every second process', async () => {
            const p = processes();
            const legs = [leg('agility', 'Agility', { deadEnds: ['short'] }), WOOD];
            const setup: Setup = { tries: { agility: ['fails'], wood: ['fails'] }, ...atEnd };
            const at: number[] = [];
            for (let minute = 0; minute < 180; minute++)
                if ((await p.start(legs, setup)).ran.includes('agility')) at.push(minute);
            expect(at).toEqual([0, 61, 122]);
            p.clean();
        });

        test('the last Natures and the Slayer supplies are bought again by the process after the one that used them', async () => {
            const { def } = await loadRoute('ironman', REPO_ROOT);
            const real = (name: string): Leg => {
                const { prep: _, coins: __, spends: ___, ...rest } = def.legs.find(l => l.name === name)!;
                return rest;
            };
            const smith = world()
                .tick(100)
                .skill('Magic', 80, xpForLevel(80))
                .skill('Smithing', 80, xpForLevel(80))
                .skill('Slayer', 1, 0);
            const slayer = world().tick(100).inv('Shantay pass', 1, { id: 1854 });
            const cases: [string, string, World, World][] = [
                ['guild-natures', 'magic-smithing-rest', smith.inv('Nature rune', 100), smith],
                [
                    'slayer-supplies',
                    'slayer-99',
                    slayer.skill('Slayer', 1, 0).inv('Rope', 1, { id: 954 }).inv('Law rune', 80),
                    slayer.skill('Slayer', 20, xpForLevel(20)).inv('Law rune', 40),
                ],
            ];
            for (const [supply, user, brought, usedUp] of cases) {
                const p = processes();
                const legs = [real(supply), real(user)];
                const setup: Setup = {
                    tries: { [supply]: ['capped'], [user]: ['fails'] },
                    over: { bank: new Map([['Coins', 0]]) },
                };
                expect((await p.start(legs, { ...setup, start: brought.build() })).ran.slice(0, 2)).toEqual([
                    supply,
                    user,
                ]);
                expect((await p.start(legs, { ...setup, start: usedUp.build() })).ran[0]).toBe(supply);
                p.clean();
            }
        });

        test('a leg that brought enough of a supply is played again once the next leg has used it up', async () => {
            const p = processes();
            const supply = leg('agility', 'Agility', { enough: () => true });
            const setup: Setup = { tries: { agility: ['capped'], wood: ['fails'] }, end: { status: 'done' } };
            for (let i = 0; i < 3; i++) expect((await p.start([supply, WOOD], setup)).ran).toContain('agility');
            // one that only saves ticks (the Guild's teleport runes) is nothing the next leg waits for
            const saves = [{ ...supply, onlySaves: true as const }, WOOD];
            await p.start(saves, { ...setup, over: { fingerprintOf: () => 'saves' } });
            expect((await p.start(saves, { ...setup, over: { fingerprintOf: () => 'saves' } })).ran).not.toContain(
                'agility',
            );
            p.clean();
        });

        test('a leg that goes on short of its goal lets the next one play at once, and its line does not say it met it', async () => {
            const supply = leg('agility', 'Agility', { enough: () => true });
            const { ran, result } = await play([supply, WOOD], { tries: { agility: ['capped'] } });
            expect(ran).toEqual(['agility', 'wood']);
            expect(result.legs.map(({ leg: name, status, goalMet }) => [name, status, goalMet])).toEqual([
                ['agility', 'done', false],
                ['wood', 'done', true],
            ]);
            // what the supervisor makes of those lines: one leg got somewhere, the short one alone would not have
            expect([legsMet(result.legs), legsMet(result.legs.slice(0, 1))]).toEqual([1, 0]);
        });

        test('a refusal where the bot stands blocks its row on that state only, however often it was refused', async () => {
            const prep = [{ name: 'way-out', plan: 'runes', until: () => false }];
            const legs = [leg('agility', 'Agility', { prep })];
            const records: Record<string, LegFailure> = {};
            const end = { code: 'plan-requires', deadEnd: 'trolls-hp' } as Partial<PlanResult>;
            const start = async (hp: number, w = hurt(hp)) =>
                (await play(legs, { tries: { 'way-out': ['fails'] }, end, records, start: w })).ran.length;
            expect([await start(50), await start(50), await start(50)]).toEqual([1, 1, 0]);
            // healed a point, then with food: each is asked again
            expect([await start(51), await start(51), await start(51)]).toEqual([1, 1, 0]);
            expect(await start(51, world(hurt(51)).inv('Shark', 2, { id: 385 }).build())).toBe(1);
        });

        test('a leg refused on the trolls side by its own two failures leaves the way home to the next one', async () => {
            const able = ['Woodcutting', 'Prayer', 'Magic'].reduce((w, k) => w.skill(k, 1), world(hurt(50)));
            const there = able.player({ at: { x: 2850, z: 3665 } }).build();
            const legs = [leg('troll-stronghold', 'Prayer', { until: () => false }), WOOD].map(withWayOut);
            const records: Record<string, LegFailure> = {};
            const tries = { 'troll-stronghold': ['fails' as const], 'way-out': ['fails' as const] };
            const start = async () => (await play(legs, { tries, records, start: there })).ran;
            // its own plan goes on from there, so nothing walks out before it
            expect([await start(), await start()].flat()).toEqual([
                'troll-stronghold',
                'way-out',
                'troll-stronghold',
                'way-out',
            ]);
            expect(records['troll-stronghold']).toMatchObject({ count: 2 });
            expect(records['troll-stronghold']!.refusedOn).toBeUndefined();
            delete records['wood/way-out'];
            expect(await start()).toEqual(['way-out']);
            const v = { ...viewOf(world(there)), runs: () => 0, lastDone: () => false, lastFailed: () => false };
            expect(Object.values(wayOut.requires!).every(met => met(v))).toBe(true);
            expect(wayOut.phases.find(p => p.when!(v))?.name).toBe('to-rest');
        });

        test('a leg for want of a sold-out item is played only once the waits have found it bare', async () => {
            const dear = leg('own-minds', 'Woodcutting', { ifBare: { at: 'agility', item: 'Mind rune' } });
            const bought = leg('agility', 'Agility', { enough: () => true, waitFor: () => false });
            const runs = async (end: Partial<PlanResult>) => {
                const p = processes();
                const ran: string[][] = [];
                for (let i = 0; i < 4; i++)
                    ran.push(
                        (await p.start([bought, dear], { tries: { agility: ['fails', 'fails'] }, end, records: {} }))
                            .ran,
                    );
                p.clean();
                return ran;
            };
            const outOfWork = { ranOut: true } as Partial<PlanResult>;
            expect((await runs({ ...atShelf, ...outOfWork })).slice(0, 3)).toEqual([
                ['agility'],
                ['agility'],
                ['agility', 'own-minds'],
            ]);
            // too few coins at a full shelf: nothing was sold out
            expect((await runs(outOfWork)).flat()).not.toContain('own-minds');
        });

        test('--from forces only the leg it names, and one under way is gone on with whatever the record says', async () => {
            expect(await ranFrom('agility', forBare())).toEqual(['agility']);
            expect(await ranFrom('wood', forBare())).toEqual(['wood']);
            expect(await ranFrom(undefined, forBare())).toEqual(['agility']);
            expect(await ranFrom(undefined, forBare(true))).toEqual(['agility', 'wood']);
        });

        describe('once its waits are used up', () => {
            const waited = { ran: ['agility'], kind: 'restock' };

            test('it is put off at that failure and the next leg plays, with no login between', async () => {
                const { runs } = await logins(watched());
                // nor again after it: the shelf has its hour to fill
                expect(runs).toEqual([waited, waited, { ran: ['agility', 'wood'], kind: 'put-off' }]);
            });
            test('a bot that cannot go on is logged in once more, for the next leg', async () => {
                const { runs, records } = await logins(watched(false));
                expect(runs.slice(0, 3)).toEqual([waited, waited, { ran: ['agility'], kind: 'repeat-failure' }]);
                expect(runs[3]!.ran[0]).toBe('wood');
                expect(records.agility!.refusedTill).toBeGreaterThan(LEFT_MS);
            });
            test('with nothing else to play, the next process does not play it again', async () => {
                const p = processes();
                const records: Record<string, LegFailure> = {};
                const setup: Setup = { tries: { agility: ['fails'] }, end: atShelf, records };
                const all: string[][] = [];
                for (let i = 0; i < 5; i++) all.push((await p.start([AGILITY], setup)).ran);
                expect(all).toEqual([['agility'], ['agility'], ['agility'], [], []]);
                // a fix to its plan is a fresh try
                const over = { goOn: {}, fingerprintOf: () => 'fixed' };
                expect((await play([AGILITY], { ...setup, over })).ran).toEqual(['agility']);
                p.clean();
            });
            test("a prep out of work for the shelf is its leg's failure the same way", async () => {
                const prep = [{ name: 'runes', plan: 'runes', until: level('Mining', 10) }];
                const end = { ...atShelf, ranOut: true } as Partial<PlanResult>;
                const { result, records } = await short(waitBook(0), { tries: { runes: ['fails'] }, end }, [
                    leg('agility', 'Agility', { prep }),
                ]);
                expect(result.putOff).toMatchObject([{ leg: 'agility', kind: 'repeat-failure' }]);
                expect(records['agility/runes']).toMatchObject({ count: 1, refusedTill: expect.any(Number) });
            });
            test('any other failure still takes two', async () => {
                const { result, records } = await play([AGILITY], { tries: { agility: ['fails'] } });
                expect(result.putOff).toMatchObject([{ leg: 'agility', kind: 'failed' }]);
                expect(records.agility!.refusedTill).toBeUndefined();
            });
            test('it is played again after an hour, once a time, however long the refill takes', async () => {
                const p = processes();
                const records: Record<string, LegFailure> = {};
                const long = { ...atShelf, soldOut: [{ ...lack, short: 800, each: 300 }] };
                const setup: Setup = { tries: { agility: ['fails'] }, end: long, records };
                const start = async (more: Partial<Setup> = {}) =>
                    (await p.start([AGILITY], { ...setup, ...more })).ran;
                for (let i = 0; i < 3; i++) expect(await start()).toEqual(['agility']);
                for (const _ of [1, 2, 3]) {
                    p.later(LEFT_MS - 2 * 60_000);
                    expect(await start()).toEqual([]);
                    expect(await start()).toEqual(['agility']);
                }
                // full by then
                p.later(LEFT_MS);
                expect(await start({ tries: {} })).toEqual(['agility']);
                expect(records).toEqual({});
                p.clean();
            });
            test('a lack from an earlier phase, or a wait that could not be written down, is no refusal at the first failure', async () => {
                const away = await short(waitBook(0), {}, [AGILITY]);
                const unkept = waitBook();
                unkept.restocks.wait = () => null;
                for (const { result, records } of [away, await short(unkept, { end: atShelf }, [AGILITY])]) {
                    expect(result.putOff).toMatchObject([{ kind: 'failed' }]);
                    expect(records.agility).toMatchObject({ count: 1 });
                    expect(records.agility!.waitsUsed).toBeUndefined();
                }
            });
            test('one that ends away from the counter for a sold-out item is refused after two, and lapses the same way', async () => {
                const prep = [{ name: 'runes', plan: 'runes', until: level('Mining', 10) }];
                const cases: [Leg, string, Partial<PlanResult>][] = [
                    [AGILITY, 'agility', soldOut],
                    // a prep out of work is recorded by its `until`
                    [leg('agility', 'Agility', { prep }), 'runes', { ...soldOut, ranOut: true } as Partial<PlanResult>],
                ];
                for (const [one, name, end] of cases) {
                    const p = processes();
                    const start = async (records: Record<string, LegFailure>, e = end) =>
                        (await p.start([one], { tries: { [name]: ['fails'] }, end: e, records, over: noWaits(p) })).ran;
                    const records: Record<string, LegFailure> = {};
                    expect([await start(records), await start(records), await start(records)]).toEqual([
                        [name],
                        [name],
                        [],
                    ]);
                    for (const _ of [1, 2]) {
                        p.later(LEFT_MS);
                        expect([await start(records), await start(records)]).toEqual([[name], []]);
                    }
                    // the same failure with nothing sold out in the run stays refused
                    const none: Record<string, LegFailure> = {};
                    const bare = { ...end, soldOut: [] };
                    for (let i = 0; i < 2; i++) await start(none, bare);
                    p.later(10 * LEFT_MS);
                    expect(await start(none, bare)).toEqual([]);
                    p.clean();
                }
            });
        });

        test('waits for a prep too, under its own name', async () => {
            const b = waitBook();
            const prep = [{ name: 'runes', plan: 'runes', until: level('Mining', 10) }];
            const { result } = await short(b, { tries: { runes: ['fails'] } }, [leg('agility', 'Agility', { prep })]);
            expect(result.stop).toMatchObject({ kind: 'restock', leg: 'agility' });
            expect(b.waited).toEqual(['agility/runes']);
        });

        test('is not logged out in the Wilderness, in the middle of a quest, or for a cap', async () => {
            const bare = world().tick(100).skill('Agility', 1).skill('Woodcutting', 1);
            const kept: [Setup, Leg[]][] = [
                [{ start: bare.player({ at: { x: 3090, z: 3700 } }).build() }, [AGILITY]],
                [{ tries: { troll: ['fails'] }, start: bare.quests({ troll: 'started' }).build() }, [TROLL]],
                [{ tries: { agility: ['capped'] } }, [leg('agility', 'Agility', { maxTicks: 10 })]],
            ];
            for (const [setup, legs] of kept) {
                const b = waitBook();
                await short(b, setup, legs);
                expect(b.waited).toEqual([]);
            }
        });

        test('but at the counter itself a quest is no hindrance', async () => {
            const b = waitBook();
            const start = world().tick(100).quests({ troll: 'started' }).build();
            await short(b, { tries: { troll: ['fails'] }, start, end: { ...soldOut, atCounter: true } }, [TROLL]);
            expect(b.waited).toEqual(['troll']);
        });

        // mortton-temple, passed at its dead end, stands in front of entrana-glass, whose buckets were waited for
        test('a new process plays the leg that waits before those passed in front of it', async () => {
            const { ran } = await short(waitBook(6, 'wood'), { tries: {} });
            expect(ran).toEqual(['wood', 'agility']);
            // done by now, or none of the route's
            for (const first of ['gone', null])
                expect((await short(waitBook(6, first), { tries: {} })).ran).toEqual(['agility', 'wood']);
        });

        test("a leg's plan is told while it has waits left", async () => {
            expect(await toldWith(6)).toEqual([true]);
            expect(await toldWith(0)).toEqual([undefined]);
            // back from one: a shelf still bare is not waited for in the game again
            expect(await toldWith(5, true)).toEqual(['again']);
        });

        test('a leg that did without the shelf is done: no wait, and nothing put off', async () => {
            const b = waitBook();
            const { result, ran, putOff } = await short(b, { tries: {}, doneEnd: soldOut });
            expect([result.stop.kind, ran, putOff, b.waited]).toEqual(['complete', ['agility', 'wood'], [], []]);
        });

        test('the count is cleared when the leg is done', async () => {
            const b = waitBook();
            await short(b, { tries: {} });
            expect(b.done).toEqual(['agility', 'wood']);
        });
    });

    test('without the flag the same failure stops the route', async () => {
        const { result, ran } = await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            over: { goOn: undefined },
        });
        expect(ran).toEqual(['agility']);
        expect(result.stop).toMatchObject({ kind: 'failed', leg: 'agility' });
    });

    test('a leg that needs what a blocked one gives waits, and the route ends naming both', async () => {
        const { result, ran } = await play([AGILITY, TROLL, WOOD], { tries: { agility: ['fails'] } });
        expect(ran).toEqual(['agility', 'wood', 'agility']);
        expect(result.status).toBe('failed');
        expect(result.stop).toMatchObject({ kind: 'put-off', leg: 'agility' });
        expect(result.stop.reason).toContain('waiting: troll (Agility levels of agility)');
        expect(result.putOff).toMatchObject([{ leg: 'agility', kind: 'repeat-failure', tries: 2 }]);
        expect(result.waiting).toEqual([{ leg: 'troll', for: 'agility', why: 'Agility levels' }]);
    });

    test('nothing is tried twice with no leg done between', async () => {
        const { ran, result } = await play([AGILITY, WOOD], { tries: { agility: ['fails'], wood: ['fails'] } });
        expect(ran).toEqual(['agility', 'wood']);
        expect(result.putOff?.map(p => p.leg)).toEqual(['agility', 'wood']);
    });

    test('a leg that has failed PROGRESS_CEILING times is tried no more, in this process or the next', async () => {
        const rec: LegFailure = {
            leg: 'agility',
            phase: 'plan',
            reason: 'agility fails',
            count: PROGRESS_CEILING - 1,
            planFingerprint: 'same',
            lastRunId: null,
        };
        const first = await play([AGILITY, WOOD, THIEF], { tries: { agility: ['fails'] }, records: { agility: rec } });
        // refused at the start (twice the same), tried once nothing else is left, and that was the last
        expect(first.ran).toEqual(['wood', 'thief', 'agility']);
        expect(first.putOff[0]).toMatchObject({ kind: 'repeat-failure', tries: 0 });
        const second = await play([AGILITY, WOOD, THIEF], { records: first.records });
        expect(second.ran).toEqual(['wood', 'thief']);
        // a changed plan is a fresh try
        const fixed = await play([AGILITY, WOOD], { records: first.records, over: { fingerprintOf: () => 'new' } });
        expect(fixed.ran).toEqual(['agility', 'wood']);
        expect(fixed.result.stop.kind).toBe('complete');
    });

    test("a leg's own maxTicks puts it off; the route's until and a kill end the route", async () => {
        const slow = { ...AGILITY, maxTicks: 50 };
        const capped = await play([slow, WOOD], { tries: { agility: ['capped'] } });
        expect(capped.ran).toEqual(['agility', 'wood', 'agility']);
        const until = await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            over: { stops: [{ kind: 'ticks', ticks: 50 }] },
        });
        expect(until.ran).toEqual(['agility']);
        expect(until.result.stop.kind).toBe('failed');
        let killed = false;
        const kill = await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            over: { killed: () => killed, epilogue: () => void (killed = true) },
        });
        expect(kill.ran).toEqual(['agility']);
    });

    test('a failed leg whose epilogue did not leave the bot safe ends the route', async () => {
        for (const ended of ['timeout', 'poisoned']) {
            const { result, ran } = await play([AGILITY, WOOD], {
                tries: { agility: ['fails'] },
                end: { epilogue: { ended, actions: [] } } as unknown as Partial<PlanResult>,
            });
            expect(ran).toEqual(['agility']);
            expect(result.stop).toMatchObject({ kind: 'failed', leg: 'agility' });
        }
        const died = await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            end: { epilogue: { ended: 'died', actions: [] } } as unknown as Partial<PlanResult>,
        });
        expect(died.ran.slice(0, 2)).toEqual(['agility', 'wood']);
    });

    test('a leg is run twice at most, however many legs are done after it', async () => {
        const slow = { ...AGILITY, maxTicks: 50 };
        const MINE = leg('mine', 'Mining');
        const { ran } = await play([slow, WOOD, THIEF, MINE], { tries: { agility: ['capped'] } });
        expect(ran.filter(r => r === 'agility')).toHaveLength(2);
    });

    const DIED = { code: 'died', epilogue: { ended: 'died', actions: [] } } as unknown as Partial<PlanResult>;

    test('a leg that died is tried once more; the other legs go on past one refused', async () => {
        const once = await play([AGILITY, WOOD], { tries: { agility: ['fails', 'done'] }, end: DIED });
        expect(once.ran).toEqual(['agility', 'wood', 'agility']);
        expect(once.result.stop.kind).toBe('complete');
        const twice = await play([AGILITY, WOOD, THIEF], { tries: { agility: ['fails'] }, end: DIED });
        expect(twice.ran).toEqual(['agility', 'wood', 'thief', 'agility']);
        expect(twice.result.stop).toMatchObject({ kind: 'put-off', leg: 'agility', code: 'deaths' });
        expect(twice.result.stop.reason).toContain('agility (2 deaths in it with nothing gained between)');
    });

    test('two deaths thirty legs apart hold nothing back', async () => {
        const seen = new Set<string>();
        const between = Array.from({ length: 30 }, (_, i) =>
            leg(`leg${i}`, 'Mining', { until: () => seen.has(`leg${i}`) }),
        );
        const { ran, result } = await play([AGILITY, ...between, WOOD, THIEF], {
            tries: { agility: ['fails', 'done'], wood: ['fails', 'done'] },
            end: DIED,
            onRun: name => void seen.add(name),
        });
        expect(result.stop.kind).toBe('complete');
        expect(ran).toHaveLength(35);
    });

    test('the fourth death ends the route, and the next process plays nothing until somebody looks', async () => {
        const deaths = bookOf();
        const over = { goOn: { deaths } };
        const tries: Record<string, Try[]> = { agility: ['fails', 'done'], wood: ['fails', 'done'] };
        // no leg failed for good: every death is one of two
        const first = await play([AGILITY, WOOD], { tries, end: DIED, over });
        expect(first.result.stop.kind).toBe('complete');
        const second = await play([THIEF, MINE], { tries: { thief: ['fails'], mine: ['fails'] }, end: DIED, over });
        expect(second.ran).toEqual(['thief', 'mine']);
        expect(second.result.stop).toMatchObject({ kind: 'put-off', code: 'deaths' });
        expect(second.result.stop.reason).toStartWith('4 deaths since somebody looked');
        const next = await play([THIEF, MINE], { over });
        expect(next.ran).toEqual([]);
        expect(next.result.stop).toMatchObject({ kind: 'put-off', leg: 'thief', code: 'deaths' });
        const done = world().skill('Thieving', 10).skill('Mining', 10).build();
        expect((await play([THIEF, MINE], { over, start: done })).result.stop.kind).toBe('complete');
    });

    test('a leg that starts over after a death stops at the second with no gain', async () => {
        const again = { ...AGILITY, restartsOnDeath: 3 };
        const deaths = memoryDeaths();
        // the book hears of a respawn as it happens
        const onRun = (name: string) => void (name === 'agility' && deaths.died(name));
        const over = {
            goOn: {
                deaths: {
                    ...deaths,
                    get count() {
                        return deaths.count;
                    },
                    died: () => false,
                },
            },
        };
        const { ran } = await play([again, WOOD], { tries: { agility: ['fails'] }, end: DIED, onRun, over });
        expect(ran).toEqual(['agility', 'agility', 'wood']);
    });

    test('a leg waits for a lost thing only when its plan lists it and nothing gets it back', async () => {
        const MINE = leg('mine', 'Mining');
        const why = (more: Partial<PlanDef>, w = world(), lost = ['Rune pickaxe', 'Bronze axe', 'Vial', 'Coins']) =>
            needsLost(MINE, lost, minePlan(more), viewOf(w));
        const pickaxe = { item: /pickaxe$/i, label: 'a pickaxe' };
        expect(why({})).toBeNull();
        expect(why({ needs: [{ item: 'Rune pickaxe' }] })).toBe('without Rune pickaxe');
        // every piece it misses, for who has to fetch them
        const both = { needs: [{ item: 'Rune pickaxe' }, { item: 'Vial' }] };
        expect(why(both)).toBe('without Rune pickaxe, Vial');
        expect(why({ needs: [{ item: 'Rune pickaxe' }], needsUnless: () => true })).toBeNull();
        expect(why({ needs: [{ item: 'Rune pickaxe', optional: true }, { item: 'Coins' }] })).toBeNull();
        expect(why({ needs: [pickaxe] }, world().inv('Bronze pickaxe', 1, { id: 1265 }))).toBeNull();
        // a shop sells one of what the kit takes (KIT_SHOPS), but not of what the plan has to start with
        expect(why({ kit: [pickaxe] })).toBeNull();
        expect(why({ needs: [pickaxe] })).toBe('without Rune pickaxe');
        const buys = phase({ ...work, name: 'shop' }, { buy: [{ item: 'Rune pickaxe' }] } as never);
        const prep = { name: 'buy', plan: 'buy', until: () => false };
        const from = {
            plan: (spec: LegSpec) =>
                planOf(spec.plan!, spec.name === 'buy' ? { phases: [buys] } : { needs: [pickaxe] }),
        };
        expect(needsLost({ ...MINE, prep: [prep] }, ['Rune pickaxe'], from, viewOf(world()))).toBeNull();
    });

    const KEYED = {
        plan: (spec: LegSpec) => planOf(spec.plan!, spec.name === 'mine' ? { needs: [{ item: 'Rune pickaxe' }] } : {}),
        bank: new Map([['Rope', 1]]),
    };
    const MINE = leg('mine', 'Mining');

    test('a leg barred for a lost thing is played once that is back', async () => {
        const over = { ...KEYED, goOn: { deaths: bookOf(['Rune pickaxe']) } };
        const without = await play([MINE, THIEF], { over });
        expect(without.ran).toEqual(['thief']);
        expect(without.result.stop).toMatchObject({ kind: 'put-off', leg: 'mine' });
        expect(without.result.stop.reason).toContain('mine (without Rune pickaxe)');
        // though no death was counted since somebody looked: only he can bring it back
        expect(without.result.stop.code).toBe('deaths');
        const start = world().skill('Mining', 1).skill('Thieving', 1).inv('Rune pickaxe', 1, { id: 1275 }).build();
        expect((await play([MINE, THIEF], { over, start })).ran).toEqual(['mine', 'thief']);
    });

    test("a quest's own phases tell how far it got, not those of its preps", async () => {
        const did: string[][] = [];
        let kitted = false;
        const deaths = Object.assign(memoryDeaths(), { did: (names: readonly string[]) => void did.push([...names]) });
        const quest: Leg = {
            ...leg('ritual', 'Herblore'),
            until: v => v.questDone('druid'),
            prep: [{ name: 'kit', plan: 'kit', until: () => kitted }],
        };
        const over = {
            goOn: { deaths },
            runPrep: () => {
                kitted = true;
                return Promise.resolve(doneRun('buy-food'));
            },
            runLeg: () => Promise.resolve(doneRun('altar')),
        };
        await play([quest], { over });
        expect(did.flat()).toContain('altar');
        expect(did.flat()).not.toContain('buy-food');
    });

    test('a barred leg makes no wait of an ordinary failure beside it, nor hides a doubt of the status', async () => {
        const deaths = bookOf(['Rune pickaxe']);
        deaths.died('elsewhere');
        const over = { ...KEYED, goOn: { deaths } };
        const alone = await play([MINE], { over });
        expect(alone.result.stop.code).toBe('deaths');
        const beside = await play([MINE, WOOD], { over, tries: { wood: ['fails'] }, end: endOf('shelf-empty') });
        expect(beside.result.stop).toMatchObject({ kind: 'put-off', leg: 'wood', code: 'shelf-empty' });
        const doubt = await play([MINE, WOOD], {
            over,
            tries: { wood: ['fails'] },
            end: endOf(STATUS_IN_DOUBT_CODE),
        });
        expect(doubt.result.stop.code).toBe(STATUS_IN_DOUBT_CODE);
    });

    test('a leg that waits for nothing but refused ones is held back with them', async () => {
        const deaths = memoryDeaths();
        for (let i = 0; i < 2; i++) deaths.died('mine');
        const ORE: Leg = { name: 'ore', plan: 'ore', until: v => v.level('Mining') >= 20 };
        const { ran, result } = await play([MINE, ORE], { over: { ...KEYED, goOn: { deaths } } });
        expect(ran).toEqual([]);
        expect(result.stop).toMatchObject({ kind: 'put-off', code: 'deaths' });
    });

    test('a leg done before is played again when a death takes what it got', async () => {
        const deaths = bookOf();
        let key = false;
        const KEY: Leg = { name: 'key', plan: 'key', until: () => key };
        const over = {
            plan: (spec: LegSpec) => planOf(spec.plan!, spec.name === 'mine' ? { needs: [{ item: 'Dusty key' }] } : {}),
            bank: new Map([['Rope', 1]]),
            goOn: { deaths },
        };
        const { ran, result } = await play([KEY, MINE], {
            over,
            tries: { mine: ['fails', 'done'] },
            end: DIED,
            onRun: name => {
                key = name === 'key';
                deaths.lost = key ? [] : ['Dusty key'];
            },
        });
        expect(ran).toEqual(['key', 'mine', 'key', 'mine']);
        expect(result.stop.kind).not.toBe('put-off');
    });

    test('so it is when the death came between two legs, which ended neither', async () => {
        const deaths = bookOf();
        let key = false;
        const KEY: Leg = { name: 'key', plan: 'key', until: () => key };
        const over = {
            goOn: {
                deaths: Object.assign(deaths, {
                    // the respawn is seen as the leg after `wood` is about to be chosen
                    playing: (name: string) => {
                        if (name === 'mine' && key && deaths.count === 0) {
                            deaths.died('wood');
                            key = false;
                        }
                    },
                }),
            },
        };
        const { ran, result } = await play([KEY, WOOD, MINE], { over, onRun: name => void (key ||= name === 'key') });
        expect(ran).toEqual(['key', 'wood', 'mine', 'key']);
        expect(result.stop.kind).toBe('complete');
        expect(deaths.count).toBe(1);
    });

    test('gains: the XP of the skills named and how a quest stands', () => {
        expect(gains(leg('mine', 'Mining'), bot(1))).toBe('Mining 7');
        expect(gains(TROLL, bot(1))).toBe('troll none');
        expect(gains(leg('slayer', 'Slayer'), bot(5_000))).not.toBe(gains(leg('slayer', 'Slayer'), bot(5_100)));
        expect(gains({ ...AGILITY, until: () => false }, bot(1))).toBe('');
    });

    test('a death in a leg that was done all the same, or was stopped by a kill, is told to the book', async () => {
        const end = { code: 'died', epilogue: { ended: 'died', actions: [] } } as unknown as Partial<PlanResult>;
        const told: string[] = [];
        const deaths = { ...memoryDeaths(), died: (name: string) => (told.push(name), false) };
        const again = { ...AGILITY, restartsOnDeath: 1 };
        const done = await play([again, WOOD], {
            tries: { agility: ['fails', 'done'] },
            end,
            over: { goOn: { deaths } },
        });
        expect(done.result.stop.kind).toBe('complete');
        expect(told).toEqual(['agility']);
        let killed = false;
        await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            end,
            over: { goOn: { deaths }, killed: () => killed, epilogue: () => void (killed = true) },
        });
        expect(told).toEqual(['agility', 'agility']);
    });

    test('a death in the epilogue counts as one', async () => {
        const end = { epilogue: { ended: 'died', actions: [] } } as unknown as Partial<PlanResult>;
        const { ran, result } = await play([AGILITY, WOOD, THIEF], {
            tries: { agility: ['fails'], wood: ['fails'] },
            end,
        });
        expect(ran).toEqual(['agility', 'wood', 'thief', 'agility', 'wood']);
        expect(result.stop.code).toBe('deaths');
    });

    test('a cap that leaves the bot unfit is not the route reaching its own until, and the death is counted', async () => {
        const slow = { ...AGILITY, maxTicks: 50 };
        const { result } = await play([slow, WOOD], {
            tries: { agility: ['capped'] },
            end: { epilogue: { ended: 'logged out', actions: [] } } as unknown as Partial<PlanResult>,
        });
        expect(result.stop.kind).not.toBe('cap');
    });

    test("a silent client ends the route and leaves the leg's ledger alone", async () => {
        const { result, ran, records } = await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            end: { status: 'stuck', reason: 'client stopped publishing ticks for 30s' },
        });
        expect(ran).toEqual(['agility']);
        expect(result.stop).toMatchObject({ kind: 'stuck', leg: 'agility', code: 'client-gone' });
        expect(records).toEqual({});
    });

    test('three legs failing with none done between end the route, saying so while others could play', async () => {
        const fails: Try[] = ['fails'];
        const tries = { agility: fails, wood: fails, thief: fails };
        const { ran, result } = await play([AGILITY, WOOD, THIEF, MINE], { tries });
        expect(ran).toEqual(['agility', 'wood', 'thief']);
        expect(result.stop).toMatchObject({ kind: 'put-off', code: 'failed-in-a-row' });
        const nothingLeft = await play([AGILITY, WOOD, THIEF], { tries });
        expect(nothingLeft.result.stop.code).toBeUndefined();
    });

    test('a reload asked for ends the route before the next leg, with what is put off', async () => {
        const seen: string[][] = [];
        const { result, ran } = await play([AGILITY, WOOD, THIEF], {
            tries: { agility: ['fails'] },
            over: {
                goOn: {
                    reload: specs => {
                        seen.push(specs.map(s => s.name));
                        return seen.length === 3 ? 'agility.ts has changed' : null;
                    },
                },
            },
        });
        expect(ran).toEqual(['agility', 'wood']);
        expect(seen).toEqual([[], ['agility'], ['agility']]);
        expect(result.stop).toMatchObject({ kind: 'reload', reason: 'agility.ts has changed' });
        expect(result.status).toBe('stopped');
        expect(result.putOff).toMatchObject([{ leg: 'agility' }]);
    });

    test('a leg already met and a placeholder hold nothing up', async () => {
        const start = world().tick(1).skill('Agility', 10).skill('Woodcutting', 1).skill('Mining', 1).build();
        const { ran, result } = await play([leg('mine', 'Mining'), AGILITY, { ...THIEF, skip: 'not built' }, WOOD], {
            tries: { mine: ['fails'] },
            start,
        });
        expect(ran).toEqual(['mine', 'wood', 'mine']);
        expect(result.waiting).toBeUndefined();
    });
});

/** A bot there with so many kinds of item in its pack. */
const standing = (x: number, y: number, pack: number) => {
    let w = world()
        .tick(100)
        .player({ at: { x, z: y } });
    for (const skill of ['Agility', 'Woodcutting', 'Thieving', 'Mining']) w = w.skill(skill, 1);
    for (let i = 0; i < pack; i++) w = w.inv(`Thing ${i}`, 1, { id: 100 + i });
    return w.build();
};

/** The thief's plan asks for the levels `wood` trains. */
const thiefNeedsWood = (spec: LegSpec) =>
    planOf(spec.plan!, spec.name === 'thief' ? { requires: { able: level('Woodcutting', 10) } } : {});

describe('a new process after one that was cut off', () => {
    /** `mine` cannot be played yet; the others can. */
    const LEGS = [leg('mine', 'Mining'), AGILITY, WOOD, THIEF];
    const fails: Try[] = ['fails'];
    /** A process that goes down as it plays `name`. */
    const crash = (p: ReturnType<typeof processes>, name: string, setup: Setup = {}, legs = LEGS) => {
        const onRun = (ran: string) => {
            if (ran === name) throw new Error('down');
        };
        return expect(p.start(legs, { ...setup, onRun })).rejects.toThrow('down');
    };

    test('goes on with the leg it was cut off in, before one that is put off, and as often as it is cut', async () => {
        const p = processes();
        await crash(p, 'wood', { tries: { mine: fails } });
        await crash(p, 'wood');
        expect((await p.start(LEGS)).ran).toEqual(['wood', 'mine', 'agility', 'thief']);
        // it ended by itself: the order of the route again
        expect((await p.start(LEGS)).ran).toEqual(['mine', 'agility', 'wood', 'thief']);
        p.clean();
    });

    test('a client that went, a kill and the end of the route by --until are cuts; a failure and a wait for a shelf are none', async () => {
        const second = async (setup: Setup) => {
            const p = processes();
            await p.start([AGILITY, WOOD], { tries: { agility: fails }, ...setup });
            const { ran } = await p.start([AGILITY, WOOD]);
            p.clean();
            return ran[0];
        };
        const wood = { agility: fails, wood: fails };
        const silent = { status: 'stuck' as const, reason: 'client stopped publishing ticks for 30s' };
        const onlyWood: Setup = {
            start: world(standing(3000, 3000, 9))
                .skill('Agility', 10)
                .build(),
            tries: wood,
        };
        expect(await second({ tries: wood })).toBe('agility');
        expect(await second({ ...onlyWood, end: silent })).toBe('wood');
        let killed = false;
        const onRun = (ran: string) => void (killed = ran === 'wood');
        expect(await second({ tries: wood, onRun, over: { killed: () => killed } })).toBe('wood');
        expect(await second({ tries: wood, over: { stops: [{ kind: 'ticks', ticks: 100 }] } })).toBe('wood');
    });

    describe('that went down without a word in the same leg', () => {
        const four = [WOOD, AGILITY, THIEF, leg('mine', 'Mining')];
        /** Goes down as it plays `wood`, after so many ticks of it, with a gain at one of them or none. */
        const down = async (p: ReturnType<typeof processes>, ticks = 50, setup: Setup = {}, gainAt = Infinity) => {
            const watch: Pick<GainWatch, 'last' | 'waiting'> = { last: null, waiting: false };
            const book = p.book(watch);
            const ran: string[] = [];
            const onRun = (name: string) => {
                ran.push(name);
                if (name !== 'wood') return;
                const from = 100 + 50 * (ran.length - 1);
                for (let t = 50; t <= ticks; t += 50) {
                    if (t === gainAt) watch.last = { gain: 'xp', what: '+1' };
                    book.seen(from + t);
                }
                throw new Error('down');
            };
            const over = { ...setup.over, goOn: { restocks: book } };
            await expect(p.start(four, { ...setup, onRun, over })).rejects.toThrow('down');
            return ran;
        };

        test('three times soon after it began: it goes last, is tried again there each time, and is never refused', async () => {
            const p = processes();
            for (let i = 0; i < 3; i++) expect(await down(p)).toEqual(['wood']);
            for (let i = 0; i < 3; i++) expect(await down(p)).toEqual(['agility', 'thief', 'mine', 'wood']);
            const { ran, result, records } = await p.start(four);
            expect(ran).toEqual(['agility', 'thief', 'mine', 'wood']);
            expect(result.stop.kind).toBe('complete');
            expect(records).toEqual({});
            // done, it has its place again
            expect((await p.start(four)).ran[0]).toBe('wood');
            p.clean();
        });

        test('a leg passed as met behind one that was left clears no count of the one that went down', async () => {
            const p = processes();
            const left = leg('mine', 'Mining', { deadEnds: ['short'], standIn: 'thief' });
            const legs = [left, AGILITY, WOOD, THIEF];
            const setup: Setup = {
                start: world(standing(3000, 3000, 9))
                    .skill('Agility', 10)
                    .build(),
                tries: { mine: fails },
                end: { ranOut: true, deadEnd: 'short' },
            };
            for (let i = 0; i < 3; i++) await crash(p, 'wood', setup, legs);
            expect((await p.start(legs, setup)).ran).toEqual(['thief', 'wood']);
            p.clean();
        });

        test('a line lost while the others are played changes nothing', async () => {
            const p = processes();
            for (let i = 0; i < 3; i++) await down(p);
            await p.start(four, {
                tries: { thief: fails },
                end: { status: 'stuck', reason: 'client stopped publishing ticks for 30s' },
            });
            expect((await p.start(four)).ran).toEqual(['thief', 'agility', 'mine', 'wood']);
            p.clean();
        });

        test('its retry comes after those of the legs put off, and its stand-in does not wait for it', async () => {
            const p = processes();
            for (let i = 0; i < 3; i++) await down(p);
            const legs = [{ ...WOOD, deadEnds: ['short'], standIn: 'thief' }, AGILITY, THIEF, leg('mine', 'Mining')];
            const { ran } = await p.start(legs, {
                tries: { agility: ['fails', 'done'] },
                over: { plan: thiefNeedsWood },
            });
            expect(ran).toEqual(['agility', 'mine', 'agility', 'thief', 'wood']);
            p.clean();
        });

        test('two of them take turns behind the others, so one that is sound by now gets done', async () => {
            const p = processes();
            const legs = [AGILITY, WOOD, THIEF];
            for (const bad of ['agility', 'wood']) for (let i = 0; i < 3; i++) await crash(p, bad, {}, legs);
            await crash(p, 'agility', {}, legs);
            // the one that crashed less often comes first
            const ran: string[] = [];
            const onRun = (name: string) => {
                ran.push(name);
                if (name === 'agility') throw new Error('down');
            };
            await expect(p.start(legs, { onRun })).rejects.toThrow('down');
            expect(ran).toEqual(['thief', 'wood', 'agility']);
            p.clean();
        });

        test('a stand-in that went down so often is tried again too, though the leg it does the rest of is put off', async () => {
            const p = processes();
            const legs = [{ ...WOOD, deadEnds: ['short'], standIn: 'thief' }, AGILITY, THIEF];
            const setup: Setup = { tries: { wood: ['fails', 'fails', 'fails'] }, over: { plan: thiefNeedsWood } };
            for (let i = 0; i < 3; i++) await crash(p, 'thief', setup, legs);
            expect((await p.start(legs, setup)).ran).toContain('thief');
            p.clean();
        });

        test('one well under way starts the count again', async () => {
            const p = processes();
            for (const ticks of [50, 50, 1_100, 50, 50]) expect(await down(p, ticks, {}, 1_050)).toEqual(['wood']);
            expect((await p.start(four)).ran[0]).toBe('wood');
            p.clean();
        });

        test('three times after hours without a gain but on its way: it goes last; with one later it keeps its place', async () => {
            for (const gainAt of [Infinity, 200, 1_000, 1_100, 15_000]) {
                const p = processes();
                for (let i = 0; i < 3; i++) expect(await down(p, 20_000, {}, gainAt)).toEqual(['wood']);
                expect((await p.start(four)).ran[0]).toBe(gainAt > 1_000 && gainAt < Infinity ? 'wood' : 'agility');
                p.clean();
            }
        });

        test('a client that goes each time counts as a crash does', async () => {
            const p = processes();
            const end: Partial<PlanResult> = { status: 'stuck', reason: 'client stopped publishing ticks for 30s' };
            const start = () => p.start(four, { tries: { wood: fails }, end });
            for (let i = 0; i < 3; i++) expect((await start()).ran).toEqual(['wood']);
            for (let i = 0; i < 2; i++) expect((await start()).ran).toEqual(['agility', 'thief', 'mine', 'wood']);
            p.clean();
        });

        test('kills and new logins never count, nor does a changed plan carry the count on', async () => {
            const p = processes();
            const relog = { status: 'stuck', code: 'no-gain', reason: 'no gain for 3000 ticks' } as Partial<PlanResult>;
            for (let i = 0; i < 4; i++)
                expect((await p.start(four, { tries: { wood: fails }, end: relog, records: {} })).ran[0]).toBe('wood');
            for (let i = 0; i < 4; i++) {
                const book = p.book();
                const onRun = () => {
                    // the signal comes before the end
                    book.said();
                    throw new Error('down');
                };
                await expect(p.start(four, { onRun, over: { goOn: { restocks: book } } })).rejects.toThrow('down');
            }
            expect(await down(p)).toEqual(['wood']);
            await down(p);
            await down(p);
            const changed = { over: { fingerprintOf: () => 'new' } };
            for (let i = 0; i < 3; i++) expect(await down(p, 50, changed)).toEqual(['wood']);
            expect((await down(p, 50, changed)).at(-1)).toBe('wood');
            expect((await p.start(four, { over: { from: 'wood' } })).ran[0]).toBe('wood');
            p.clean();
        });

        test('one that came back for its shelf goes last too', async () => {
            const p = processes();
            p.book().wait('wood', { leg: 'wood', lacks: [lack], bought: {} });
            for (let i = 0; i < 3; i++) expect(await down(p)).toEqual(['wood']);
            expect((await down(p)).at(-1)).toBe('wood');
            expect((await p.start(four)).ran[0]).toBe('agility');
            p.clean();
        });
    });

    test('a wait for a shelf that is over hides it not', async () => {
        const p = processes();
        await crash(p, 'wood', { tries: { mine: fails } });
        p.book().wait('agility', { leg: 'agility', lacks: [lack], bought: {} });
        const start = world(standing(3000, 3000, 9))
            .skill('Agility', 10)
            .build();
        expect((await p.start(LEGS, { start })).ran[0]).toBe('wood');
        p.clean();
    });

    test('one ended for a new login is gone on with', async () => {
        const p = processes();
        const first = await p.start(LEGS, {
            tries: { mine: fails, agility: fails },
            start: world(standing(3000, 3000, 9))
                .skill('Mining', 10)
                .build(),
            end: { status: 'stuck', code: 'no-gain', reason: 'no gain for 3000 ticks' } as Partial<PlanResult>,
        });
        expect(first.result.stop).toMatchObject({ kind: 'relog', leg: 'agility' });
        expect((await p.start(LEGS)).ran[0]).toBe('agility');
        p.clean();
    });

    test('a death since leaves the leg its turn behind those that get back what was lost', async () => {
        const p = processes();
        const setup = { tries: { mine: fails } };
        const first = async (x: number, y: number, pack: number) => {
            await crash(p, 'wood', setup);
            return (await p.start(LEGS, { start: standing(x, y, pack) })).ran[0];
        };
        expect(await first(3221, 3219, 3)).toBe('mine');
        // at work in Lumbridge, its pack with it
        expect(await first(3221, 3219, 9)).toBe('wood');
        expect(await first(2855, 3366, 3)).toBe('wood');
        p.clean();
    });

    test('--from, a leg met or left out, and one refused by the ledger stand above it', async () => {
        const p = processes();
        await crash(p, 'wood', { tries: { mine: fails } });
        expect((await p.start(LEGS, { over: { from: 'agility' } })).ran[0]).toBe('agility');
        await crash(p, 'wood', { tries: { mine: fails } });
        const start = world(standing(3000, 3000, 9))
            .skill('Woodcutting', 10)
            .build();
        expect((await p.start(LEGS, { start })).ran[0]).toBe('mine');
        const refused = { leg: 'wood', phase: 'p', reason: 'r', count: 2, planFingerprint: 'same', lastRunId: null };
        await crash(p, 'wood', { tries: { mine: fails } });
        const next = await p.start(LEGS, { records: { wood: refused } });
        // its one more try comes when a leg has been done
        expect(next.ran).toEqual(['mine', 'agility', 'thief', 'wood']);
        p.clean();
    });
});

/** The thief's plan asks for the levels the other trains. */
const thiefNeedsAgility = (spec: LegSpec) =>
    planOf(spec.plan!, spec.name === 'thief' ? { requires: { able: level('Agility', 10) } } : {});

describe('a leg another stands in for after its dead end', () => {
    const STOOD: Leg = leg('agility', 'Agility', { deadEnds: ['short'], standIn: 'thief' });
    const deadEnd: Partial<PlanResult> = { ranOut: true, deadEnd: 'short' };
    const passed: Setup = { tries: { agility: ['fails'], thief: ['fails'] }, end: deadEnd };

    test('is not played again whatever leg is done since, until that one has reached its goal', async () => {
        const p = processes();
        const legs = [STOOD, WOOD, THIEF];
        expect((await p.start(legs, passed)).ran).toEqual(['agility', 'wood', 'thief']);
        for (let i = 0; i < 3; i++) expect((await p.start(legs, passed)).ran).toEqual(['wood', 'thief']);
        expect((await p.start(legs, { ...passed, over: { fingerprintOf: () => 'new' } })).ran).toContain('agility');
        expect((await p.start(legs, { ...passed, over: { from: 'agility' } })).ran).toContain('agility');
        const start = world().tick(1).skill('Agility', 1).skill('Woodcutting', 1).skill('Thieving', 10).build();
        expect((await p.start(legs, { ...passed, start })).ran).toContain('agility');
        p.clean();
        // a part of the route without the stand-in: the next leg done lets it come again
        const part = processes();
        await part.start([STOOD, WOOD], passed);
        expect((await part.start([STOOD, WOOD], passed)).ran).toContain('agility');
        part.clean();
    });

    test('put off, it has its retry first; then the stand-in waits for it no more', async () => {
        const legs = [STOOD, WOOD, THIEF];
        const { ran, result } = await play(legs, { tries: { agility: ['fails'] }, over: { plan: thiefNeedsAgility } });
        expect(ran).toEqual(['agility', 'wood', 'agility', 'thief']);
        expect(result.putOff).toMatchObject([{ leg: 'agility', tries: 2 }]);
        const { standIn: _, ...alone } = STOOD;
        const without = await play([alone, WOOD, THIEF], {
            tries: { agility: ['fails'] },
            over: { plan: thiefNeedsAgility },
        });
        expect(without.ran).toEqual(['agility', 'wood', 'agility']);
        expect(without.result.waiting).toMatchObject([{ leg: 'thief', for: 'agility' }]);
        const instead = await play([alone, WOOD, { ...THIEF, insteadOf: 'agility' }], {
            tries: { agility: ['fails'] },
            over: { plan: thiefNeedsAgility },
        });
        expect(instead.ran.at(-1)).toBe('thief');
    });
});

describe('a leg that finds no way from where the bot stands', () => {
    const ISLAND = world()
        .tick(100)
        .player({ at: { x: 2855, z: 3366 } })
        .skill('Agility', 1)
        .skill('Woodcutting', 1)
        .skill('Thieving', 1)
        .skill('Mining', 1)
        .build();
    const noPath =
        "to-canifis failed 3 times in a row: walk: can't travel to (3510,3480): No path to (3510, 3480) from (2855, 3366): unreachable";
    const nowhere = { reason: noPath, code: 'repeat-fail' } as Partial<PlanResult>;
    const fails: Try[] = ['fails'];
    const four = [AGILITY, WOOD, THIEF, leg('mine', 'Mining')];
    const tries = { agility: fails, wood: fails, thief: fails };

    test('is no failure: none is refused for it, however often, and the fourth is come to', async () => {
        for (const reason of [
            noPath,
            `bank: preflight: ${NO_BANK_REACHED}`,
            'walk: No connector from level 0 (2855, 9740) to (3222, 3218)',
        ]) {
            const records: Record<string, LegFailure> = {};
            for (let i = 0; i < 3; i++) {
                const r = await play(four, { tries, end: { ...nowhere, reason }, start: ISLAND, records });
                // once mine is done each has one more look, and that is all
                expect(r.ran).toEqual(['agility', 'wood', 'thief', 'mine', 'agility', 'wood', 'thief']);
                expect(r.result.stop).toMatchObject({ kind: 'put-off', leg: 'agility' });
                expect(r.result.stop.code).not.toBe('failed-in-a-row');
            }
            expect(records).toEqual({});
        }
    });

    test('nor does it leave a refusal for a time, of a shelf or for want of a gain, or ask for a new login', async () => {
        for (const more of [soldOut, { code: 'no-gain' }] as Partial<PlanResult>[]) {
            const r = await play(four, { tries, end: { ...nowhere, ...more }, start: ISLAND });
            expect(r.ran).toEqual(['agility', 'wood', 'thief', 'mine', 'agility', 'wood', 'thief']);
            expect(r.result.stop.kind).toBe('put-off');
            expect(r.records).toEqual({});
        }
    });

    test('one that took long over it is none: it would be asked again in every process, and none of them pause', async () => {
        let tick = 100;
        const after = async (ticks: number) => {
            const over = { readState: () => ({ ...ISLAND, tick }) };
            const { records } = await play(four, { tries, end: nowhere, onRun: () => void (tick += ticks), over });
            return records.agility?.count;
        };
        expect(await after(100)).toBeUndefined();
        expect(await after(101)).toBe(1);
    });

    test('a destination that is itself blocked is a wrong target, and the leg has failed as any', async () => {
        const reason =
            "walk: can't travel to (3222,3217): No path to (3222, 3217) from (3225, 3218): destination tile is blocked";
        const r = await play(four, { tries, end: { ...nowhere, reason }, start: ISLAND });
        expect(r.ran).toEqual(['agility', 'wood', 'thief']);
        expect(r.result.stop.code).toBe('failed-in-a-row');
        expect(r.records.agility).toMatchObject({ count: 1 });
    });

    test('nor in a prep', async () => {
        const prep = [{ name: 'bank', plan: 'bank', until: () => false }];
        const legs = [AGILITY, WOOD, THIEF].map(l => ({ ...l, prep })).concat(MINE_NO_PREP);
        const end = { reason: `bank: preflight: ${NO_BANK_REACHED}`, code: 'preflight' } as Partial<PlanResult>;
        const r = await play(legs, { tries: { bank: fails }, end, start: ISLAND });
        expect(r.ran).toEqual(['bank', 'bank', 'bank', 'mine', 'bank', 'bank', 'bank']);
        expect(r.records).toEqual({});
    });
    const MINE_NO_PREP = [
        { ...leg('mine', 'Mining'), prep: [] as { name: string; plan: string; until: () => false }[] },
    ];

    test('with nothing else to play the route ends at once', async () => {
        const r = await play([AGILITY, WOOD], { tries, end: nowhere, start: ISLAND });
        expect(r.ran).toEqual(['agility', 'wood']);
        expect(r.result.stop.kind).toBe('put-off');
        expect(r.putOff.map(l => l.tries)).toEqual([0, 0]);
    });

    test('one that got anywhere, or did a phase of its own, has failed as any', async () => {
        const phases = [{ phase: 'to-bank', statuses: { done: 1 } }] as unknown as PlanResult['phases'];
        const did = await play(four, { tries, end: { ...nowhere, phases }, start: ISLAND });
        expect(did.ran).toEqual(['agility', 'wood', 'thief']);
        expect(did.records.agility).toMatchObject({ count: 1 });
        let moves = 0;
        const readState = () => ({
            ...ISLAND,
            tick: 100 + moves,
            player: { ...ISLAND.player!, worldX: 2855 + 20 * moves },
        });
        const went = await play(four, { tries, end: nowhere, onRun: () => void moves++, over: { readState } });
        expect(went.result.stop.code).toBe('failed-in-a-row');
        expect(went.records.agility).toMatchObject({ count: 1 });
    });

    test('a bank that must be read first and cannot be from there', async () => {
        const banked = four.map(l => ({
            ...l,
            until: (v: PlanView) => (v.bank('Rope') ?? 0) >= 1,
        }));
        const r = await play(banked, {
            start: ISLAND,
            over: {
                bank: null,
                bankUnread: `bank: preflight: ${NO_BANK_REACHED}`,
                openBank: async () => ({ unread: 'x' }) as never,
            },
        });
        expect(r.ran).toEqual([]);
        expect(r.putOff).toMatchObject([{ leg: 'agility', tries: 0 }]);
        expect(r.result.stop.code).not.toBe('failed-in-a-row');
    });
});

const quest = (id: string): Leg => ({ name: id.replace('_', '-'), plan: id, until: v => v.questDone(id) });

/** A status lost once `after` answers have come. */
const lostAfter = (after: number) => {
    let asked = 0;
    const waits: (number | undefined)[] = [];
    const ironman = {
        ask: () => void asked++,
        lost: async (waitMs?: number) => {
            waits.push(waitMs);
            return asked > after ? 'the account is no Iron Man any more: ground_pickup' : null;
        },
        atRisk: () => null as string | null,
        legStarts: () => {},
        unanswered: () => false,
        notLive: async () => null as string | null,
    };
    return { ironman, asked: () => asked, waits };
};

describe("runRoute and the account's Iron Man status", () => {
    test('lost at the start: no leg is run', async () => {
        const { result, ran } = await play([WOOD, THIEF], { over: { ironman: lostAfter(0).ironman } });
        expect(result).toMatchObject({ status: 'failed', stop: { kind: 'ironman-lost', code: 'ironman-lost' } });
        expect(ran).toEqual([]);
    });

    test('lost in a leg: the next is not started, with --go-on as without', async () => {
        for (const goOn of [undefined, {}]) {
            const { result, ran, putOff } = await play([WOOD, THIEF, AGILITY], {
                over: { ironman: lostAfter(1).ironman, goOn },
            });
            expect(result.stop).toMatchObject({ kind: 'ironman-lost', leg: 'thief' });
            expect(result.stop.reason).toContain('ground_pickup');
            expect(ran).toEqual(['wood']);
            expect(putOff).toEqual([]);
        }
    });

    test('lost in the last leg: the route is not complete', async () => {
        const { result } = await play([WOOD], { over: { ironman: lostAfter(1).ironman } });
        expect(result.stop.kind).toBe('ironman-lost');
    });

    test('a purchase in a leg could cost it: a stop of its own, for good, with --go-on as without', async () => {
        for (const goOn of [undefined, {}]) {
            const { ironman } = lostAfter(Infinity);
            let legs = 0;
            const { result, ran, putOff } = await play([WOOD, THIEF], {
                over: { ironman: { ...ironman, atRisk: () => (legs++ ? 'not one Law rune bought' : null) }, goOn },
            });
            expect(result).toMatchObject({ status: 'failed', stop: { kind: 'ironman-at-risk', leg: 'thief' } });
            expect(ran).toEqual(['wood', 'thief']);
            expect(putOff).toEqual([]);
        }
    });

    test('a server that did not say what was saved: the leg is put off and tried again, and never refused for it', async () => {
        /** Silent through the first `times` tries at thieving. */
        const silentFor = (times: number) => {
            let tries = 0;
            let on = false;
            const ironman = {
                ...lostAfter(Infinity).ironman,
                legStarts: () => void (on = false),
                unanswered: () => on,
            };
            return { ironman, runs: () => (on = tries++ < times) };
        };
        const silent = async (times: number, more: Setup = {}, legs = [WOOD, THIEF, AGILITY]) => {
            const w = silentFor(times);
            const tries = { thief: [...Array.from({ length: times }, () => 'fails' as const), 'done' as const] };
            const state = { runs: 0 };
            const source = (spec: LegSpec) => {
                if (spec.name === 'thief') state.runs++;
                return '';
            };
            return play(legs, {
                tries,
                ...more,
                onRun: name => name === 'thief' && w.runs(),
                over: { ironman: w.ironman, fingerprintOf: source },
            });
        };
        const once = await silent(1);
        expect(once.ran).toEqual(['wood', 'thief', 'agility', 'thief']);
        expect(once.result.stop.kind).toBe('complete');
        // silent on: the rest is played, and the end says why
        const on = await silent(9);
        expect(on.ran).toEqual(['wood', 'thief', 'agility', 'thief']);
        expect(on.result.stop).toMatchObject({ kind: 'put-off', leg: 'thief', code: STATUS_IN_DOUBT_CODE });
        expect(on.records).toEqual({});
        // nor is it a repeat after many starts, and once the server is back the leg is played
        for (let i = 0; i < 6; i++) await silent(9, { records: on.records }, [THIEF]);
        expect(on.records).toEqual({});
        expect((await silent(0, { records: on.records }, [THIEF])).result.stop.kind).toBe('complete');
        // three such legs in a row say nothing of the bot
        const all = await play([WOOD, THIEF, AGILITY, leg('mine', 'Mining')], {
            tries: { wood: ['fails'], thief: ['fails'], agility: ['fails'] },
            over: { ironman: { ...lostAfter(Infinity).ironman, unanswered: () => true } },
        });
        expect(all.ran).toContain('mine');
    });

    test('a server that never answers from the live world: nothing is run', async () => {
        const ironman = { ...lostAfter(Infinity).ironman, notLive: async () => 'from its database only' };
        const { result, ran } = await play([WOOD], { over: { ironman } });
        expect(result).toMatchObject({ status: 'failed', stop: { kind: 'ironman-not-live' } });
        expect(ran).toEqual([]);
    });

    test('kept: asked for once at the start and once a leg, and the route completes', async () => {
        const kept = lostAfter(Infinity);
        const { result } = await play([WOOD, THIEF], { over: { ironman: kept.ironman } });
        expect(result.stop.kind).toBe('complete');
        expect(kept.asked()).toBe(3);
    });
});

describe("runRoute and the server's XP rate", () => {
    const WRONG = 'the server pays Woodcutting XP at about 10x';

    test('found wrong in a leg: the route ends there for good, the leg done or not, with --go-on as without', async () => {
        for (const goOn of [undefined, {}]) {
            const { result, ran, putOff } = await play([WOOD, THIEF], {
                over: { xpRate: { wrong: () => WRONG }, goOn },
            });
            expect(result).toMatchObject({ status: 'failed', stop: { kind: 'xp-rate', leg: 'wood', reason: WRONG } });
            expect(ran).toEqual(['wood']);
            expect(putOff).toEqual([]);
        }
    });

    test('a leg is given it as a stop, asked as it runs', () => {
        let why: string | null = null;
        const stops = [{ kind: 'halt' as const, why: () => why }];
        const s = world().build();
        expect(checkStops(stops, s, {}, 0, 0)).toBeNull();
        why = WRONG;
        expect(checkStops(stops, s, {}, 0, 0)).toBe(WRONG);
        // as a recording has it
        expect(checkStops([{ kind: 'halt' }], s, {}, 0, 0)).toBeNull();
    });

    test('right or not known yet: the route completes', async () => {
        const { result } = await play([WOOD, THIEF], { over: { xpRate: { wrong: () => null } } });
        expect(result.stop.kind).toBe('complete');
    });
});

const shelfDone = (v: PlanView) => v.held('Vial') + (v.bank('Vial') ?? 0) >= 5 && v.bank('Bronze axe')! > 0;
describe('a blocked leg holds back what is not there', () => {
    const shop = { name: 'shop', plan: 'shop', until: shelfDone, coins: 50 };
    const mine = leg('mine', 'Mining');
    const held = (vials: number, more: Partial<PlanDef> = {}) =>
        waitsFor(mine, shop, minePlan(more), {
            view: routeView(world().inv('Vial', vials, { id: 229 }).build(), new Map([['Bronze axe', 1]])),
            coins: true,
            spares: true,
        });

    test('an item is there once the blocked leg has no more of it to give', () => {
        expect(held(4)).toBe('item Vial');
        expect(held(5)).toBeNull();
    });
    test('or once the leg has the count each of its lists asks for', () => {
        expect(held(2, { needs: [{ item: 'Vial', count: 2 }] })).toBeNull();
        expect(held(1, { needs: [{ item: 'Vial', count: 2 }] })).toBe('item Vial');
        expect(held(2, { needs: [{ item: 'Vial', count: 2 }], bankNeeds: [{ item: 'Vial', count: 3 }] })).toBe(
            'item Vial',
        );
    });
    test('with the bank unseen it waits, whatever the pack holds', () => {
        const unseen = routeView(world().inv('Vial', 9, { id: 229 }).build(), null);
        expect(waitsFor(mine, shop, minePlan({}), { view: unseen, coins: true, spares: true })).toBe('item Vial');
    });
    test('coins: one that states no amount holds back whoever shops, one that does whoever would take it', () => {
        const shops = { plan: (s: LegSpec) => planOf(s.plan!, { phases: [phase({ ...work, name: 'shop' }, {})] }) };
        const view = viewOf(world());
        const why = (coins: number | undefined, there: boolean) =>
            waitsFor(mine, { ...shop, coins }, shops, { view, coins: false, spares: there });
        expect(why(undefined, true)).toBe('Coins to spend');
        expect(why(50, true)).toBeNull();
        expect(why(50, false)).toBe('Coins to spend');
    });
    test('its coins are there beside those of the legs before it still to be done', () => {
        const legs = [{ ...WOOD, coins: 30 }, shop, { ...mine, coins: 20 }];
        const has = (coins: number, wood = 1) => {
            const w = world().skill('Woodcutting', wood).skill('Mining', 1).inv('Coins', coins, { id: 995 });
            return hasItsCoins(legs, legs[2]!, routeView(w.build(), new Map([['Coins', 5]])));
        };
        expect([has(94), has(95)]).toEqual([false, true]);
        expect([has(64, 10), has(65, 10)]).toEqual([false, true]);
    });
    test('an until that throws tells nothing', () => {
        const odd = { ...shop, until: (v: PlanView) => shelfDone(v) && v.state.player!.worldX > 0 };
        const view = routeView(
            { ...world().inv('Vial', 9, { id: 229 }).build(), player: null },
            new Map([['Rope', 1]]),
        );
        expect(waitsFor(mine, odd, minePlan({}), { view, coins: true, spares: true })).not.toBeNull();
    });

    test('the route reads it anew each time: a leg played on the way may have brought the item', async () => {
        const wants = { ...mine, coins: 0 };
        const legs = [{ ...shop, until: (v: PlanView) => v.inv('Vial') > 0 && v.inv('Bronze axe') > 0 }, WOOD, wants];
        const go = (vial: boolean) => {
            let state = world().tick(100).skill('Woodcutting', 1).skill('Mining', 1).build();
            const over: Partial<RouteDeps> = {
                bank: new Map([['Rope', 1]]),
                goOn: { source: s => (s.name === 'mine' ? "'Vial'" : '') },
                readState: () => state,
                runLeg: async lr => {
                    const w = world(state).tick(state.tick + 50);
                    const [skill, name] = lr.leg.name === 'wood' ? ['Woodcutting', 'wood'] : ['Mining', 'mine'];
                    if (lr.leg.name === 'shop') state = w.build();
                    else
                        state = (vial && name === 'wood' ? w.inv('Vial', 1, { id: 229 }) : w).skill(skill!, 10).build();
                    return { ...doneRun(name!), status: lr.leg.name === 'shop' ? 'failed' : 'done' };
                },
            };
            return play(legs, { over });
        };
        // the axe still wanting, the shop is not done
        expect((await go(true)).result).toMatchObject({ stop: { kind: 'put-off' }, putOff: [{ leg: 'shop' }] });
        expect((await go(true)).result.waiting).toBeUndefined();
        expect((await go(false)).result.waiting).toEqual([{ leg: 'mine', for: 'shop', why: 'item Vial' }]);
    });
});

const isMarked = (name: string) => (v: PlanView) => v.held(`${name} done`) > 0;
const twiceFailed = (): 'fails'[] => ['fails', 'fails'];

const buying = (name: string, coins: number, more: Partial<Leg> = {}): Leg => ({
    name,
    plan: name,
    until: isMarked(name),
    coins,
    // it goes with what it has
    prep: [{ name: 'leg-coins', plan: 'leg-coins', until: () => true }],
    ...more,
});

describe('a leg that earns, with a leg before it put off', () => {
    /** Its own goal is 5,000 coins. */
    const EARNS: Leg = { name: 'knights', plan: 'knights', until: v => v.inv('Coins') >= 5_000, refills: true };
    /** Of the grail's 60 and the kit's 1,000 it lacks some, with 900. */
    const LEGS = [buying('grail', 60), buying('kit', 1_000), EARNS, buying('bar', 200)];
    type Plays = Record<string, ('fails' | 'done' | 'cut')[]>;
    /** One process: each leg run, an earning one with the coins it had at its end. A leg takes its `coins`, done or not. */
    const go = async (
        legs: Leg[],
        coins: number,
        plays: Plays = {},
        p = processes(),
        more: Partial<RouteDeps> = {},
    ) => {
        let state = world(standing(3000, 3000, 9))
            .tick(100)
            .skill('Woodcutting', 1)
            .inv('Coins', coins, { id: 995 })
            .build();
        const ran: string[] = [];
        let killed = false;
        const have = () => state.inventory.find(i => i.name === 'Coins')?.count ?? 0;
        const runLeg: RouteDeps['runLeg'] = async lr => {
            const { name } = lr.leg;
            const how = plays[name]?.shift() ?? 'done';
            killed = how === 'cut';
            const earns = name === 'knights';
            const pays = legs.find(l => l.name === name)?.coins;
            const goal = Math.max(have(), Math.min(5_000, lr.purse.upTo ?? Infinity));
            const left = earns ? (how === 'done' ? goal : have()) : have() - (typeof pays === 'number' ? pays : 0);
            const rest = world({ ...state, inventory: state.inventory.filter(i => i.name !== 'Coins') });
            state = (how === 'done' && !earns ? rest.inv(`${name} done`, 1, { id: 1 }) : rest)
                .inv('Coins', left, { id: 995 })
                .tick(state.tick + 50)
                .build();
            ran.push(earns ? `${name} ${how === 'done' ? left : how}` : name);
            return { ...doneRun(name), status: how === 'done' ? 'done' : 'failed' };
        };
        const { result } = await play(legs, {
            over: {
                plan: spec => planOf(spec.plan!, { phases: [phase({ ...work, name: 'shop' }, {})] }),
                bank: new Map([['Rope', 1]]),
                goOn: { restocks: p.book() },
                readState: () => state,
                runLeg,
                runPrep: runLeg,
                killed: () => killed,
                ...more,
            },
        });
        return { ran, result, p };
    };

    test('earns what the next leg lacks beside what the put-off one holds, and then lets it go', async () => {
        const { ran, result } = await go(LEGS, 940, { grail: ['fails'] });
        // 1,000, the grail's 60 and 250 over; then its turn has come: its own goal
        expect(ran).toEqual(['grail', 'knights 1310', 'kit', 'knights 5000', 'bar', 'grail']);
        expect(result.stop.kind).toBe('complete');
        // told apart from one that ended short of its goal
        const rows = result.legs.filter(l => l.leg === 'knights');
        expect(rows.map(l => l.goalMet)).toEqual([undefined, true]);
    });
    test('with nothing put off it is played in its turn, to its own goal', async () => {
        const { ran, result } = await go(LEGS, 1_100);
        expect(ran).toEqual(['grail', 'kit', 'knights 5000', 'bar']);
        expect(result.warnings).toBeUndefined();
    });
    test('it earns once for a leg: one that spends the coins and fails sends it out no second time', async () => {
        const legs = [...LEGS.slice(0, 2), buying('axe', 1_500), ...LEGS.slice(2)];
        const { ran } = await go(legs, 940, { grail: twiceFailed(), kit: twiceFailed(), axe: twiceFailed() });
        expect(ran.filter(r => r.startsWith('knights'))).toEqual(['knights 1310', 'knights 2810', 'knights 5000']);
        for (const name of ['grail', 'kit', 'axe']) expect(ran.filter(r => r === name).length).toBeLessThan(3);
    });

    describe('that comes back after a try that brought no coins', () => {
        const AFTER = ['bar', 'grail', 'knights 1310', 'kit', 'knights 5000'];
        test('failed short of the sum: it earns that sum again, not its own goal', async () => {
            const { ran } = await go(LEGS, 940, { grail: twiceFailed(), knights: ['fails'] });
            expect(ran).toEqual(['grail', 'knights fails', ...AFTER]);
        });
        test('refused by the ledger, not a pick made', async () => {
            const refused = {
                leg: 'knights',
                phase: 'men',
                reason: 'stuck',
                count: 2,
                planFingerprint: 'same',
                lastRunId: null,
            };
            const { ran } = await go(LEGS, 940, { grail: twiceFailed() }, processes(), {
                failures: { records: { knights: refused }, set: () => {} },
                fingerprintOf: () => 'same',
            });
            expect(ran).toEqual(['grail', ...AFTER]);
        });
        test('failed again it is let go: no more tries than any leg', async () => {
            const { ran } = await go(LEGS, 940, {
                grail: twiceFailed(),
                knights: [...twiceFailed(), ...twiceFailed()],
            });
            expect(ran.filter(r => r === 'knights fails')).toHaveLength(2);
        });
    });
    test('the sum earned and the leg still not to be played, it is not earned for twice', async () => {
        // the kit's price goes up by 500 with each leg played: more than the margin
        const kit = buying('kit', 0, { coins: v => 1_000 + (v.state.tick - 150) * 10 });
        const { ran } = await go([LEGS[0]!, kit, EARNS, LEGS[3]!], 940, { grail: ['fails'] });
        expect(ran.filter(r => r.startsWith('knights'))).toEqual(['knights 1310', 'knights 5000']);
    });

    const cutAt = async (coins: number) => {
        const first = await go(LEGS, 940, { grail: ['fails'], knights: ['cut'] });
        expect(first.ran).toEqual(['grail', 'knights cut']);
        return (await go(LEGS, coins, {}, first.p)).ran;
    };
    describe('cut off', () => {
        test('short of it, it goes on to the same sum and no further', async () => {
            expect((await cutAt(1_200)).slice(0, 2)).toEqual(['knights 1310', 'grail']);
        });
        test('with it earned the choice is made afresh', async () => {
            expect(await cutAt(1_310)).toEqual(['grail', 'kit', 'knights 5000', 'bar']);
        });
        test('in its own turn it goes on first, to its own goal', async () => {
            const p = processes();
            p.book().playing('knights', '', 100);
            expect((await go(LEGS, 1_310, {}, p)).ran[0]).toBe('knights 5000');
        });
    });

    describe('that tops up what an earlier leg pays', () => {
        const tops: Leg = { ...EARNS, topsUp: 'yews' };
        const yews = leg('yews', 'Woodcutting', { until: isMarked('yews'), spends: 0 });
        /** It waits for the yews' Woodcutting, not for coins. */
        const bow: Leg = {
            name: 'bow',
            plan: 'bow',
            until: isMarked('bow'),
            spends: 0,
            requires: { wood: level('Woodcutting', 1) },
        };
        const legs = [yews, bow, tops, buying('bar', 200), buying('sword', 1_500)];

        test('stands aside for that one: a leg of small change goes, then the yews again, and the dear one last', async () => {
            const { ran } = await go(legs, 2_000, { yews: ['fails'] });
            expect(ran).toEqual(['yews', 'bar', 'yews', 'bow', 'knights 5000', 'sword']);
        });
        test('is played for its own goal once that one has had its tries, or nothing else can be played', async () => {
            const { ran } = await go(legs, 2_000, { yews: ['fails', 'fails'] });
            expect(ran).toEqual(['yews', 'bar', 'yews', 'knights 5000', 'sword']);
            const alone = await go([yews, bow, tops], 2_000, { yews: ['fails'] });
            expect(alone.ran).toEqual(['yews', 'knights 5000', 'yews', 'bow']);
        });
    });
});

const baited = (v: PlanView) => v.level('Fishing') >= 20 || v.inv('Rope') > 0;
const runner = (v: PlanView) => v.inv('Rope') > 0 || v.level('Agility') >= 99;
const errand = (name: string): Leg => ({ name, plan: name, until: v => v.inv('Rope') > 0 });
const bow = (re: RegExp): Leg => ({ name: 'bow', plan: 'bow', until: v => v.bank(re)! > 0 });
const ropeOrEadgar = (v: PlanView) => v.inv('Rope') > 0 || v.questDone('eadgar');
const owning = (n: number) => ({
    view: { ...viewOf(world()), held: () => n, bank: () => 0 },
    coins: true,
    spares: true,
});
const errandTo = (until: Leg['until']): Leg => ({ name: 'errand', plan: 'errand', until });

describe('waitsFor', () => {
    const plans: Record<string, Partial<PlanDef>> = {};
    const text: Record<string, string> = {};
    const from = {
        plan: (s: { name: string }) => planOf(s.name, plans[s.name]),
        source: (s: { name: string }) => text[s.name],
    };
    const why = (later: Leg, blocked: Leg) => waitsFor(later, blocked, from);

    test('quests: what one asks for, by the table and not by what its plan says', () => {
        expect(why(quest('grail'), quest('arthur'))).toBe('quest arthur');
        expect(why(quest('elemental_workshop'), quest('squire'))).toBe('Smithing levels');
        expect(why(quest('waterfall'), quest('druid'))).toBeNull();
        expect(why(quest('waterfall'), quest('dragon'))).toBe('what dragon gives is not known');
        expect(why(quest('dragon'), quest('druid'))).toBe('what quest dragon asks for is not known');
    });

    test('combat levels hold up the legs that fight', () => {
        const melee = leg('melee', 'Attack');
        expect(why(WOOD, melee)).toBeNull();
        expect(why(leg('slayer', 'Slayer'), melee)).toBe('Attack levels');
        const kit: Leg = { name: 'kit', plan: 'kit', until: v => v.inv('Rope') > 0 };
        expect(why(kit, melee)).toBeNull();
        const fights = {
            plan: (spec: LegSpec) => planOf(spec.plan!, { phases: [phase({ ...work, name: 'combat' }, {})] }),
        };
        expect(waitsFor(kit, melee, fights)).toBe('Attack levels');
    });

    test('a level is given by a leg that trains it: by the goal and tasks of its plan, or as it states', () => {
        const fetch: Leg = { name: 'errand', plan: 'errand', until: baited };
        const angler = leg('angler', 'Fishing');
        const goal = { until: (v: PlanView) => v.level('Fishing') >= 20 };
        const fishes = { phases: [phase({ ...work, name: 'fishing' }, {})] };
        const shops = { phases: [phase({ ...work, name: 'shop' }, {})] };
        const given = (plan: Partial<PlanDef>, more: Partial<Leg> = {}) => {
            plans['errand'] = plan;
            return why(angler, { ...fetch, ...more });
        };
        expect(given({ ...goal, ...fishes })).toBe('Fishing levels');
        // the leg's until alone, the goal of a plan that only shops, a task that only gets the bait
        expect(given(fishes)).toBeNull();
        expect(given({ ...goal, ...shops })).toBeNull();
        expect(given(shops, { trains: ['Fishing'] })).toBe('Fishing levels');
        expect(given({ ...goal, ...fishes }, { trains: [] })).toBeNull();
        delete plans['errand'];
    });

    test('a quest is given by the leg that cannot end without it, if its plan is there for it', () => {
        const after = quest('elemental_workshop');
        expect(
            why(
                after,
                errandTo(v => v.questDone('squire') && v.inv('Rope') > 0),
            ),
        ).toBe('Smithing levels');
        const either = errandTo(v => v.inv('Rope') > 0 || v.quest('squire') !== 'none');
        expect(why(after, either)).toBeNull();
        // it reads what the probe does not hold: counted as given
        const odd = errandTo(v => v.questDone('squire') || v.state.player!.worldX > 0);
        expect(why(after, odd)).toBe('Smithing levels');
        const waits = errandTo(v => v.questDone('squire') && v.inv('Rope') === 0);
        expect(why(after, waits)).toBe('Smithing levels');
        plans['errand'] = { until: v => v.inv('Rope') === 0 };
        expect(why(after, waits)).toBeNull();
        plans['errand'] = { until: v => v.questDone('squire') };
        expect(why(after, waits)).toBe('Smithing levels');
        delete plans['errand'];
        expect(why(after, { ...waits, task: work })).toBeNull();
    });

    test('Magic is asked for by a gate on it or a step that is a cast, not by a name with the word in it', () => {
        const spells = leg('spells', 'Magic');
        const kit = (plan: Partial<PlanDef>) => {
            plans['kit'] = plan;
            return why({ name: 'kit', plan: 'kit', until: v => v.inv('Rope') > 0 }, spells);
        };
        text['kit'] = "npc: 'Magic Store owner'";
        expect(kit({})).toBeNull();
        expect(kit({ phases: [phase({ ...work, name: 'teleport' }, {})] })).toBe('Magic levels');
        expect(kit({ requires: { 'Magic 55': level('Magic', 55) } })).toBe('Magic levels');
        delete text['kit'];
        delete plans['kit'];
    });

    test('a fight waits for the levels a leg trains, not for what a quest adds nor when it only flees', () => {
        plans['fight'] = { phases: [phase({ ...work, name: 'combat' }, {})] };
        plans['walk'] = { phases: [phase({ ...work, name: 'travel' }, { flee: true } as never)] };
        expect(why(errand('fight'), leg('melee', 'Attack'))).toBe('Attack levels');
        expect(why(errand('walk'), leg('melee', 'Attack'))).toBeNull();
        expect(why(errand('fight'), quest('priestperil'))).toBeNull();
        // the food it eats on the way still counts
        expect(why(errand('walk'), leg('fish', 'Fishing'))).toBe('food');
        delete plans['fight'];
        delete plans['walk'];
    });

    test('a level in the goal of the waiting leg counts only if it trains it', () => {
        const later: Leg = { name: 'later', plan: 'later', until: runner };
        expect(why(later, AGILITY)).toBeNull();
        expect(why({ ...later, trains: ['Agility'] }, AGILITY)).toBe('Agility levels');
    });

    test('an item only the until of an errand names is not what it brings, and one it cannot end without is', () => {
        const fetch = errandTo(v => v.inv('Rope') > 0 || v.inv('Diary') > 0);
        plans['errand'] = { until: v => v.inv('Rope') > 0 };
        plans['wood'] = { needs: [{ item: 'Diary' }] };
        expect(why(WOOD, fetch)).toBeNull();
        expect(
            why(
                WOOD,
                errandTo(v => v.inv('Rope') > 0 && v.inv('Diary') > 0),
            ),
        ).toBe('item Diary');
        plans['wood'] = { needs: [{ item: 'Rope' }] };
        expect(why(WOOD, fetch)).toBe('item Rope');
        delete plans['errand'];
        delete plans['wood'];
    });

    test('an errand that ends in other ways too has delivered what is owned', () => {
        const fetch = errandTo(v => v.held('Rope') > 0 || v.level('Mining') >= 99);
        text['wood'] = "'Rope'";
        expect(waitsFor(WOOD, fetch, from, owning(0))).toBe('item Rope');
        expect(waitsFor(WOOD, fetch, from, owning(1))).toBeNull();
        delete text['wood'];
    });

    test('an errand waits for no quest that only says it is wanted no more', () => {
        expect(why(errandTo(ropeOrEadgar), quest('troll'))).toBeNull();
        expect(why(quest('eadgar'), quest('troll'))).toBe('quest troll');
        // nor for the quest itself, when only its plan's goal says so
        plans['errand'] = { until: ropeOrEadgar };
        expect(
            why(
                errandTo(v => v.inv('Rope') > 0),
                quest('eadgar'),
            ),
        ).toBeNull();
        delete plans['errand'];
    });

    test('what a leg does without, and one whose goods only save ticks, hold nothing back', () => {
        plans['wood'] = { needs: [{ item: 'Rope' }], requires: { agile: level('Agility', 5) } };
        const rope: Leg = { name: 'rope', plan: 'rope', until: v => v.bank('Rope')! > 0 };
        expect(why(WOOD, rope)).toBe('item Rope');
        expect(why({ ...WOOD, doesWithout: ['Rope'] }, rope)).toBeNull();
        expect(why({ ...WOOD, doesWithout: ['Agility'] }, AGILITY)).toBeNull();
        expect(why(WOOD, { ...rope, onlySaves: true })).toBeNull();
        delete plans['wood'];
    });

    test('a pattern that is one whole name is compared as that name', () => {
        plans['wood'] = { needs: [{ item: /^(Trout|Salmon)$/ }] };
        expect(why(WOOD, bow(/^magic shortbow$/i))).toBeNull();
        expect(why(WOOD, bow(/bow/i))).not.toBeNull();
        delete plans['wood'];
    });

    test('what training leaves behind counts: the food of the fishing, the ore of the mining', () => {
        const fish = leg('fish', 'Fishing');
        expect(why(quest('waterfall'), fish)).toBe('food');
        expect(why(WOOD, fish)).toBeNull();
        plans['smith'] = { bankNeeds: [{ item: 'Iron ore', count: 5 }] };
        expect(why(leg('smith', 'Smithing'), leg('mine', 'Mining'))).toBe('item Iron ore');
    });

    test('a name in the plan counts wherever it stands, but not in a comment', () => {
        const rope: Leg = { name: 'rope', plan: 'rope', until: v => v.bank('Rope')! > 0 };
        text['wood'] = "const kit = ['Rope'];";
        expect(why(WOOD, rope)).toBe('item Rope');
        text['wood'] = '// no Rope needed';
        expect(why(WOOD, rope)).toBeNull();
        text['wood'] = "trains('Agility')";
        expect(why(WOOD, AGILITY)).toBe('Agility levels');
        delete text['wood'];
    });

    test('two legs on one stock keep their order, and a leg that alchs leaves coins', () => {
        for (const name of ['a', 'b']) plans[name] = { phases: [phase({ ...work, name: 'shop' }, {})] };
        const buys = (name: string, skill: string): Leg => ({ ...leg(name, skill) });
        expect(why(buys('a', 'Thieving'), buys('b', 'Fletching'))).toBe('Coins to spend');
        plans['c'] = plans['d'] = { needs: [{ item: 'Law rune', count: 1 }] };
        const casts = (name: string, skill: string): Leg => leg(name, skill);
        expect(why(casts('c', 'Thieving'), casts('d', 'Woodcutting'))).toBe('Law rune to spend');
        expect(why(buys('a', 'Thieving'), leg('magic-smithing-99', 'Fletching'))).toBe('Coins to spend');
    });

    test("a prep's needs are its leg's, and a leg that says nothing of what it gives holds all up", () => {
        plans['prep'] = { requires: { agile: level('Agility', 5) } };
        expect(why({ ...WOOD, prep: [{ name: 'prep', plan: 'prep', until: () => false }] }, AGILITY)).toBe(
            'Agility levels',
        );
        expect(why(WOOD, { name: 'walk', plan: 'walk', until: v => v.x > 3 })).toBe('what walk gives is not known');
    });
});
