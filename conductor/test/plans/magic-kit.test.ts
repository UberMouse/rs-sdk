// magic-kit: what it asks Zaff and Aubury for with the staffs there are, that it asks each once, and which kits will do.
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import { xpForLevel } from '../../lib/xp';
import plan, { KIT_COINS, kitCoins, runesShort } from '../../plans/magic-kit';
import { kitReady } from '../../plans/magic-paladins';
import { type World, world } from '../world';

const AIR = 'Staff of air';
const FIRE = 'Staff of fire';
/** After the opening: the runes of the starting kit banked, the quests' casts off them. */
const LEFT = { 'Air rune': 19, 'Mind rune': 15 };
const account = world()
    .player({ at: { x: 3269, z: 3167 }, hp: 31, maxHp: 31 })
    .skill('Magic', 1, 0);
const view = (bank: Record<string, number> | null, ran: string[] = [], w: World = account) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: ran.includes(p.name) ? 1 : 0 }])) as never,
        last: null,
        bank: bank && new Map(Object.entries({ Coins: 0, ...LEFT, ...bank })),
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
    });
const next = (v: ReturnType<typeof view>) =>
    plan.until!(v) ? 'done' : plan.phases.find(p => !p.when || p.when(v))?.name;
const short = (bank: Record<string, number>) => Object.fromEntries(runesShort(view(bank)).map(r => [r.item, r.count]));

describe('magic-kit', () => {
    test('the coins, Zaff, Aubury, the bank, each once however bare the shelves', () => {
        expect(next(view(null))).toBe('coins');
        expect(next(view({}, ['coins']))).toBe('zaff');
        expect(next(view({}, ['coins', 'zaff']))).toBe('aubury');
        expect(next(view({}, ['coins', 'zaff', 'aubury']))).toBe('done');
        const bought = account.inv(AIR, 1, { id: 1381 }).inv('Fire rune', 40);
        expect(next(view({}, ['coins', 'zaff', 'aubury'], bought))).toBe('stash');
    });

    test('a restart with the staffs in the pack goes to Aubury, and with all of it to the bank', () => {
        const staffs = account.inv(AIR, 1, { id: 1381 }).inv(FIRE, 1, { id: 1387 });
        expect(next(view({}, ['coins'], staffs))).toBe('aubury');
        expect(next(view({}, ['coins'], staffs.inv('Air rune', 166).inv('Fire rune', 220)))).toBe('stash');
    });

    test('both staffs: about 165 Air and 220 Fire; the Staff of air alone: Fire only', () => {
        expect(short({ [AIR]: 1, [FIRE]: 1 })).toEqual({ 'Fire rune': 220, 'Air rune': 166 });
        expect(short({ [AIR]: 1 })).toEqual({ 'Fire rune': 220 });
    });

    test('without a Staff of air: the Air runes for every bolt, and those do', () => {
        for (const staffs of [{ [FIRE]: 1 }, {}] as Record<string, number>[]) {
            const { 'Air rune': air, 'Fire rune': fire = 0 } = short(staffs);
            expect(Object.keys(short(staffs))[0]).toBe('Air rune');
            expect(kitReady(view({ ...staffs, 'Air rune': 19 + air!, 'Fire rune': fire }))).toBe(true);
            expect(air).toBeLessThan(600);
        }
    });

    test.each([
        ['nothing at all', {}, false],
        ['the Staff of air, no rune', { [AIR]: 1 }, true],
        ['the Staff of air, no Fire', { [AIR]: 1, 'Air rune': 184 }, true],
        ['both staffs, no rune', { [AIR]: 1, [FIRE]: 1 }, true],
        ['the Staff of fire, no Air', { [FIRE]: 1, 'Fire rune': 220 }, false],
        ['no staff, half the Air', { 'Air rune': 184, 'Fire rune': 220 }, false],
    ] as [string, Record<string, number>, boolean][])('%s: will it do', (_, bank, ready) => {
        expect(kitReady(view(bank))).toBe(ready);
        expect(kitCoins(view(bank)) === 0).toBe(ready);
    });

    test('its coins: all, less by a staff that does not do alone, none once Magic is 66', () => {
        expect(kitCoins(view({}))).toBe(KIT_COINS);
        expect(kitCoins(view({ [FIRE]: 1 }))).toBe(KIT_COINS - 1_500);
        expect(kitCoins(view({}, [], account.skill('Magic', 66, xpForLevel(66))))).toBe(0);
    });

    test('the Mind runes a death took are bought again, and paid for; with the tutorial\u2019s 15 none are', () => {
        const both = { [AIR]: 1, [FIRE]: 1, 'Air rune': 185, 'Fire rune': 220 };
        for (const level of [1, 12]) {
            const w = account.skill('Magic', level, level === 1 ? 0 : xpForLevel(level));
            const lost = view({ ...both, 'Mind rune': 0 }, [], w);
            expect(kitReady(lost)).toBe(false);
            expect(runesShort(lost)).toEqual([{ item: 'Mind rune', count: 20 }]);
            expect(kitCoins(lost)).toBe(KIT_COINS - 3_000 + 100);
            expect(kitReady(view({ ...both, 'Mind rune': 20 }, [], w))).toBe(true);
        }
        expect(runesShort(view(both))).toEqual([]);
        expect(kitCoins(view({}))).toBe(KIT_COINS);
        const bolts = account.skill('Magic', 20, xpForLevel(20));
        expect(runesShort(view({ ...both, 'Mind rune': 0 }, [], bolts))).toEqual([]);
    });

    test('it waits at neither counter, and takes what there is', () => {
        for (const name of ['zaff', 'aubury']) {
            const { params } = plan.phases.find(p => p.name === name)!;
            const p = (params as (v: unknown) => { patience: number; buy: { minCount: number }[] })(view({}));
            expect(p.patience).toBe(0);
            expect(p.buy.length).toBe(2);
            expect(p.buy.every(b => b.minCount === 0)).toBe(true);
        }
    });
});
