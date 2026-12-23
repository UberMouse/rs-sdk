import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import {
    noPrayerMisses,
    type PrayerMisses,
    PRAYERS,
    PRAYER_WAIT_TICKS,
    prayerConflict,
    prayerIndex,
    protectOrLeave,
    setPrayer,
} from '../../actions/prayer';
import { world } from '../world';
import { refuse, runOp } from './harness';

/** The prayer tab as the client publishes it: 15 flags, points and the base level. */
export const withPrayers = (
    s: BotWorldState,
    p: { active?: number[]; points?: number; level?: number } = {},
): BotWorldState => ({
    ...s,
    prayers: {
        activePrayers: Array.from({ length: 15 }, (_, i) => p.active?.includes(i) ?? false),
        prayerPoints: p.points ?? 30,
        prayerLevel: p.level ?? 43,
    },
});

const MELEE = 14;
const off = (p: { points?: number; level?: number } = {}) => withPrayers(world().build(), p);
const on = withPrayers(world().build(), { active: [MELEE] });

describe('prayer names', () => {
    test('are the tab order in display form, matched ignoring case and spacing', () => {
        expect(PRAYERS[14]).toBe('Protect from Melee');
        expect(PRAYERS[1]).toBe('Burst of Strength');
        expect(prayerIndex('  protect FROM melee ')).toBe(14);
        expect(prayerIndex('Protect from Fire')).toBeUndefined();
    });

    test('Protect Item is the game spelling; the sdk spelling Protect Items is an alias', () => {
        expect(PRAYERS[8]).toBe('Protect Item');
        expect(prayerIndex('Protect Item')).toBe(8);
        expect(prayerIndex('protect items')).toBe(8);
    });
});

describe('setPrayer', () => {
    test('toggles an off prayer on and waits for its flag', async () => {
        const { result, sends } = await runOp([off(), off(), on], ctx => setPrayer(ctx, 'Protect from Melee', true));
        expect(result).toEqual({ ok: true, changed: true });
        expect(sends).toEqual([{ type: 'togglePrayer', prayerIndex: MELEE, reason: 'Protect from Melee on' }]);
    });

    test('toggles an active prayer off', async () => {
        const { result, sends } = await runOp([on, off()], ctx => setPrayer(ctx, 'Protect from Melee', false));
        expect(result).toEqual({ ok: true, changed: true });
        expect(sends).toEqual([{ type: 'togglePrayer', prayerIndex: MELEE, reason: 'Protect from Melee off' }]);
    });

    test('sends nothing when the prayer is already as asked', async () => {
        const a = await runOp([on], ctx => setPrayer(ctx, 'Protect from Melee', true));
        expect(a.result).toEqual({ ok: true, changed: false });
        const b = await runOp([off()], ctx => setPrayer(ctx, 'Protect from Melee', false));
        expect(b.result).toEqual({ ok: true, changed: false });
        expect([...a.sends, ...b.sends]).toEqual([]);
    });

    test('refuses an unknown prayer, a level too low and no points, sending nothing', async () => {
        const unknown = await runOp([off()], ctx => setPrayer(ctx, 'Protect from Fire', true));
        expect(unknown.result).toMatchObject({ ok: false, reason: 'unknown' });
        const level = await runOp([off({ level: 20 })], ctx => setPrayer(ctx, 'Protect from Melee', true));
        expect(level.result).toEqual({
            ok: false,
            reason: 'level',
            message: 'Protect from Melee needs Prayer 43, the bot has 20',
        });
        const points = await runOp([off({ points: 0 })], ctx => setPrayer(ctx, 'Protect from Melee', true));
        expect(points.result).toMatchObject({ ok: false, reason: 'no-points' });
        expect([...unknown.sends, ...level.sends, ...points.sends]).toEqual([]);
    });

    test('turning one off needs no points', async () => {
        const dry = withPrayers(world().build(), { active: [MELEE], points: 0 });
        const { result } = await runOp([dry, off({ points: 0 })], ctx => setPrayer(ctx, 'Protect from Melee', false));
        expect(result).toEqual({ ok: true, changed: true });
    });

    test('a flag that never changes is a timeout', async () => {
        const { result, driver } = await runOp([off()], ctx => setPrayer(ctx, 'Protect from Melee', true));
        expect(result).toEqual({ ok: false, reason: 'timeout', message: 'Protect from Melee did not turn on' });
        expect(driver.state().tick).toBe(PRAYER_WAIT_TICKS);
    });

    test('a refused send is send-failed', async () => {
        const { result } = await runOp([off()], ctx => setPrayer(ctx, 'Protect from Melee', true), {
            respond: refuse,
        });
        expect(result).toEqual({ ok: false, reason: 'send-failed', message: 'not connected' });
    });
});

describe('prayerConflict', () => {
    test.each([
        ['Thick Skin', 'Steel Skin'],
        ['Burst of Strength', 'Ultimate Strength'],
        ['Clarity of Thought', 'Incredible Reflexes'],
        ['Protect from Magic', 'Protect from Melee'],
    ])('%s with %s conflicts', (a, b) => {
        expect(prayerConflict([a!, b!])).toContain('switch each other off');
    });

    test('the same name twice, or prayers of different groups, do not conflict', () => {
        expect(prayerConflict(['Protect from Melee', 'Protect from Melee'])).toBeUndefined();
        expect(prayerConflict(['Thick Skin', 'Burst of Strength', 'Protect from Melee'])).toBeUndefined();
        expect(prayerConflict([])).toBeUndefined();
    });
});

const MAGIC = 'Protect from Magic';
const offFrom = (from: number) =>
    world()
        .tick(from)
        .series(40)
        .map(s => withPrayers(s));
const drop = async (from: number, misses: PrayerMisses) =>
    (await runOp(offFrom(from), ctx => protectOrLeave(ctx, MAGIC, misses))).result;
const refused = async (from: number, misses: PrayerMisses) =>
    (await runOp(offFrom(from), ctx => protectOrLeave(ctx, MAGIC, misses), { respond: refuse })).result;

describe('protectOrLeave', () => {
    test('ten refused clicks in a row leave, with the reason; a click that went out or 30 ticks start the count again', async () => {
        const row = noPrayerMisses();
        for (let i = 0; i < 9; i++) expect(await refused(100 + i, row)).toBeUndefined();
        expect(await refused(109, row)).toEqual({
            fail: `${MAGIC} could not be clicked in 10 tries (last: not connected)`,
            code: 'no-prayer',
        });
        const broken = noPrayerMisses();
        for (let i = 0; i < 9; i++) await refused(100 + i, broken);
        expect(await drop(110, broken)).toBeUndefined();
        for (let i = 0; i < 9; i++) expect(await refused(130 + i, broken)).toBeUndefined();
        expect(await refused(200, broken)).toBeUndefined();
    });

    test('two dropped clicks in a row leave; one long ago does not count', async () => {
        const row = noPrayerMisses();
        expect(await drop(100, row)).toBeUndefined();
        expect(await drop(115, row)).toMatchObject({ code: 'no-prayer' });
        const apart = noPrayerMisses();
        expect(await drop(100, apart)).toBeUndefined();
        expect(await drop(200, apart)).toBeUndefined();
    });
});
