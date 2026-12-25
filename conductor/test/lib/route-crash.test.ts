// An error thrown in a route and caught by it ends it `failed`: that is a crash, and rings like one (lib/supervise.ts
// crashLines, lib/run-alarm.ts). A route that ends by its own result is none.
import { expect, test } from 'bun:test';
import { playRoute, type RouteJob } from '../../lib/live-run/route';
import { freshAlarm, look } from '../../lib/run-alarm';
import { defineRoute, type Leg } from '../../lib/route';
import { crashLines, routeOutput } from '../../lib/supervise';
import wait from '../../tasks/wait';
import { world } from '../world';

const BOT = 'no-such-bot-onehp';

/** `playRoute` over `legs`, `thrown` thrown from inside the route's run. */
async function played(legs: Leg[], thrown?: Error) {
    const printed: string[] = [];
    const state = world().build();
    const route = {
        def: defineRoute({ name: 'crash-test', legs }),
        plans: new Map(),
        soFar: null,
        leg: null,
        result: null as { stop: { kind: string; reason: string } } | null,
    };
    const session = {
        args: { stops: [], anyClient: true, anyGateway: true, anyXpRate: true, notIronman: true, retry: true },
        bot: BOT,
        env: { server: 'elsewhere.example', username: BOT },
        mode: {},
        keptBank: new Map(),
        print: (line: string) => void printed.push(line),
        stopping: () => false,
        tickRateNow: () => ({}),
        paceKept: () => ({ kept: () => ({}) }),
        routeEnd: (reason: string) => ({ stop: { kind: 'failed', reason } }),
        // read where the route's run is set up
        get oldBank() {
            if (thrown) throw thrown;
            return undefined;
        },
    };
    const sdk = {
        getState: () => state,
        onStateUpdate: () => () => {},
        getConnectionState: () => 'connected',
        onConnectionStateChange: () => () => {},
    };
    await playRoute({ session, sdk, route, rate: { get: () => undefined } } as unknown as RouteJob);
    return { printed, result: route.result! };
}

/** What the supervisor sends and keeps of the route's output. */
function supervised(printed: string[]) {
    const rung: string[] = [];
    const crashes = crashLines(
        BOT,
        () => 0,
        line => void rung.push(line),
        () => {},
    );
    const read = routeOutput(crashes.say);
    for (const line of printed) read.line(line);
    const log = rung.map(line => `2026-12-26T13:34:50Z ${line}`);
    return { rung, alarm: look(freshAlarm(0), { now: 0, log, revived: null, diskFreeGb: 50 }, BOT) };
}

const waiting = (name: string): Leg => ({ name, task: wait, params: {}, until: () => false });

test('an error the route catches rings as a crash, the first time', async () => {
    const error = "undefined is not an object (evaluating 'r.plans.get(p).def')";
    const { printed, result } = await played([waiting('a')], new TypeError(error));
    expect(result.stop).toEqual({ kind: 'failed', reason: error });
    const { rung, alarm } = supervised(printed);
    expect(rung).toEqual([expect.stringContaining(`WATCHDOG ${BOT} crashed: ${error} | TypeError`)]);
    expect(alarm.crash).toContain(error);
});

test('a route that ends by its own result does not ring', async () => {
    const { printed, result } = await played([{ ...waiting('a'), skip: 'not today' }]);
    expect(result.stop.kind).toBe('complete');
    const { rung, alarm } = supervised(printed);
    expect(rung.filter(l => l.includes('crashed'))).toEqual([]);
    expect(alarm.crash).toBeUndefined();
});

test('a crash line that fails to go out is sent for the next one', () => {
    let fails = true;
    const rung: string[] = [];
    const crashes = crashLines(
        BOT,
        () => 0,
        line => {
            if (fails) throw new Error('no line');
            rung.push(line);
        },
        () => {},
    );
    expect(() => crashes.say('crashed: boom | at x')).toThrow('no line');
    fails = false;
    crashes.say('crashed: boom | at x');
    crashes.say('crashed: boom | at x');
    expect(rung).toEqual([`WATCHDOG ${BOT} crashed: boom | at x`]);
});
