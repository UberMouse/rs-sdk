import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { ticks } from '../../core/op';
import { PLAYER_QUIET_TICKS, weaponStyle, type WhenAttacked } from '../../lib/player-guard';
import { defineTask } from '../../lib/task';
import travel from '../../tasks/travel';
import { PvpDriver, type PvpOptions } from '../pvp';
import { simulate } from '../simulate';

const LAGS = [1, 2, 3];
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const NAMES = { 12: 'Protect from Magic', 13: 'Protect from Missiles', 14: 'Protect from Melee' } as const;

/** Any work in the Wilderness: it stands there. */
const work = (whenAttacked?: WhenAttacked) =>
    defineTask({
        name: 'stand',
        description: 'Stands.',
        params: z.object({}),
        allowWilderness: () => true,
        startInCombat: () => true,
        ...(whenAttacked && { whenAttacked: () => whenAttacked }),
        steps: [
            {
                name: 'stand',
                when: () => true,
                *run() {
                    yield* ticks(5);
                },
            },
        ],
    });
const fight = async (o: PvpOptions, whenAttacked?: WhenAttacked, until = 600) => {
    const driver = new PvpDriver(o);
    const r = await simulate(work(whenAttacked), { driver, stops: [{ kind: 'ticks', ticks: until }] });
    const clicks = driver.commands.flatMap(c =>
        c.type === 'send' && c.action.type === 'togglePrayer' && c.action.reason.endsWith(' on')
            ? [c.action.prayerIndex as 12 | 13 | 14]
            : [],
    );
    return { ...r, driver, clicks: clicks.map(i => NAMES[i]) };
};
const NEAR = { x: 3244, z: 3716 };
const whip = { at: NEAR, style: 'melee' as const };
const boxOpen: PvpOptions['edit'] = s => ({
    ...s,
    dialog: { ...s.dialog, isOpen: true, text: 'Congratulations, you just advanced an attack level.' },
});
/** Hits that came unprotected after the first, by when they came behind it. */
const bare = (d: PvpDriver) => d.hits.filter(h => !h.shielded).map(h => h.tick - d.hits[0]!.tick);

describe('player-guard', () => {
    test('a whip: Protect from Melee behind the first hit, once, and out alive', async () => {
        for (const lag of LAGS)
            for (const seed of SEEDS) {
                const r = await fight({ foes: [whip], lag, seed });
                expect([lag, seed, r.driver.diedAt]).toEqual([lag, seed, null]);
                expect([lag, seed, r.clicks]).toEqual([lag, seed, ['Protect from Melee']]);
                expect(Math.max(...bare(r.driver))).toBeLessThanOrEqual(lag);
                expect([r.result.status, r.result.code]).toEqual(['failed', 'attacked']);
            }
    });

    test('a whip and holds: no swing lands unprotected after the first, and the holds after the first are halved', async () => {
        for (const lag of LAGS)
            for (const seed of SEEDS) {
                const { driver } = await fight({ foes: [{ ...whip, holds: true }], lag, seed });
                expect(Math.max(...bare(driver))).toBeLessThanOrEqual(lag);
                const [, ...later] = driver.holds;
                expect([lag, seed, later.filter(h => !h.halved).length]).toEqual([lag, seed, 0]);
            }
    }, 60_000);

    // The Bone Yard death: 99 HP, 84 points unused, 26 Tuna, whip and Entangle from a level 126.
    test('the recorded death as a script: fewer die with the prayers than without', async () => {
        const at = { x: 3243, z: 3715 };
        for (const lag of LAGS) {
            const died = { with: 0, without: 0 };
            for (const seed of SEEDS) {
                const o = { at, foes: [{ ...whip, holds: true }], lag, seed };
                if ((await fight({ ...o, points: 84 })).driver.diedAt) died.with++;
                if ((await fight({ ...o, points: 0 })).driver.diedAt) died.without++;
            }
            expect(died.with).toBeLessThan(died.without);
        }
    }, 120_000);

    test('two attackers: it stays on the protection against the stronger and does not switch to and fro', async () => {
        for (const lag of LAGS) {
            const foes = [
                { at: NEAR, style: 'magic' as const, level: 110, max: 20 },
                { at: { x: 3242, z: 3716 }, style: 'melee' as const },
            ];
            const r = await fight({ foes, lag });
            expect(r.clicks.length).toBeLessThanOrEqual(2);
            expect(r.clicks.at(-1)).toBe('Protect from Melee');
        }
    });

    test('no walk is sent between a hold showing and its end', async () => {
        const r = await fight({ foes: [{ ...whip, holds: true }], seed: 3 });
        expect(r.driver.holds.length).toBeGreaterThan(0);
        const told = r.driver.seen.at(-1)!.gameMessages.filter(m => m.text.startsWith('A magical force'));
        expect(told.length).toBeLessThanOrEqual(r.driver.holds.length * 2);
    });

    test('a mage: Protect from Magic; an archer: Protect from Missiles', async () => {
        for (const lag of LAGS) {
            const mage = await fight({ foes: [{ at: NEAR, style: 'magic' }], lag });
            expect([lag, mage.clicks, mage.driver.diedAt]).toEqual([lag, ['Protect from Magic'], null]);
            const archer = await fight({ foes: [{ at: NEAR, style: 'ranged' }], lag });
            expect([lag, archer.clicks, archer.driver.diedAt]).toEqual([lag, ['Protect from Missiles'], null]);
        }
    });

    test('a change of weapon: the other protection, with no off for the first', async () => {
        for (const lag of LAGS) {
            const foes = [{ at: NEAR, style: 'ranged' as const, changes: { after: 12, to: 'melee' as const } }];
            const r = await fight({ foes, lag });
            expect([lag, r.clicks]).toEqual([lag, ['Protect from Missiles', 'Protect from Melee']]);
            expect(r.driver.diedAt).toBeNull();
        }
    });

    test('a lost click is sent again; none undoes one that is only late', async () => {
        for (const lag of LAGS) {
            const r = await fight({ foes: [whip], lag, loses: n => n === 1 });
            expect([lag, r.clicks.length]).toEqual([lag, 2]);
            expect(r.driver.seen.at(-1)!.prayers.prayerPoints).toBeLessThan(80);
            expect(Math.max(...bare(r.driver))).toBeLessThanOrEqual(3 + lag);
        }
    });

    test('no points: no click, it eats and runs', async () => {
        const r = await fight({ foes: [whip], points: 0 });
        expect(r.clicks).toEqual([]);
        expect(r.sends.some(x => x.startsWith('Eat'))).toBe(true);
        expect(r.result.code).toBe('attacked');
    });

    test('a box open: the click closes it and the attack is answered as fast', async () => {
        for (const lag of LAGS) {
            const r = await fight({ foes: [whip], lag, edit: boxOpen });
            expect([lag, r.clicks, r.driver.diedAt]).toEqual([lag, ['Protect from Melee'], null]);
            expect(Math.max(...bare(r.driver))).toBeLessThanOrEqual(lag + 1);
        }
    });

    test('runes held: a teleport at level 20 and not before, a hold or not', async () => {
        const items = [
            { name: 'Law rune', count: 1 },
            { name: 'Air rune', count: 5 },
        ];
        for (const lag of LAGS) {
            const foes = [{ ...whip, at: { x: 3240, z: 3692 }, holds: true }];
            const r = await fight({ at: { x: 3240, z: 3690 }, foes, items, magic: 60, lag, seed: 2 });
            expect([lag, r.driver.diedAt, r.driver.at]).toEqual([lag, null, { x: 2757, z: 3478 }]);
            const cast = r.driver.commands.findIndex(c => c.type === 'send' && c.action.type === 'clickComponent');
            expect(cast).toBeGreaterThan(0);
        }
    });

    test('a passer-by with no skull, and a skulled one out of his level range, change nothing', async () => {
        const r = await fight({ foes: [{ at: NEAR, style: 'melee', level: 40 }], combat: 125 }, undefined, 40);
        expect([r.clicks, r.result.status]).toEqual([[], 'done']);
    });

    test('goes-on: the run goes on once he is shaken off; own-way: the walk is left to the task', async () => {
        const on = await fight({ foes: [whip] }, 'goes-on', 200);
        expect(on.result.status).toBe('done');
        expect(on.driver.diedAt).toBeNull();
        const own = await fight({ foes: [whip] }, 'own-way', 60);
        expect(own.driver.commands.some(c => c.type === 'send' && c.action.type === 'walkTo')).toBe(false);
        expect(own.clicks).toEqual(['Protect from Melee']);
    });

    test('the protection left on is told to the next run', async () => {
        const r = await fight({ foes: [whip] });
        expect(r.driver.seen.at(-1)!.tick - r.driver.hits.at(-1)!.tick).toBeGreaterThanOrEqual(PLAYER_QUIET_TICKS - 1);
        expect(r.driver.seen.at(-1)!.prayers.activePrayers[14]).toBe(false);
    });
});

const of = (weaponName: string) => weaponStyle({ weaponName });
test('weaponStyle reads what he holds', () => {
    for (const n of ['Magic shortbow', 'Crossbow', 'Rune knife(p)', 'Adamnt thrownaxe', 'Black dart'])
        expect(of(n)).toBe('ranged');
    for (const n of ['Staff of saradomin', 'Mystic fire staff', 'Air battlestaff']) expect(of(n)).toBe('magic');
    for (const n of ['Abyssal whip', 'Dragon dagger(p++)', 'Rune battleaxe', 'Unarmed']) expect(of(n)).toBe('melee');
});

/** A flee from the edge of the Wilderness with an attacker beside the bot. */
const fleeTo = async (to: { x: number; z: number }) => {
    const driver = new PvpDriver({
        at: { x: 3105, z: 3560 },
        foes: [{ at: { x: 3106, z: 3561 }, style: 'melee' }],
    });
    const params = { to, wilderness: true, flee: true, tolerance: 4 };
    const r = await simulate(travel, { driver, params, stops: [{ kind: 'ticks', ticks: 200 }] });
    return { ...r.result, at: driver.at };
};

test('travel to a place outside the Wilderness goes on to it after an attack; one that leads in ends', async () => {
    const out = await fleeTo({ x: 3094, z: 3492 });
    expect([out.status, out.reason]).toEqual(['done', expect.stringContaining('arrived')]);
    const into = await fleeTo({ x: 3105, z: 3700 });
    expect([into.status, into.code]).toEqual(['failed', 'attacked']);
    expect(into.at.z).toBeLessThan(3560);
});
