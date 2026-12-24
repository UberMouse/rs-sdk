import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { PARTNER_ENV } from '../../lib/env';
import { configId } from '../../lib/packs';
import handOver from '../../tasks/hand-over';
import { simulate } from '../simulate';
import { type TableOptions, TradeTable } from '../trade-table';
import { LUMBRIDGE, world } from '../world';

const area = { ...LUMBRIDGE, radius: 4 };
const base = world().quests({ blackarmgang: 'started' });
const key = { area, give: [{ item: 'phoenixkey2' }] };
const cert = { area, get: [{ item: 'arravcertificate' }] };

const table = (o: Partial<TableOptions> & Pick<TableOptions, 'other'>, on = base) =>
    new TradeTable(on.build(), { players: { 7: 'Gang Mate' }, pack: ['phoenixkey2', 'coins'], ...o });
const run = async (t: TradeTable, params: unknown) => ({
    t,
    ...(await simulate(handOver, { params, driver: t })),
});
/** Says yes, puts `goods` up each time the screen opens, accepts what the bot accepted. */
const partner = (goods: (opened: number) => string[]): TableOptions['other'] => {
    let put = 0;
    return t => {
        t.willing = true;
        if (t.screen === 'offer' && put < t.opened) {
            put = t.opened;
            for (const g of goods(t.opened)) t.put('other', g);
        }
        if (t.accepted === 'bot') t.accept('other', t.screen!);
    };
};

let before: string | undefined;
beforeEach(() => {
    before = process.env[PARTNER_ENV];
    process.env[PARTNER_ENV] = 'gang_mate';
});
afterEach(() => {
    if (before === undefined) delete process.env[PARTNER_ENV];
    else process.env[PARTNER_ENV] = before;
});

describe('hand-over', () => {
    test('gives the key and ends done', async () => {
        const { result, t } = await run(table({ other: partner(() => []) }), key);
        expect(result).toMatchObject({
            status: 'done',
            reason: 'hand-over: gave 1 phoenixkey2 to gang_mate, got nothing',
        });
        expect(t.made).toEqual({ bot: [{ item: 'phoenixkey2', count: 1 }], other: [] });
    });

    test('a wrong offer is declined and the partner asked again', async () => {
        const other = partner(n => (n === 1 ? ['arravcertificate', 'coins'] : ['arravcertificate']));
        const { result, t } = await run(table({ other }), cert);
        expect(result.status).toBe('done');
        expect(t.opened).toBe(2);
        expect(t.made?.other).toEqual([{ item: 'arravcertificate', count: 1 }]);
    });

    test('a partner who never offers what was agreed ends it, nothing traded', async () => {
        const { result, t } = await run(table({ other: partner(() => ['coins']) }), cert);
        expect(result).toMatchObject({ status: 'failed', code: 'wrong-offer' });
        expect(result.reason).toBe('hand-over: 4 trades in a row failed (last: gang_mate offers 1 coins for nothing)');
        expect(t.made).toBeNull();
    });

    test('a partner who does not come ends it after waitTicks', async () => {
        const { result, t } = await run(table({ players: { 3: 'Someone' }, other: () => {} }), {
            ...cert,
            waitTicks: 80,
        });
        expect(result).toMatchObject({
            status: 'failed',
            code: 'no-partner',
            reason: 'hand-over: gang_mate did not come to the meeting place within 80 ticks',
        });
        expect(t.sent).toEqual([]);
    });

    test('a pack without room says so', async () => {
        const pack = Array.from({ length: 28 }, () => 'lobster');
        const { result } = await run(table({ pack, other: partner(() => []) }), cert);
        expect(result).toMatchObject({ status: 'failed', code: 'pack-full' });
    });

    test('a trade made as the step was cut off counts', async () => {
        // HP falls in the tick the items land: the guard ends the step before the op has seen them.
        const t = table({ pack: ['phoenixkey2', 'lobster'], other: partner(() => []) });
        const show = t.state.bind(t);
        let low = 0;
        t.state = () => {
            const s = show();
            const hurt = t.made !== null && low < 3;
            if (hurt) low++;
            const food = s.inventory.map(i =>
                i.id === configId('obj', 'lobster')
                    ? { ...i, name: 'Lobster', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }
                    : i,
            );
            return { ...s, inventory: food, player: { ...s.player!, hp: hurt ? 2 : 10 } };
        };
        const { result } = await run(t, key);
        expect(result.status).toBe('done');
        expect(t.opened).toBe(1);
    });

    describe('refuses at the start', () => {
        test.each([
            ['no partner in bot.env', key, base, "no partner account: RS_PARTNER is not set in the bot's bot.env"],
            ['nothing to trade', { area }, base, 'nothing to hand over: give and get are both empty'],
            ['an item it lacks', { area, give: [{ item: 'arravshield1' }] }, base, 'not in the pack: 1 arravshield1'],
            ['a quest not started', cert, world().quests({}), 'the quest of arravcertificate is not started'],
        ])('%s', async (name, params, on, reason) => {
            if (name.startsWith('no partner')) delete process.env[PARTNER_ENV];
            const { result, t } = await run(table({ other: partner(() => []) }, on), params);
            expect(result.status).toBe('failed');
            expect(result.reason).toContain(reason);
            expect(t.sent).toEqual([]);
        });

        test.each([['coins'], ['grip_keys'], ['cert_arravcertificate']])('%s as goods', async item => {
            const { result } = await run(table({ other: partner(() => []) }), { area, give: [{ item }] });
            expect(result.status).not.toBe('done');
            expect(result.reason).toContain('give');
        });

        test('a partner named in the params', async () => {
            const { result } = await run(table({ other: partner(() => []) }), { ...key, partner: 'someone' });
            expect(result.status).not.toBe('done');
            expect(result.reason).toContain('partner');
        });
    });
});
