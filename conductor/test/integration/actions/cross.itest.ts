// walkTo against the live engine at doors it has to judge: an East Ardougne locked door picked from the locked side
// and left from the free side, and King Lathas's training ground gate without Biohazard, which is never sent Open.
import { expect, test } from 'bun:test';
import type { BotSDK } from '../../../../sdk/index';
import type { ActionResult, BotAction } from '../../../../sdk/types';
import { walkTo } from '../../../actions/walk';
import { clearLockedDoors } from '../../../actions/walk/locked-doors';
import { LiveDriver } from '../../../core/drivers/live';
import { interpret } from '../../../core/interpret';
import { TICK_STALL_MS } from '../../../lib/engine';
import type { Sinks } from '../../../lib/task';
import { itestTimeout, withFixtureBot } from '../harness';

const SINKS: Sinks = { event: () => {}, print: () => {}, screenshot: async () => null };

/** A live driver that keeps the reason of every send. */
class Recording extends LiveDriver {
    readonly sent: string[] = [];
    override async send(a: BotAction): Promise<ActionResult> {
        this.sent.push(a.reason);
        return super.send(a);
    }
}

/** Runs one walkTo to (x, z) on `level`, with the SDK's collision data for routes. */
async function walk(sdk: BotSDK, x: number, z: number, level: number) {
    const driver = new Recording(sdk, SINKS, TICK_STALL_MS);
    try {
        const r = await interpret(walkTo(driver, x, z, 0, { level }), { driver });
        if (r.kind !== 'returned') throw new Error(`walk did not return: ${JSON.stringify(r)}`);
        return { result: r.value, sent: driver.sent };
    } finally {
        driver.close();
    }
}

const LOCKED = /this door is locked/i;
const THROUGH = /you go through the door/i;
const said = (sdk: BotSDK, what: RegExp) => sdk.getState()!.gameMessages.filter(m => what.test(m.text)).length;

// loc_2555 at (2572,3288) on the first floor: locked from its own tile, free from z 3287.
const OUTSIDE = { x: 2572, z: 3290, level: 1 };
const INSIDE = { x: 2572, z: 3285, level: 1 };

test(
    'walkTo picks a locked door to get in, and walks out without trying it from the locked side',
    async () => {
        await withFixtureBot({ position: OUTSIDE, skills: { Thieving: 99 } }, async ({ sdk }) => {
            // The skills can arrive after the state is ready, and the walk plans the pick by them.
            await sdk.waitForCondition(st => st.skills.some(k => k.name === 'Thieving' && k.baseLevel === 99), 30_000);
            clearLockedDoors();
            const inward = await walk(sdk, INSIDE.x, INSIDE.z, INSIDE.level);
            expect(inward.result).toMatchObject({ ok: true });

            // Forgotten, so the way out tries Open as a fresh process would.
            clearLockedDoors();
            const locked = said(sdk, LOCKED);
            const out = await walk(sdk, OUTSIDE.x, OUTSIDE.z, OUTSIDE.level);
            expect(out.result).toMatchObject({ ok: true });
            expect(said(sdk, THROUGH)).toBeGreaterThan(0);
            expect(said(sdk, LOCKED)).toBe(locked);
        });
    },
    itestTimeout({ extraMs: 60_000 }),
);

test(
    'walkTo sends no Open to the training ground gate before Biohazard',
    async () => {
        await withFixtureBot({ position: { x: 2517, z: 3352 } }, async ({ sdk }) => {
            const north = await walk(sdk, 2517, 3362, 0);
            expect(north.result.ok).toBe(false);
            expect(north.sent.filter(r => /open/i.test(r))).toEqual([]);
        });
    },
    itestTimeout({ extraMs: 60_000 }),
);
