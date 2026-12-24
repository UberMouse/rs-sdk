// walkTo against the live engine at doors it has to judge: an East Ardougne locked door picked from the locked side
// and left from the free side, and King Lathas's training ground gate without Biohazard, which is never sent Open.
import { expect, test } from 'bun:test';
import type { BotSDK } from '../../../../sdk/index';
import { clearLockedDoors } from '../../../actions/walk/locked-doors';
import { itestTimeout, withFixtureBot } from '../harness';
import { walkOnce } from './live';

const walk = (sdk: BotSDK, x: number, z: number, level: number) => walkOnce(sdk, { x, z }, 0, { level });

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
