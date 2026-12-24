// The yew longbow plan: which phase the pack and bank call for, and when it ends.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { xpForLevel } from '../../lib/xp';
import plan, { yewAlch } from '../../plans/yew-alch';
import { withIntents } from '../stock';

interface Opts {
    bows?: number;
    unstrung?: number;
    logs?: number;
    strings?: number;
    natures?: number;
    coins?: number;
    bank?: Record<string, number>;
    free?: number;
    staff?: boolean;
    fires?: number;
    level?: number;
    /** The phase run last; null at a start. */
    last?: string | null;
    /** Pack items beyond the kit. */
    extra?: string[];
    fletchXp?: number;
    /** At the Catherby bank; else at the trees. */
    atBank?: boolean;
}
const held = (id: number, n: number) => Array.from({ length: n }, () => ({ id, name: 'Yew longbow', count: 1 }));
const view = ({
    bows = 0,
    unstrung = 0,
    logs = 0,
    strings = 0,
    natures = 100,
    coins = 0,
    bank = {},
    free = 10,
    staff = true,
    fires = 0,
    level = 70,
    atBank = true,
    last = 'bank',
    extra = [],
    fletchXp = 0,
}: Opts): PlanView => {
    const names: Record<string, number> = {
        'Yew logs': logs,
        'Bow string': strings,
        'Nature rune': natures,
        'Fire rune': fires,
    };
    const inv = withIntents(n => names[n] ?? extra.filter(e => e === n).length);
    return {
        state: {
            inventory: [...held(855, bows), ...held(66, unstrung), ...extra.map(name => ({ id: 0, name, count: 1 }))],
            skills: [{ name: 'Fletching', experience: fletchXp }],
            equipment: staff ? [{ name: 'Staff of fire' }] : [],
        },
        inv,
        held: inv,
        bank: withIntents(n => bank[n]),
        coins,
        free,
        full: free === 0,
        level: () => level,
        within: () => atBank,
        worn: () => 0,
        count: () => 0,
        last: last === null ? null : { phase: last },
    } as unknown as PlanView;
};
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const params = (name: string, v: PlanView) =>
    (plan.phases.find(p => p.name === name)!.params as (v: PlanView) => Record<string, unknown>)(v);

describe('yew-alch: the place', () => {
    test("chops Catherby's yews and banks at Catherby, wherever it starts", () => {
        const chop = plan.phases.find(p => p.name === 'chop')!;
        expect(typeof chop.params === 'function' ? null : chop.params).toMatchObject({
            area: { x: 2761, z: 3431, radius: 11 },
        });
        const bank = { area: { x: 2809, z: 3441 } };
        expect(params('bank', view({}))).toMatchObject(bank);
        expect(params('clear-pack', view({ last: null }))).toMatchObject(bank);
        expect(plan.phases.find(p => p.name === 'to-bank')!.params).toMatchObject({ to: { x: 2809, z: 3441 } });
    });
    test('a restart at the trees goes on with the strings held, chopping what they still need', () => {
        const v = view({ last: null, strings: 10, bows: 3, atBank: false, extra: ['Bow string'] });
        expect(first(v)).toBe('clear-pack');
        expect(first(view({ last: 'clear-pack', strings: 10, bows: 3, atBank: false }))).toBe('chop');
    });
});

describe('yew-alch: the trip', () => {
    test('an unworn staff is put on first', () => expect(first(view({ staff: false }))).toBe('wear-staff'));
    test('with no staff owned it casts from Fire runes, and banks the bows and Natures once they are out', () => {
        const none = { staff: false, extra: [] as string[] };
        const runes = (n: number, banked: number) => ({
            ...none,
            fires: n,
            bank: { 'Staff of fire': 0, 'Fire rune': banked },
        });
        expect(first(view({ ...runes(100, 0), bows: 6 }))).toBe('alch-excess');
        expect(first(view({ ...runes(0, 100), bows: 6, strings: 9 }))).toBe('bank');
        expect(params('bank', view(runes(0, 100))).withdraw).toContainEqual(
            expect.objectContaining({ item: 'Fire rune' }),
        );
        const out = view({ ...runes(3, 0), bows: 6 });
        expect(first(out)).toBe('bank');
        expect(params('bank', out).deposit).toEqual([{ item: 'Yew longbow' }, { item: 'Nature rune' }]);
        // and no trip for the Natures it has just banked
        expect(
            first(
                view({
                    ...runes(3, 0),
                    natures: 0,
                    strings: 9,
                    bank: { 'Staff of fire': 0, 'Fire rune': 0, 'Nature rune': 90 },
                }),
            ),
        ).toBe('chop');
    });
    test('with no strings held it banks', () => expect(first(view({}))).toBe('bank'));
    test('with more strings than bows and logs it chops', () =>
        expect(first(view({ strings: 10, logs: 3 }))).toBe('chop'));
    test('logs matching the strings are cut, without standing stringing', () => {
        const v = view({ strings: 10, logs: 10 });
        expect(first(v)).toBe('cut');
        expect(params('cut', v).string).toBe(false);
    });
    test('a full pack is cut and strung standing, to free the string slots', () => {
        const v = view({ strings: 10, logs: 4, free: 0 });
        expect(first(v)).toBe('cut');
        expect(params('cut', v).string).toBe(true);
    });
    test('a full pack of unstrung bows and strings is strung', () =>
        expect(first(view({ strings: 10, unstrung: 4, free: 0 }))).toBe('string'));
    test('a trip over at the trees walks to the bank, stringing and alching on the way', () => {
        expect(first(view({ bows: 5, unstrung: 3, strings: 3, atBank: false }))).toBe('to-bank');
    });
    test('at the bank, the bows over the few kept for the walk back are alched', () => {
        const v = view({ bows: 10 });
        expect(first(v)).toBe('alch-excess');
        expect(params('alch-excess', v).count).toBe(6);
    });
    test('with few bows it banks, taking strings that leave slots for logs and every nature rune', () => {
        const v = view({ bows: 3 });
        expect(first(v)).toBe('bank');
        expect(params('bank', v).withdraw).toEqual([
            { best: 'axe', where: { tier: { min: 6 } } },
            { item: 'Bow string', count: 16, upTo: true },
            { item: 'Nature rune', count: 1_000_000, upTo: true },
        ]);
    });
    test('out of strings everywhere, the bows left are alched', () =>
        expect(first(view({ bows: 3, bank: { 'Bow string': 0 } }))).toBe('alch-rest'));
});

describe('yew-alch: the start', () => {
    test('leftovers are banked before anything else, the kit, bows and coins kept', () => {
        const v = view({ last: null, extra: ['Willow logs', 'Bow string', 'Knife', 'Adamant axe', 'Steel axe'] });
        expect(first(v)).toBe('clear-pack');
        expect(params('clear-pack', v).depositAllExcept).toEqual([
            'Knife',
            'Staff of fire',
            'Nature rune',
            'Yew longbow',
            'Coins',
            'Adamant axe',
        ]);
    });
    test('after the staff is put on, too', () =>
        expect(first(view({ last: 'wear-staff', extra: ['Dramen staff'] }))).toBe('clear-pack'));
    test('not in the middle of a run, nor with a clean pack', () => {
        expect(first(view({ last: 'chop', extra: ['Yew logs'] }))).not.toBe('clear-pack');
        expect(first(view({ last: null, bows: 3, extra: ['Knife'] }))).not.toBe('clear-pack');
    });
});

describe('yew-alch: the end', () => {
    test('at the level', () => expect(plan.until!(view({ level: 99 }))).toBe(true));
    test('at the coin target, pack and bank together', () => {
        const target = yewAlch({ coins: 1000 });
        expect(target.until!(view({ coins: 600, bank: { Coins: 399 } }))).toBe(false);
        expect(target.until!(view({ coins: 600, bank: { Coins: 400 } }))).toBe(true);
    });
    test('a made bow count ends only once the bows are alched', () => {
        const target = yewAlch({ bows: 300 });
        const end = xpForLevel(70) + 300 * 3750;
        const v = view({ level: 99, fletchXp: end, bows: 7, atBank: false });
        expect(target.until!(v)).toBe(false);
        expect(target.phases.find(p => !p.when || p.when(v))?.name).toBe('alch-rest');
    });
    test('a bow count holds past the level until the XP of that many bows', () => {
        const target = yewAlch({ bows: 300 });
        const end = 133_230 + 300 * 3750;
        expect(target.until!(view({ level: 99, fletchXp: end - 1 }))).toBe(false);
        expect(target.until!(view({ level: 99, fletchXp: end }))).toBe(true);
        expect(target.until!(view({ level: 98, fletchXp: end }))).toBe(false);
        expect(target.until!(view({ level: 99, bank: { 'Bow string': 0 } }))).toBe(true);
        expect(target.until!(view({ level: 99, natures: 0, bank: { 'Nature rune': 0 } }))).toBe(true);
        expect(target.until!(view({ level: 99, bows: 2, bank: { 'Bow string': 0 } }))).toBe(false);
    });
    test('coins held are deposited with the strings and runes taken', () => {
        expect(params('bank', view({ coins: 500 })).deposit).toEqual([{ item: 'Coins' }]);
        expect(params('bank', view({})).deposit).toEqual([]);
    });
    test('out of strings with no bow left, the plan fails rather than ends done', () => {
        const holds = plan.requires!['Bow strings held or banked, or bows left to alch']!;
        const out = view({ bank: { 'Bow string': 0 } });
        expect(plan.until!(out)).toBe(false);
        expect(holds(out)).toBe(false);
        expect(holds(view({ bows: 1, bank: { 'Bow string': 0 } }))).toBe(true);
        expect(holds(view({ strings: 1, bank: { 'Bow string': 0 } }))).toBe(true);
        expect(holds(view({ logs: 1, bank: { 'Bow string': 0 } }))).toBe(true);
    });
    test('with no nature rune the plan goes on to its level, banking the bows', () => {
        const none = { natures: 0, bank: { 'Nature rune': 0 } };
        expect(plan.until!(view(none))).toBe(false);
        expect(plan.until!(view({ ...none, level: 99 }))).toBe(true);
        const v = view({ ...none, bows: 8 });
        const banking = plan.phases.find(p => p.name === 'bank')!;
        expect(first(v)).toBe('bank');
        const sent = (banking.params as (v: PlanView) => { deposit: { item: string }[] })(v);
        expect(sent.deposit).toContainEqual({ item: 'Yew longbow' });
    });
    test('a bank with no rune is not asked for one each loop', () =>
        expect(first(view({ natures: 0, strings: 8, bank: { 'Nature rune': 0 } }))).toBe('chop'));
    test('not while the bank is unseen', () => {
        const unseen = view({ natures: 0 });
        for (const holds of Object.values(plan.requires!).slice(-2)) expect(holds(unseen)).toBe(true);
    });
});

describe('yew-alch: the axe', () => {
    test('a better one banked is swapped for the one held', () => {
        const v = view({ strings: 8, extra: ['Steel axe'], bank: { 'Adamant axe': 1 } });
        expect(first(v)).toBe('bank');
        expect(params('bank', v).withdraw).toContainEqual({ best: 'axe', where: { tier: { min: 6 } } });
    });
    test('not when the best is held', () => {
        const v = view({ strings: 8, extra: ['Adamant axe'], bank: { 'Steel axe': 1 } });
        expect(first(v)).toBe('chop');
    });
});

describe('yew-alch: tick3', () => {
    const target = yewAlch({ tick3: true });
    const chop = target.phases.find(p => p.name === 'chop')!;
    const next = (v: PlanView) => target.phases.find(p => !p.when || p.when(v))!;
    test('cuts its plain Logs, keeps them, and chops on the beat without casting', () => {
        expect(target.phases.map(p => p.name)).toContain('beat-logs');
        expect(typeof chop.params === 'function' ? null : chop.params).toMatchObject({ tick3: true });
        expect(chop.carry).toBeUndefined();
        const v = view({ last: null, extra: ['Logs'] });
        expect(next(v).name).not.toBe('clear-pack');
    });
    test('its Logs come out of the bank with the strings, and are cut when it has none', () => {
        const at = view({ last: 'clear-pack', bank: { Logs: 15 } });
        expect(next(at).name).toBe('bank');
        const { withdraw } = (next(at).params as (v: PlanView) => { withdraw: unknown[] })(at);
        expect(withdraw).toContainEqual(expect.objectContaining({ item: 'Logs', upTo: true }));
        const kit = { strings: 15, extra: ['Knife', 'Adamant axe'] };
        expect(next(view({ ...kit, atBank: false })).name).toBe('beat-logs');
        expect(next(view({ ...kit, extra: [...kit.extra, 'Logs'] })).name).toBe('chop');
    });
    test('off by default', () => expect(yewAlch().kit!.map(k => k.item)).not.toContain('Logs'));
});
