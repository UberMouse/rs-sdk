// Helpers for the integration tests that run ops on a live bot themselves, without run-task: a driver that keeps what it
// sends, one op or one walk on it, and a shared guard as the task engine runs it.
import type { BotActions } from '../../../../sdk/actions';
import type { BotSDK } from '../../../../sdk/index';
import type { ActionResult, BotAction } from '../../../../sdk/types';
import { type ActionContext, OP_ALONE } from '../../../actions/context';
import { type WalkOptions, type WalkResult, walkTo } from '../../../actions/walk';
import { LiveDriver } from '../../../core/drivers/live';
import { type Guard, interpret } from '../../../core/interpret';
import type { Op } from '../../../core/op';
import { TICK_STALL_MS } from '../../../lib/engine/watch';
import type { GuardRun, TaskGuard } from '../../../lib/interrupts';
import type { Sinks } from '../../../lib/task';

export const SINKS: Sinks = { event: () => {}, print: () => {}, screenshot: async () => null };

/** A live driver that keeps the reason of every send and every log line. */
export class Recording extends LiveDriver {
    readonly sent: string[] = [];
    readonly logs: string[] = [];
    constructor(sdk: BotSDK) {
        super(sdk, SINKS, TICK_STALL_MS);
    }
    override async send(a: BotAction): Promise<ActionResult> {
        this.sent.push(a.reason);
        return super.send(a);
    }
    override log(msg: string, data?: Record<string, unknown>): void {
        this.logs.push(msg);
        super.log(msg, data);
    }
}

/** Runs the op `make` builds against the live bot, with `guards` on, and returns its result. */
export async function runLive<T>(sdk: BotSDK, make: (ctx: ActionContext) => Op<T>, guards: Guard[] = []): Promise<T> {
    const driver = new LiveDriver(sdk, SINKS, TICK_STALL_MS);
    try {
        const r = await interpret(make(driver), { driver, guards });
        if (r.kind !== 'returned') throw new Error(`op did not return: ${JSON.stringify(r)}`);
        return r.value;
    } finally {
        driver.close();
    }
}

/** One walkTo on the live bot, with the SDK's collision data for routes: how it ended, what it sent, the ticks it took. */
export async function walkOnce(
    sdk: BotSDK,
    to: { x: number; z: number },
    tolerance: number,
    opts?: WalkOptions,
): Promise<{ result: WalkResult; sent: string[]; ticks: number }> {
    const driver = new Recording(sdk);
    const startTick = sdk.getState()!.tick;
    try {
        const r = await interpret(walkTo(driver, to.x, to.z, tolerance, opts), { driver });
        if (r.kind !== 'returned') throw new Error(`walk did not return: ${JSON.stringify(r)}`);
        return { result: r.value, sent: driver.sent, ticks: sdk.getState()!.tick - startTick };
    } finally {
        driver.close();
    }
}

/** A shared guard as the task engine runs it, for one op or walk, counting its runs. */
export function guardOn<E extends object>(shared: TaskGuard<E>, sdk: BotSDK): { guard: Guard; runs: () => number } {
    const run: GuardRun = {
        ...OP_ALONE,
        state: () => sdk.getState()!,
        startTick: sdk.getState()!.tick,
        previousPos: null,
    };
    const episode = shared.episode();
    let runs = 0;
    const guard: Guard = {
        name: shared.name,
        policy: shared.policy,
        when: s => shared.when(s, run),
        run: s => {
            runs++;
            return shared.run(s, run, episode);
        },
    };
    return { guard, runs: () => runs };
}

/** Walks to the first open neighbouring tile (some are blocked, and walkTo then fails); false if none. */
export async function sidestep(sdk: BotSDK, bot: BotActions): Promise<boolean> {
    const p = sdk.getState()?.player;
    if (!p) return false;
    for (const [dx, dz] of [
        [-1, 0],
        [1, 0],
        [0, 1],
        [0, -1],
    ] as const) {
        const walked = await bot.walkTo(p.worldX + dx, p.worldZ + dz, 0);
        if (walked.success) return true;
    }
    return false;
}
