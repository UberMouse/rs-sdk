// The crossing smoke tests' walk: walkTo on a live fixture bot with the task engine's dialog guard (it clears the
// "continue" pages a move's dialogue shows and leaves the choices to cross), walked again while a walk runs out of
// ticks still on its way, as a task's step would, keeping every send and log line.
import { OP_ALONE } from '../../../actions/context';
import type { BotSDK } from '../../../../sdk/index';
import { WALK_MAX_TICKS, type WalkOptions, type WalkResult, walkTo } from '../../../actions/walk';
import { interpret } from '../../../core/interpret';
import { dialogGuard } from '../../../lib/interrupts';
import { TICK_MS } from '../../../lib/util';
import { guardOn, Recording } from '../actions/live';

/** Walks of one destination a test makes before it gives up: a far one runs out of ticks and goes on. */
const MAX_WALKS = 4;
/** A test body's worst case for one destination. */
export const WALKS_MS = MAX_WALKS * WALK_MAX_TICKS * TICK_MS;

interface LiveWalk {
    result: WalkResult;
    sent: string[];
    logs: string[];
}

/**
 * Walks the bot to `to` (on `to.level`, default 0) within `tolerance`, with `opts` and `bank` (ActionContext.bank:
 * the plan's bank record), up to MAX_WALKS walks while each times out still advancing.
 */
export async function walkLive(
    sdk: BotSDK,
    to: { x: number; z: number; level?: number },
    { tolerance = 2, bank, ...opts }: WalkOptions & { tolerance?: number; bank?: (item: string) => number } = {},
): Promise<LiveWalk> {
    const sent: string[] = [];
    const logs: string[] = [];
    let result: WalkResult | undefined;
    for (let i = 0; i < MAX_WALKS; i++) {
        const driver = new Recording(sdk);
        try {
            const ctx = { ...OP_ALONE, state: () => driver.state(), ...(bank && { bank }) };
            const walk = walkTo(ctx, to.x, to.z, tolerance, { level: to.level ?? 0, ...opts });
            const r = await interpret(walk, { driver, guards: [guardOn(dialogGuard, sdk).guard] });
            if (r.kind !== 'returned') throw new Error(`walk did not return: ${JSON.stringify(r)}`);
            result = r.value as WalkResult;
        } finally {
            driver.close();
        }
        sent.push(...driver.sent);
        logs.push(...driver.logs);
        if (result.ok || result.reason !== 'timeout') break;
    }
    return { result: result!, sent, logs };
}

/** Where the bot stands. */
export const here = (sdk: BotSDK) => {
    const p = sdk.getState()!.player!;
    return { level: p.level, x: p.worldX, z: p.worldZ };
};

/** A walk's sends, results and log, for an assertion's message. */
export const detail = (w: LiveWalk) => JSON.stringify({ result: w.result, sent: w.sent, logs: w.logs });
