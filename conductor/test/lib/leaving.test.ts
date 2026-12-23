// What run-task.ts decides at a run's end (lib/leaving.ts), and the one trap in its own file.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Epilogue } from '../../lib/epilogue';
import {
    closeWhenSilent,
    EPILOGUE_SILENT_MS,
    legMayLogOut,
    routeEndLeaves,
    settleCut,
    signalEpilogue,
} from '../../lib/leaving';
import type { TaskResult } from '../../lib/task';
import { world } from '../world';

describe('which endings may log out', () => {
    test('a route leg: only one that did not end done', () => {
        expect(legMayLogOut({ status: 'done' })).toBe(false);
        expect((['failed', 'stuck', 'error'] as const).map(status => legMayLogOut({ status }, true))).toEqual([
            true,
            true,
            true,
        ]);
        // one put off, or waited for, at a sold-out shelf: not where nothing goes on, nor for what an earlier phase lacked
        const soldOut = [{ shop: 'Aemad', item: 'Vial of water', short: 1, each: 10 }];
        expect(legMayLogOut({ status: 'failed', soldOut, atCounter: true }, true)).toBe(false);
        expect(legMayLogOut({ status: 'failed', soldOut, atCounter: true })).toBe(true);
        expect(legMayLogOut({ status: 'failed', soldOut }, true)).toBe(true);
    });

    test("a route's end: always, but after a shadow's leg or while being stopped", () => {
        expect(routeEndLeaves('complete', false)).toBe(true);
        expect(routeEndLeaves('failed', false)).toBe(true);
        expect(routeEndLeaves('repeat-failure', false)).toBe(true);
        expect(routeEndLeaves('shadow-leg', false)).toBe(false);
        expect(routeEndLeaves('client-settings', false)).toBe(false);
        expect(routeEndLeaves('gateway', false)).toBe(false);
        expect(routeEndLeaves('xp-rate', false)).toBe(true);
        expect(routeEndLeaves('complete', true)).toBe(false);
    });
});

describe('a cut epilogue the signal path had nothing to add to', () => {
    const cut = {
        status: 'done',
        epilogue: { actions: ['walked'], ended: 'cut short', cutShort: 'driver closed' } as Epilogue,
    } as TaskResult;
    const clear = world().player({ hp: 30, maxHp: 40, inCombat: false }).build();

    test('reads safe, with the bot as it stands now', () => {
        const out = settleCut(cut, clear, null);
        expect(out.epilogue).toMatchObject({ actions: ['walked'], ended: 'safe', hpAfter: 30, inCombat: false });
        expect(out.epilogue).not.toHaveProperty('cutShort');
        expect(out.hp).toEqual({ current: 30, max: 40 });
    });

    test('stays cut short with the SDK gone, under attack, poisoned or exposed', () => {
        expect(settleCut(cut, null, null)).toBe(cut);
        const fought = world().player({ inCombat: true }).npcBeside('Goblin', { attacking: true }).build();
        expect(settleCut(cut, fought, null)).toBe(cut);
        const poisoned = { spot: () => null, poisonedAt: () => clear.tick };
        expect(settleCut(cut, clear, poisoned)).toBe(cut);
        const wild = world()
            .player({ at: { x: 3100, z: 3600 } })
            .build();
        expect(settleCut(cut, wild, null)).toBe(cut);
    });
});

/** An epilogue in flight that ends only when its driver is closed. */
function closable<T>(value: T) {
    let end: () => void;
    const flow = new Promise<T>(resolve => {
        end = () => resolve(value);
    });
    return { flow, close: () => end() };
}

describe('the one wall of a killed run', () => {
    test("the run's own epilogue is cut and the signal path's runs in its place", async () => {
        const own = closable('cut');
        const out = await signalEpilogue({
            wallMs: 1000,
            inFlight: own.flow,
            close: own.close,
            run: async cut => `signal after ${cut}`,
            fallback: 'none',
        });
        expect(out).toBe('signal after cut');
    });

    test('a failed cut epilogue still leaves the bot with one', async () => {
        const out = await signalEpilogue<string, string>({
            wallMs: 1000,
            inFlight: Promise.reject(new Error('gone')),
            close: () => {},
            run: async cut => `ran ${cut}`,
            fallback: 'none',
        });
        expect(out).toBe('ran null');
    });

    test('the wall closes the epilogue, which hands back what it did', async () => {
        let closes = 0;
        const own = closable('partial');
        const out = await signalEpilogue<never, string>({
            wallMs: 10,
            inFlight: null,
            close: () => {
                closes++;
                own.close();
            },
            run: () => own.flow,
            fallback: 'none',
        });
        expect(out).toBe('partial');
        expect(closes).toBe(1);
    });

    test('one that never comes back gives the fallback, and a cut one that hangs starts no second', async () => {
        let ran = false;
        const out = await signalEpilogue<string, string>({
            wallMs: 10,
            settleMs: 10,
            inFlight: new Promise(() => {}),
            close: () => {},
            run: async () => {
                ran = true;
                return 'late';
            },
            fallback: 'none',
        });
        expect(out).toBe('none');
        expect(ran).toBe(false);
    });
});

// run-task.ts runs its job from a top-level `await runScript(...)`: a `const`, `let` or `class` declared after that
// line is still uninitialised while the job and the signal handlers run (tsc does not say so).
test('run-task.ts declares nothing after its job starts that the job could reach', () => {
    const src = readFileSync(join(import.meta.dir, '../../run-task.ts'), 'utf8');
    const start = src.indexOf('\nconst run = await runScript(');
    expect(start).toBeGreaterThan(0);
    const after = src.slice(start + 1);
    const declared = [...after.matchAll(/^(?:export )?(?:const|let|var|class) (\w+)/gm)].map(m => m[1]);
    // `run` is the call itself; `printed` is read only by the line after it.
    expect(declared).toEqual(['run', 'printed']);
});

test('run-task.ts sits out a dropped gateway line, for as long as the supervisor allows', () => {
    const src = readFileSync(join(import.meta.dir, '../../run-task.ts'), 'utf8');
    expect(src.includes('outageLimit(sdk, GATEWAY_WAIT_MS)')).toBe(true);
    expect(/onDisconnect: 'ignore',.*\s+reconnectMaxDelay: GATEWAY_RETRY_MS,/.test(src)).toBe(true);
});

const watch = (age: () => number, loggingOut = false) => {
    const closed: number[] = [];
    const stop = closeWhenSilent({ stateAge: age, loggingOut: () => loggingOut, close: ms => closed.push(ms) });
    return { closed, stop };
};

describe('a silent client ends the epilogue', () => {
    test('at once when it is already silent', () => {
        const w = watch(() => EPILOGUE_SILENT_MS);
        expect(w.closed).toEqual([EPILOGUE_SILENT_MS]);
        w.stop();
    });

    test('once, when it falls silent later', async () => {
        let age = 0;
        const w = watch(() => age);
        expect(w.closed).toEqual([]);
        age = EPILOGUE_SILENT_MS + 1;
        await Bun.sleep(1_200);
        expect(w.closed).toEqual([EPILOGUE_SILENT_MS + 1]);
        w.stop();
    });

    test('not while the bot logs out, which publishes nothing by design', () => {
        const w = watch(() => EPILOGUE_SILENT_MS * 2, true);
        expect(w.closed).toEqual([]);
        w.stop();
    });
});
