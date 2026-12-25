// The parts of run-task.ts's live run that no process of its own can show (conductor/test/run-task.test.ts does the rest).
import { expect, test } from 'bun:test';
import type { BotSDK } from '../../../sdk/index';
import type { RunSession } from '../../lib/live-run/session';
import { playTask } from '../../lib/live-run/task';
import wait from '../../tasks/wait';

test('a signal kept from before there was a listener is told with its age: the wait for it counts from when it came', async () => {
    const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
    const before = SIGNALS.map(signal => process.listeners(signal));
    const { onSignals } = await import('../../lib/live-run/signals');
    try {
        process.emit('SIGTERM');
        await Bun.sleep(30);
        process.emit('SIGINT');
        const heard: [string, number][] = [];
        onSignals((signal, agoMs) => heard.push([signal, agoMs]));
        expect(heard.map(([signal]) => signal)).toEqual(['SIGTERM', 'SIGINT']);
        expect(heard[0]![1]).toBeGreaterThanOrEqual(25);
        expect(heard[1]![1]).toBeLessThan(heard[0]![1]);
    } finally {
        SIGNALS.forEach((signal, i) => {
            for (const l of process.listeners(signal)) if (!before[i]!.includes(l)) process.off(signal, l);
        });
    }
});

test('no run opens once the process is being ended: its driver would act beside the epilogue’s', () => {
    let opened = false;
    // what opening a run asks first
    const session = {
        stopping: () => true,
        get dir() {
            opened = true;
            return '/nowhere';
        },
        runStart: { pending: false },
    } as unknown as RunSession;
    expect(playTask(session, {} as BotSDK, wait, { params: {}, stops: [] })).rejects.toThrow('being ended');
    expect(opened).toBe(false);
});
