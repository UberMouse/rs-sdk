// Which moves a visit makes with the bank open: which row a name takes, the kit, notes, all in one send and the walk out.
import { BOW, wornAt } from '../../lib/intents';
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { type TimelineOptions } from '../../core/drivers/timeline';
import bank from '../../tasks/bank';
import { bankReact, walking } from '../react';
import { simulate, type Simulation, logged } from '../simulate';
import { type World, world } from '../world';
import {
    AREA,
    BOOTH,
    OPEN,
    CLOSE,
    BANK_CONTENTS,
    react,
    standing,
    carrying,
    hurtOnLanding,
    sentAs,
    refusal,
} from '../bank-visit';

describe('bank: one name in several bank slots', () => {
    const HERBS = [
        { name: 'Herb', count: 6, id: 199 },
        { name: 'Herb', count: 10, id: 201 },
        { name: 'Herb', count: 10, id: 203 },
    ];
    const herbReact = bankReact(HERBS);

    test('upTo takes from every slot until count is met', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Herb', count: 25, upTo: true }] },
            timeline: standing.series(1),
            react: herbReact,
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ Herb: 25 });
        expect(r.result.reason).toBe('finish: all 1 bank operations made');
    });

    test('upTo takes the sum when the slots hold fewer than count', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Herb', count: 100, upTo: true }] },
            timeline: standing.series(1),
            react: herbReact,
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ Herb: 26 });
        expect(r.result.reason).toBe('finish: all 1 bank operations made; up to: Herb 26/100');
    });

    test('a non-upTo entry is met by the sum, and fails only when the sum is short', async () => {
        const met = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Herb', count: 25 }] },
            timeline: standing.series(1),
            react: herbReact,
        });
        expect(met.result.status).toBe('done');
        expect(met.result.inventoryDelta).toEqual({ Herb: 25 });
        const short = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Herb', count: 27 }] },
            timeline: standing.series(1),
            react: herbReact,
        });
        expect(short.result.reason).toBe('operate: bank holds 26 Herb, need 27');
    });
});

/** The task run with `params` at the bank from `w`, whose actions `answer` plays. */
const atBank = (params: object, w: World, answer: TimelineOptions['react']) =>
    simulate(bank, { params: { area: AREA, ...params }, timeline: w.series(1), react: answer });

describe('bank: an intent', () => {
    const AXE = { best: 'axe' };
    const IDS = { 'Bronze axe': 1351, 'Steel axe': 1353, 'Adamant axe': 1357, 'Rune axe': 1359 };
    type Axe = keyof typeof IDS;
    const axes = (...names: Axe[]) => bankReact(names.map(name => ({ name, count: 1, id: IDS[name] })));
    const holding = (w: World, ...names: Axe[]) => names.reduce((x, n) => x.inv(n, 1, { id: IDS[n] }), w);

    test('takes the best one banked, and only that', async () => {
        const r = await atBank({ withdraw: [AXE] }, standing, axes('Bronze axe', 'Adamant axe', 'Steel axe'));
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ 'Adamant axe': 1 });
    });
    test('a better one takes the place of the one in the pack, in a full pack too', async () => {
        const full = holding(standing, 'Steel axe').inv('Logs', 27);
        const r = await atBank({ withdraw: [AXE] }, full, axes('Adamant axe'));
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ 'Steel axe': -1, 'Adamant axe': 1 });
    });
    test('nothing moves when the one held or worn is the best', async () => {
        for (const w of [holding(standing, 'Rune axe'), standing.equipment({ name: 'Rune axe', id: 1359 })]) {
            const r = await atBank({ withdraw: [AXE] }, w, axes('Adamant axe'));
            expect(r.result.status).toBe('done');
            expect(r.sends).toEqual([OPEN, CLOSE]);
        }
    });
    test('none good enough, or no room for one: skipped, not failed', async () => {
        const poor = await atBank(
            { withdraw: [{ ...AXE, where: { tier: { min: 6 } } }] },
            standing,
            axes('Bronze axe'),
        );
        expect(poor.result.status).toBe('done');
        expect(poor.result.inventoryDelta).toEqual({});
        const full = await atBank({ withdraw: [AXE] }, standing.inv('Logs', 28), axes('Rune axe'));
        expect(full.result.status).toBe('done');
        expect(full.result.reason).toContain('Rune axe skipped (no free inventory slot)');
    });
    test('kept, the best one held stays and a worse one goes in', async () => {
        const w = holding(standing, 'Bronze axe', 'Steel axe').inv('Logs', 2);
        const r = await atBank({ depositAllExcept: [AXE] }, w, axes());
        expect(r.result.inventoryDelta).toEqual({ 'Bronze axe': -1, Logs: -2 });
    });
    test('a better amulet takes the place of the amulet, not of the rest of the gear', async () => {
        const w = standing.inv('Amulet of accuracy', 1, { id: 1478 }).inv('Mithril platebody', 1, { id: 1121 });
        const r = await atBank(
            { withdraw: [wornAt('neck', 'firegiant')] },
            w.skill('Attack', 60).skill('Strength', 60),
            bankReact([{ name: 'Amulet of power', count: 1, id: 1731 }]),
        );
        expect(r.result.inventoryDelta).toEqual({ 'Amulet of accuracy': -1, 'Amulet of power': 1 });
    });
    describe('filled up to a count', () => {
        const fish = bankReact([
            { name: 'Shark', count: 2, id: 385 },
            { name: 'Trout', count: 20, id: 333 },
        ]);
        const fill = { best: 'food', where: { sure: { min: 7 } } };
        test('several kinds, the best first, what is held counted', async () => {
            const w = standing.inv('Trout', 1, { id: 333 });
            const r = await atBank({ withdraw: [{ fill, count: 5 }] }, w, fish);
            expect(r.result.status).toBe('done');
            expect(r.result.inventoryDelta).toEqual({ Shark: 2, Trout: 2 });
        });
        test('after a deposit of the same food, of what is banked then', async () => {
            const w = standing.inv('Trout', 9, { id: 333 }).inv('Logs', 19);
            const r = await atBank({ depositAllExcept: [], withdraw: [{ fill, count: 5 }] }, w, fish);
            expect(r.result.inventoryDelta).toEqual({ Logs: -19, Trout: -6, Shark: 2 });
        });
        test('as many as the pack has room for, and the bank has: short is said, not failed', async () => {
            const full = await atBank({ withdraw: [{ fill, count: 5 }] }, standing.inv('Logs', 25), fish);
            expect(full.result.inventoryDelta).toEqual({ Shark: 2, Trout: 1 });
            expect(full.result.reason).toContain('food 3/5');
            const none = await atBank({ withdraw: [{ fill, count: 5 }] }, standing, bankReact([]));
            expect(none.result.status).toBe('done');
            expect(none.result.reason).toContain('food skipped (bank held none)');
        });
        test('as a kit entry with a count too, and too few of it all fails', async () => {
            const held = standing.inv('Trout', 1, { id: 333 });
            const r = await atBank({ kit: [{ item: fill, count: 8 }] }, held, fish);
            expect(r.result.status).toBe('done');
            expect(r.result.inventoryDelta).toEqual({ Shark: 2, Trout: 5 });
            // a pack with room for some of it makes room for all of it
            const tight = await atBank({ kit: [{ item: fill, count: 8 }] }, held.inv('Coal', 25, { id: 453 }), fish);
            expect(tight.result.status).toBe('done');
            expect(tight.result.inventoryDelta).toMatchObject({ Shark: 2, Trout: 5 });
            const short = await atBank({ kit: [{ item: fill, count: 24 }] }, held, fish);
            expect(short.result.status).toBe('failed');
            expect(short.result.reason).toContain('23 food (sure 7 or more) held and banked, need 24');
            const none = await atBank({ kit: [{ item: fill, count: 2, optional: true }] }, standing, bankReact([]));
            expect(none.result.status).toBe('done');
        });
        test('as a kit entry with a `least`, all there is of it, and only fewer than that fails', async () => {
            const held = standing.inv('Trout', 1, { id: 333 });
            const all = await atBank({ kit: [{ item: fill, count: 24, least: 23 }] }, held, fish);
            expect(all.result.status).toBe('done');
            expect(Object.values(all.result.inventoryDelta).reduce((a, b) => a + b)).toBe(22);
            const few = await atBank({ kit: [{ item: fill, count: 26, least: 24 }] }, held, fish);
            expect(few.result.reason).toContain('held and banked, need 24');
        });
        test('an unstrung bow is no bow, banked or in the pack', async () => {
            const [unstrung, strung] = [
                { name: 'Yew shortbow', count: 3, id: 68 },
                { name: 'Yew shortbow', count: 1, id: 857 },
            ];
            const held = standing.inv('Shortbow', 1, { id: 841 }).skill('Ranged', 60);
            const none = await atBank({ withdraw: [BOW] }, held, bankReact([unstrung]));
            expect(none.result.status).toBe('done');
            expect(none.result.inventoryDelta).toEqual({});
            const r = await atBank({ withdraw: [BOW] }, held, bankReact([unstrung, strung]));
            expect(r.result.inventoryDelta).toEqual({ Shortbow: -1, 'Yew shortbow': 1 });
        });
        test('what is left for later stays', async () => {
            const leave = [{ item: 'Trout', count: 18 }];
            const r = await atBank({ withdraw: [{ fill, count: 9, leave }] }, standing, fish);
            expect(r.result.inventoryDelta).toEqual({ Shark: 2, Trout: 2 });
        });
    });
    test('as a kit entry it takes the best, whatever the stock of the others', async () => {
        const stocked = bankReact([
            { name: 'Bronze axe', count: 7, id: IDS['Bronze axe'] },
            { name: 'Adamant axe', count: 1, id: IDS['Adamant axe'] },
        ]);
        const r = await atBank({ kit: [{ item: AXE }] }, standing, stocked);
        expect(r.result.inventoryDelta).toEqual({ 'Adamant axe': 1 });
    });
});

describe('bank: kit', () => {
    const KIT_BANK = [
        { name: 'Steel axe', count: 1, id: 1353 },
        { name: 'Bronze axe', count: 1 },
        { name: 'Knife', count: 1 },
        { name: 'Coins', count: 500 },
        { name: 'Logs', count: 9 },
    ];
    const kitReact = bankReact(KIT_BANK);
    const AXE = '(^|\\s)axe$';
    const run = (kit: unknown, w: World = standing, extra: object = {}) =>
        simulate(bank, { params: { kit, ...extra }, timeline: w.series(1), react: kitReact });

    test('withdraws what is held short of, as many as it lacks, and nothing it holds', async () => {
        const r = await run(
            [{ item: '^Knife$' }, { item: '^Coins$', count: 200 }, { item: AXE }],
            standing.inv('Coins', 120, { id: 995 }).inv('Knife', 1),
        );
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, ...Array(8).fill('withdraw Coins'), 'withdraw Steel axe', CLOSE]);
        expect(r.result.inventoryDelta).toEqual({ Coins: 80, 'Steel axe': 1 });
    });

    test("an unstrung bow in the pack (the strung one's name) is not the bow held: the banked one is withdrawn", async () => {
        const bows = bankReact([{ name: 'Magic shortbow', count: 1, id: 861 }]);
        const w = standing.inv('Magic shortbow', 1, { options: [], id: 72 });
        const r = await simulate(bank, {
            params: { kit: [{ item: '^Magic shortbow$' }] },
            timeline: w.series(1),
            react: bows,
        });
        expect(r.result.status).toBe('done');
        expect(sentAs(r, 'withdraw Magic shortbow')).toHaveLength(1);
    });

    test('a worn item counts as held', async () => {
        const r = await run([{ item: AXE }], standing.equipment({ name: 'Rune axe', id: 1359 }));
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, CLOSE]);
    });

    test('a pack with no room deposits a non-kit item (not a kept one) for each slot it needs', async () => {
        let full = standing.inv('Shrimps', 1).inv('Bones', 1);
        for (let i = 0; i < 26; i++) full = full.inv(`Junk ${i}`, 1, { id: 20_000 + i });
        const r = await run([{ item: AXE }, { item: '^Knife$' }], full, { keep: ['^Junk 2[45]$'] });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([
            OPEN,
            'deposit Junk 23',
            'withdraw Steel axe',
            'deposit Junk 22',
            'withdraw Knife',
            CLOSE,
        ]);
    });

    test('fails naming the shortfall when the bank lacks the item', async () => {
        const r = await run([{ item: '^Needle$' }]);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('kit: bank holds 0 ^Needle$, need 1 more (held 0)');
        expect(r.sends).toEqual([OPEN, CLOSE]);
    });

    test('an optional entry the bank lacks is skipped, one it has is withdrawn, a non-optional one still fails', async () => {
        const skipped = await run([{ item: '^Needle$', optional: true }, { item: '^Knife$' }]);
        expect(skipped.result.status).toBe('done');
        expect(skipped.sends).toEqual([OPEN, 'withdraw Knife', CLOSE]);
        const fetched = await run([{ item: '^Knife$', optional: true }]);
        expect(fetched.result.status).toBe('done');
        expect(fetched.sends).toEqual([OPEN, 'withdraw Knife', CLOSE]);
        const required = await run([{ item: '^Needle$', optional: false }]);
        expect(required.result.status).toBe('failed');
        // a row that exists but holds too few still fails
        const few = await run([{ item: '^Logs$', count: 12, optional: true }]);
        expect(few.result.reason).toContain('kit: bank holds 9 ^Logs$');
    });

    // taken out to the last, an item keeps its row in the bank
    test.each([
        ['an optional', true, 'done'],
        ['a required', false, 'failed'],
    ] as const)('%s item the bank lists at 0', async (_, optional, status) => {
        const r = await simulate(bank, {
            params: { kit: [{ item: '^Needle$', optional }, { item: '^Knife$' }] },
            timeline: standing.series(1),
            react: bankReact([...KIT_BANK, { name: 'Needle', count: 0 }]),
        });
        expect(r.result.status).toBe(status);
        expect(r.sends.includes('withdraw Knife')).toBe(optional);
    });

    test('with a `least`, a named item is taken as far as it goes', async () => {
        const r = await run([{ item: '^Logs$', count: 12, least: 9 }]);
        expect(r.result).toMatchObject({ status: 'done', inventoryDelta: { Logs: 9 } });
        const few = await run([{ item: '^Logs$', count: 12, least: 10 }]);
        expect(few.result.reason).toContain('kit: bank holds 9 ^Logs$, need 10 more (held 0)');
    });

    test('fails when the bank holds fewer than the count lacks', async () => {
        const r = await run([{ item: '^Logs$', count: 12 }]);
        expect(r.result.reason).toContain('kit: bank holds 9 ^Logs$, need 12 more (held 0)');
    });

    test('fails when the pack is full of kit and kept items alone', async () => {
        let full = standing;
        for (let i = 0; i < 28; i++) full = full.inv(`Junk ${i}`, 1, { id: 20_000 + i });
        const r = await run([{ item: '^Knife$' }], full, { keep: ['^Junk'] });
        expect(r.result.reason).toContain('kit: no room for Knife x1 and nothing to deposit');
    });

    test('a stackable kit item needs no slot in a full pack that holds none of it', async () => {
        let full = standing;
        for (let i = 0; i < 28; i++) full = full.inv(`Junk ${i}`, 1, { id: 20_000 + i });
        const r = await run([{ item: '^Coins$', count: 100 }], full);
        expect(r.sends).toEqual([OPEN, 'deposit Junk 27', ...Array(10).fill('withdraw Coins'), CLOSE]);
    });

    test('kit alone is an operation: the empty-params refusal names it', async () => {
        expect((await refusal({})).reason).toContain('nothing to deposit or withdraw');
    });
});

describe('bank: what the walk carried', () => {
    const GRIMY = 199;
    const carry = [{ label: 'clean', use: GRIMY, skill: 'Herblore', level: 1 }];
    const grimy = standing
        .skill('Herblore', 50, 0)
        .inv('Herb', 4, { id: GRIMY, options: [{ text: 'Identify', opIndex: 1 }] });

    test('is worked before the bank opens, and when the game takes none of it the bank run goes on', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, depositAllExcept: [] },
            timeline: grimy.series(1),
            react,
            carry,
        });
        const kinds = r.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : []));
        expect(kinds.lastIndexOf('useInventoryItem')).toBeGreaterThan(0);
        expect(kinds.lastIndexOf('useInventoryItem')).toBeLessThan(kinds.indexOf('interactLoc'));
        expect(r.steps).toEqual(['finish-carried', 'operate', 'finish']);
        expect(logged(r)[0]).toStartWith('held items: stopped');
        expect(r.result.status).toBe('done');
    });

    test('herbs it withdraws are left as they are: they are the next phase to work', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: [{ item: 'Herb', count: 2 }] },
            timeline: standing.skill('Herblore', 50, 0).series(1),
            react: bankReact([{ name: 'Herb', count: 5, id: GRIMY }]),
            carry,
        });
        expect(r.steps).toEqual(['operate', 'finish']);
        expect(r.result.inventoryDelta).toEqual({ Herb: 2 });
    });
});

/** What the pack holds at the end, by id. */
const held = (r: Simulation) =>
    r.driver
        .state()
        .inventory.reduce<Record<number, number>>((n, i) => ({ ...n, [i.id]: (n[i.id] ?? 0) + i.count }), {});

describe('bank: withdraw by id', () => {
    const UNF = 'Unfinished potion';
    const contents = [
        { name: UNF, count: 6, id: 91 },
        { name: UNF, count: 2, id: 99 },
        { name: UNF, count: 4, id: 103 },
    ];
    const take = (entry: object) =>
        simulate(bank, {
            params: { area: AREA, withdraw: [{ item: UNF, ...entry }] },
            timeline: standing.series(1),
            react: bankReact(contents),
        });
    test('takes only the ids named, across their rows', async () => {
        const r = await take({ ids: [99, 103], count: 5 });
        expect(r.result.status).toBe('done');
        expect(held(r)).toEqual({ 99: 2, 103: 3 });
        // The whole amount over the rows, not the last row's alone.
        expect(logged(r)[0]).toBe(`withdraw ${UNF} x5: Withdrew ${UNF} x5 across 2 bank slots`);
    });

    test('counts only those ids as banked: short fails, up to takes what there is', async () => {
        expect((await take({ ids: [99], count: 5 })).result.reason).toContain(`bank holds 2 ${UNF}, need 5`);
        const upTo = await take({ ids: [99], count: 5, upTo: true });
        expect(held(upTo)).toEqual({ 99: 2 });
        const none = await take({ ids: [111], count: 5, upTo: true });
        expect(none.result.reason).toContain('skipped (bank held none)');
        expect(held(none)).toEqual({});
    });
});

describe('bank: withdraw as notes', () => {
    const contents = [
        { name: 'Yew longbow', count: 40, id: 855 },
        { name: 'Yew longbow', count: 3, id: 66 },
        { name: 'Nature rune', count: 90, id: 561 },
    ];
    const take = [
        { item: 'Yew longbow', ids: [855], count: 100, upTo: true },
        { item: 'Nature rune', count: 40, upTo: true },
    ];
    test('more than the pack has slots for comes in one slot, only the ids named, beside what stacks anyway', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: take, asNotes: true },
            timeline: standing.inv('Shrimps', 26).series(1),
            react: bankReact(contents),
        });
        expect(r.result.status, r.result.reason).toBe('done');
        expect(r.sends).toContain('withdraw as note');
        const pack = r.driver.state().inventory;
        expect(pack.filter(i => i.name !== 'Shrimps').map(i => [i.id, i.count])).toEqual([
            [856, 40],
            [561, 40],
        ]);
    });

    test('with no slot free for a note the entry is skipped', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, withdraw: take, asNotes: true },
            timeline: standing.inv('Shrimps', 28).series(1),
            react: bankReact(contents),
        });
        expect(r.result.reason).toContain('no free inventory slot');
        expect(r.sends).not.toContain('withdraw Yew longbow');
    });
});

describe('bank: a trip in one send', () => {
    test('a deposit and a withdrawal of one item go in two sends, so the bank has the deposit before it is taken', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, deposit: [{ item: 'Logs' }], withdraw: [{ item: 'Logs', count: 1, upTo: true }] },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', 'withdraw Logs', CLOSE]);
        expect(r.result.inventoryDelta).toEqual({ Logs: -1 });
    });
});

/** A walk click shuts the bank as it sets off, and an equip shuts it as it moves the item from the pack to worn. */
const shut = (s: BotWorldState) => (s.bank.isOpen ? world(s).bank(false).build() : s);

describe('bank: the walk out', () => {
    const WALK = 'walk out of the bank';
    const WIELDABLE = [{ text: 'Wield', opIndex: 2 }];
    const OUT = { x: AREA.x + 6, z: AREA.z };
    const WIELD = 'Wield Bronze axe';
    const walks = walking((action, state) => {
        if (action.type !== 'useInventoryItem') return react(action, state);
        const item = state.inventory.find(i => i.slot === action.slot);
        if (!item || !/^wield/i.test(action.reason)) return react(action, state);
        return s => {
            const next = shut(s);
            const inventory = next.inventory.filter(i => i.id !== item.id);
            if (inventory.length === next.inventory.length) return next;
            return { ...next, inventory, equipment: [...next.equipment, { ...item, slot: next.equipment.length }] };
        };
    });
    const out: TimelineOptions['react'] = (action, state) => {
        const effect = walks(action, state);
        if (action.type !== 'walkTo' || !effect) return effect;
        return s => shut(effect(s));
    };
    const withAxe = [...BANK_CONTENTS, { name: 'Bronze axe', count: 1 }];
    const axeBank: TimelineOptions['react'] = (action, state) =>
        action.type === 'interactLoc' ? bankReact(withAxe)(action, state) : out!(action, state);

    test('the walk goes behind the last bank click in place of the close', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT },
            timeline: carrying.series(1),
            react: out,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK]);
        expect(r.steps).toEqual(['operate', 'finish']);
        expect(sentAs(r, WALK)).toEqual([{ type: 'walkTo', ...OUT, running: true, reason: WALK }]);
    });

    test('a walk the client refuses leaves the close to shut the bank', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT },
            timeline: carrying.series(1),
            react: out,
            respond: a => (a.type === 'walkTo' ? { success: false, message: 'no' } : undefined),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK, CLOSE]);
    });

    test('a walk that leaves the bank open is followed by the close', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT },
            timeline: carrying.series(1),
            react,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK, CLOSE]);
    });

    test('with nothing to move, or the kit last, no walk is sent', async () => {
        const none = await simulate(bank, {
            params: { depositAllExcept: ['Logs', 'Bronze axe', 'Shrimps'], walkOut: OUT },
            timeline: carrying.series(1),
            react: out,
        });
        expect(none.result.status).toBe('done');
        expect(none.sends).toEqual([OPEN, CLOSE]);
        const kit = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], kit: [{ item: '^Bones$' }], walkOut: OUT },
            timeline: carrying.series(1),
            react: out,
        });
        expect(kit.result.status).toBe('done');
        expect(kit.sends).not.toContain(WALK);
    });

    test('a held item is equipped behind the walk, in the same send', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT, wear: ['bronze axe'] },
            timeline: carrying.series(1),
            react: out,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK, WIELD]);
        expect(r.steps).toEqual(['operate', 'finish']);
    });

    test('without a walk out the equip waits for the bank to shut, as an open one would refuse it', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], wear: ['Bronze axe'] },
            timeline: carrying.series(1),
            react: out,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', CLOSE, WIELD]);
        expect(r.steps).toEqual(['operate', 'wear', 'finish']);
    });

    test('a withdrawn item is equipped after it arrives, while walking', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Bronze axe', count: 1 }], walkOut: OUT, wear: ['Bronze axe'] },
            timeline: standing.series(1),
            react: axeBank,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'withdraw Bronze axe', WALK, WIELD]);
        expect(r.steps).toEqual(['operate', 'wear', 'finish']);
    });

    test('cut off as a withdrawal lands, the resumed trip equips it once', async () => {
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Bronze axe', count: 1 }], wear: ['Bronze axe'] },
            timeline: hurtOnLanding(standing.inv('Shrimps', 1)),
            react: axeBank,
        });
        expect(r.result.status).toBe('done');
        expect(sentAs(r, 'withdraw Bronze axe')).toHaveLength(1);
        expect(sentAs(r, WIELD)).toHaveLength(1);
    });

    test('an item already worn is left alone', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], wear: ['Bronze axe'] },
            timeline: carrying.equipment({ name: 'Bronze axe', id: 1351 }).series(1),
            react: out,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', CLOSE]);
    });

    test('an equip that does not take is sent once more, then fails the run', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT, wear: ['Bronze axe'] },
            timeline: carrying.series(1),
            react: (action, state) => (action.type === 'useInventoryItem' ? undefined : out!(action, state)),
        });
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK, WIELD, WIELD]);
        expect(r.result.reason).toBe('wear: bank operations made but not wearing Bronze axe (not held, or refused)');
    });

    test('held ammunition that the trip also withdraws is worn after it, so the withdrawal counts once', async () => {
        const arrows = [...BANK_CONTENTS, { name: 'Iron arrow', count: 100, id: 884 }];
        const r = await simulate(bank, {
            params: { withdraw: [{ item: 'Iron arrow', count: 50 }], walkOut: OUT, wear: ['Iron arrow'] },
            timeline: standing.inv('Iron arrow', 10, { id: 884, options: WIELDABLE }).series(1),
            react: (action, state) => {
                if (action.type === 'interactLoc') return bankReact(arrows)(action, state);
                const effect = out!(action, state);
                if (action.type !== 'bankWithdraw' || !effect) return effect;
                // The fake bank's rows come without options; arrows can be wielded.
                return s => {
                    const next = effect(s);
                    return { ...next, inventory: next.inventory.map(i => ({ ...i, optionsWithIndex: WIELDABLE })) };
                };
            },
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, ...Array(5).fill('withdraw Iron arrow'), WALK, 'Wield Iron arrow']);
        expect(r.steps).toEqual(['operate', 'wear', 'finish']);
    });

    test('with a worn id among the moves, nothing is equipped behind: a swap could put it back in the pack', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Bronze axe' }], walkOut: OUT, wear: ['Bronze sword'] },
            timeline: carrying
                .inv('Bronze sword', 1, { options: WIELDABLE })
                .equipment({ name: 'Bronze axe', id: 1351 })
                .series(1),
            react: out,
        });
        expect(r.sends.slice(0, 4)).toEqual([OPEN, 'deposit Bronze axe', WALK, 'Wield Bronze sword']);
        expect(r.steps).toEqual(['operate', 'wear', 'finish']);
    });

    test('of two pack items with the name, the one that can be worn is equipped', async () => {
        const unstrung = carrying.inv('Shortbow', 1, { id: 50, options: [] }).build();
        const strung = world().inv('Shortbow', 1, { options: WIELDABLE }).build().inventory[0]!;
        const both = world({
            ...unstrung,
            inventory: [...unstrung.inventory, { ...strung, slot: unstrung.inventory.length }],
        });
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT, wear: ['Shortbow'] },
            timeline: both.series(1),
            react: out,
        });
        expect(sentAs(r, 'Wield Shortbow')).toEqual([expect.objectContaining({ slot: unstrung.inventory.length })]);
    });

    test('a deposit lost behind the walk is sent again from back at the booth', async () => {
        let lost = false;
        let shutOnce = false;
        const far = 30;
        const away: TimelineOptions['react'] = (action, state) => {
            if (action.type === 'bankDeposit' && !lost) {
                lost = true;
                return undefined;
            }
            const effect = walks(action, state);
            if (action.type !== 'walkTo' || !effect) return effect;
            const closes = action.reason === WALK && !shutOnce;
            if (closes) shutOnce = true;
            return s => {
                const next = closes ? shut(effect(s)) : effect(s);
                // A booth is in view only from nearby.
                const near = Math.abs(next.player!.worldX - BOOTH.x) <= 5;
                return near ? next : { ...next, nearbyLocs: [] };
            };
        };
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: { x: AREA.x + far, z: AREA.z } },
            timeline: carrying.series(1),
            react: away,
        });
        expect(r.result.reason).toBe('finish: all 1 bank operations made');
        expect(r.result.inventoryDelta).toEqual({ Logs: -2 });
        expect(sentAs(r, OPEN)).toHaveLength(2);
        expect(sentAs(r, 'deposit Logs')).toHaveLength(2);
        const sent = r.sends;
        const back = sent.slice(sent.indexOf(WALK) + 1, sent.lastIndexOf(OPEN));
        expect(back.length).toBeGreaterThan(0);
        expect(sentAs(r, WALK)).toHaveLength(2);
    });

    test('a refused equip behind the walk is logged and sent again by the wear step', async () => {
        let refused = false;
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: OUT, wear: ['Bronze axe'] },
            timeline: carrying.series(1),
            react: out,
            respond: a => {
                if (a.type !== 'useInventoryItem' || refused) return undefined;
                refused = true;
                return { success: false, message: 'no' };
            },
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', WALK, WIELD, WIELD]);
        expect(logged(r)).toContain(`${WIELD}, sent behind the last bank click, refused: no`);
    });

    test('refuses a wear item neither worn, held nor withdrawn', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], wear: ['Rune scimitar'] },
            timeline: carrying.series(1),
        });
        expect(r.result.reason).toBe('preflight: `wear` Rune scimitar is not worn, not held and not withdrawn');
    });

    test('a wear item the kit withdraws is accepted', async () => {
        const r = await simulate(bank, {
            params: { kit: [{ item: '^Bronze axe$' }], wear: ['Bronze axe'] },
            timeline: standing.series(1),
            react: axeBank,
        });
        expect(r.result.status).toBe('done');
    });

    test('refuses a walk out more than 40 tiles from the area', async () => {
        const r = await simulate(bank, {
            params: { area: AREA, deposit: [{ item: 'Logs' }], walkOut: { x: AREA.x + 41, z: AREA.z } },
            timeline: carrying.series(1),
        });
        expect(r.result.reason).toBe('preflight: `walkOut` is more than 40 tiles from `area`');
    });

    test('without an area, a walk out more than 40 tiles from the bot is not sent', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: { x: AREA.x + 41, z: AREA.z } },
            timeline: carrying.series(1),
            react: out,
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([OPEN, 'deposit Logs', CLOSE]);
        expect(logged(r)).toContain(`walkOut (${AREA.x + 41},${AREA.z}) is over 40 tiles away: not sent`);
    });

    test('refuses a walk out into the Wilderness', async () => {
        const r = await simulate(bank, {
            params: { deposit: [{ item: 'Logs' }], walkOut: { x: 3100, z: 3600 } },
            timeline: carrying.series(1),
        });
        expect(r.result.reason).toBe('preflight: `walkOut` is in the Wilderness');
    });
});
