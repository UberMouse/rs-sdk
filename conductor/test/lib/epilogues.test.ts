// The end of a live run (lib/live-run/epilogue.ts): on which state it is judged.
import { describe, expect, spyOn, test } from 'bun:test';
import type { BotSDK } from '../../../sdk/index';
import type { BotWorldState } from '../../../sdk/types';
import { prayerIndex, PRAYERS } from '../../actions/prayer';
import { KILL_EPILOGUE_TICKS } from '../../lib/epilogue';
import { EPILOGUE_SILENT_MS, FRESH_STATE_MS, WALL_SETTLE_MS } from '../../lib/leaving';
import { Epilogues } from '../../lib/live-run/epilogue';
import { DISCONNECT_GRACE_MS } from '../../lib/live-run/kill';
import type { RunSession } from '../../lib/live-run/session';
import type { RouteResult } from '../../lib/route-result';
import type { TaskResult } from '../../lib/task';
import { STOP_GRACE_MS } from '../../lib/supervise';
import { world } from '../world';

const calm = (tick: number) => world().player({ hp: 44, maxHp: 72 }).tick(tick);
const struck = (tick: number) =>
    calm(tick).player({ hp: 40, inCombat: true, lastDamageTick: tick }).npcBeside('Ogre', { attacking: true });

/** A run at its end, on a gateway whose clock is `skew` ms ahead of this process's. */
function runEnd(skew = 0, tickMs?: number) {
    const listeners = new Set<(s: BotWorldState) => void>();
    let state: BotWorldState | null = null;
    let at = 0;
    const sdk = {
        getState: () => state,
        getStateReceivedAt: () => at,
        getConnectionState: () => 'connected',
        sendTogglePrayer: (i: number) => {
            clicked.push(i);
            return Promise.resolve({ success: true, message: '' });
        },
        onConnectionStateChange: () => () => {},
        onStateUpdate: (l: (s: BotWorldState) => void) => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
    };
    const lines: string[] = [];
    const clicked: number[] = [];
    const session = {
        bot: 'test',
        startTick: 0,
        ending: false,
        ...(tickMs && { tickRate: { get: () => ({ tickMs }) } }),
        resultLine: {},
        print: (l: string) => lines.push(l),
    };
    // Only what the end of a run reads of the two is faked.
    const epilogues = new Epilogues(session as unknown as RunSession, sdk as unknown as BotSDK);
    /** The state comes in now, having reached the gateway `age` ms ago. */
    const publish = (w: { build(): BotWorldState }, age = 0) => {
        state = w.build();
        at = Date.now() + skew - age;
        for (const l of listeners) l(state);
    };
    publish(calm(10));
    return { epilogues, publish, lines, clicked };
}
const RESULT = { status: 'error', reason: 'killed by SIGTERM' } as TaskResult;
const past = () => Bun.sleep(5);

/** The end's result once the epilogue is cut, or null while it still waits for a state. */
async function cut(run: ReturnType<typeof runEnd>, flow: Promise<TaskResult>) {
    await past();
    const looked = run.lines.length > 0;
    run.epilogues.close();
    const { epilogue } = await flow;
    return looked ? (epilogue ?? null) : null;
}

describe('the state a bot to be left is judged on', () => {
    for (const [how, skew] of [
        ['', 0],
        [', the gateway a minute ahead', 60_000],
        [', the gateway a minute behind', -60_000],
    ] as const)
        test(`one from after the end was asked for: a hit the held one does not show is met${how}`, async () => {
            const run = runEnd(skew);
            await past();
            const end = Date.now();
            const flow = run.epilogues.after(RESULT, () => {}, { signalPath: true });
            // Two that waited out a hold of the process, still from before the end, however long the call above took.
            run.publish(calm(11), Date.now() - end + 400);
            run.publish(calm(12), Date.now() - end + 200);
            await past();
            expect(run.lines).toEqual([]);
            run.publish(struck(13));
            expect(await cut(run, flow)).toMatchObject({ hpBefore: 40 });
            expect(run.lines[0]).toContain('under attack');
        });

    test('still calm: nothing done, and the log says what it was judged on', async () => {
        const run = runEnd();
        await past();
        const flow = run.epilogues.after(RESULT, () => {});
        run.publish(calm(11));
        expect((await flow).epilogue).toBeUndefined();
        expect(run.lines).toEqual(['epilogue: nothing to do at tick 11 (hp 44/72)']);
    });

    test('trouble in the held one is met at once', async () => {
        const run = runEnd();
        run.publish(struck(11));
        await past();
        const flow = run.epilogues.after(RESULT, () => {});
        expect(await cut(run, flow)).toMatchObject({ hpBefore: 40 });
    });

    test('a leg with a next one waits for none', async () => {
        const run = runEnd();
        await past();
        const result = await run.epilogues.after(RESULT, () => {}, { leaving: false });
        expect(result).toBe(RESULT);
        expect(run.lines).toEqual([]);
    });

    test('a silent client: no longer than it may be silent, and a moment for one held up here', async () => {
        const waits: number[] = [];
        for (const age of [0, 10 * EPILOGUE_SILENT_MS]) {
            let waited = 0;
            const run = runEnd();
            run.publish(calm(11), age);
            await past();
            // The wait's own timers run out at once.
            const real = setTimeout;
            const timer = spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void, ms = 0) => {
                if (ms <= EPILOGUE_SILENT_MS) waited += ms;
                return real(f, ms <= EPILOGUE_SILENT_MS ? 0 : ms);
            }) as typeof setTimeout);
            const flow = run.epilogues.after(RESULT, () => {});
            const { epilogue } = await flow;
            timer.mockRestore();
            expect(epilogue).toBeUndefined();
            waits.push(waited);
        }
        const [short, long] = waits;
        expect(short).toBeGreaterThan(EPILOGUE_SILENT_MS - 500);
        expect(long).toBe(FRESH_STATE_MS);
    });

    test('a hold of the process over the end of the wait: the hit that waits behind it is met', async () => {
        const run = runEnd();
        run.publish(calm(11), 10 * EPILOGUE_SILENT_MS);
        await past();
        const flow = run.epilogues.after(RESULT, () => {}, { signalPath: true });
        await past();
        // Due after the wait's own timer, as what a socket holds is read after the timers that ran out.
        setTimeout(() => run.publish(struck(12)), FRESH_STATE_MS + 50);
        await Bun.sleep(FRESH_STATE_MS - 200);
        Bun.sleepSync(400);
        await past();
        expect(await cut(run, flow)).toMatchObject({ hpBefore: 40 });
    });
});

test("a protection a leg left on is the route's end to switch off, a leg after it that knows nothing of it or not", async () => {
    const MELEE = 'Protect from Melee';
    const run = runEnd();
    run.epilogues.keeps({ ...RESULT, prayersKept: [MELEE] });
    run.epilogues.keeps(RESULT);
    await past();
    const flow = run.epilogues.leaveRoute({ status: 'done', stop: { reason: 'done' } } as RouteResult, () => {});
    const praying = {
        build: () => ({
            ...calm(11).build(),
            prayers: { activePrayers: PRAYERS.map(p => p === MELEE), prayerPoints: 9, prayerLevel: 43 },
        }),
    };
    run.publish(praying);
    await past();
    run.epilogues.close();
    await flow;
    expect(run.clicked).toEqual([prayerIndex(MELEE)!]);
});

test('a killed run is gone before its supervisor kills it, and has its whole epilogue on the real server', () => {
    for (const tickMs of [200, 400, 600, 2000]) {
        const wall = runEnd(0, tickMs).epilogues.killWallMs();
        expect(wall + WALL_SETTLE_MS + DISCONNECT_GRACE_MS).toBeLessThanOrEqual(STOP_GRACE_MS - 5_000);
        if (tickMs <= 400) expect(wall).toBeGreaterThan(KILL_EPILOGUE_TICKS * tickMs);
    }
});
