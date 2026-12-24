// Only what was agreed, only with the partner: one other item in a trade ends both accounts' Iron Man status for good.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { handOver, type HandOver, judge, REQUEST_TICKS, TRADE_TICKS } from '../../actions/hand-over';
import { interpret } from '../../core/interpret';
import { ticks } from '../../core/op';
import { REPO_ROOT } from '../../lib/env';
import { objInfo } from '../../lib/packs';
import { HANDED_OVER, PARTNER_ITEMS, partnerItemId } from '../../lib/partner';
import { type TableOptions, TradeTable } from '../trade-table';
import { LUMBRIDGE, world } from '../world';
import { returned } from './harness';

const PARTNER = 'gang_mate';
const area = { ...LUMBRIDGE, radius: 4 };
const KEY: HandOver = {
    partner: PARTNER,
    give: [
        { item: 'phoenixkey2', count: 1 },
        { item: 'arravshield1', count: 1 },
    ],
    get: [],
    area,
};
const HALF: HandOver = { partner: PARTNER, give: [], get: [{ item: 'arravcertificate', count: 1 }], area };

type Script = TableOptions['other'];
const table = (o: Partial<TableOptions> & { other: Script }) =>
    new TradeTable(world().build(), {
        players: { 7: 'Gang Mate' },
        pack: ['coins', 'phoenixkey2', 'arravshield1', 'lobster'],
        ...o,
    });
const play = async (t: TradeTable, deal: HandOver, patience = 60) => ({
    result: await returned(handOver(t, deal, patience), t),
    t,
});

/** Opens at once, offers `goods` on the third tick, accepts each screen as soon as the bot has. */
const honest =
    (goods: string[]): Script =>
    (t, tick) => {
        t.willing = true;
        if (tick === 4) for (const g of goods) t.put('other', g);
        if (t.accepted === 'bot') t.accept('other', t.screen!);
    };

describe('a hand-over with the partner', () => {
    test('gives exactly the goods named and nothing for them', async () => {
        const { result, t } = await play(table({ other: honest([]) }), KEY);
        expect(result).toEqual({ ok: true, message: 'gave 1 phoenixkey2, 1 arravshield1 to gang_mate, got nothing' });
        expect(t.made).toEqual({
            bot: [
                { item: 'phoenixkey2', count: 1 },
                { item: 'arravshield1', count: 1 },
            ],
            other: [],
        });
        expect(t.sent).toEqual([
            'ask gang_mate to trade',
            'offer phoenixkey2',
            'offer arravshield1',
            'accept trade (offer)',
            'accept trade (confirm)',
        ]);
    });

    test('takes what the partner gives, once it is all there', async () => {
        const { result, t } = await play(table({ other: honest(['arravcertificate']) }), HALF);
        expect(result.ok).toBe(true);
        expect(t.made).toEqual({ bot: [], other: [{ item: 'arravcertificate', count: 1 }] });
        expect(t.pack).toContain('arravcertificate');
    });

    test.each([1, 2, 3])('goes through with every click %i ticks late', async late => {
        const { result, t } = await play(table({ other: honest([]), lag: () => late }), KEY);
        expect(result.ok).toBe(true);
        expect(t.made?.bot).toHaveLength(2);
    });

    test('the second screen is accepted only after it was read as agreed on two ticks', async () => {
        let since: number | null = null;
        let acceptedAt: number | null = null;
        const { t } = await play(
            table({
                other: (tb, tick) => {
                    honest([])(tb, tick);
                    if (tb.screen === 'confirm') since ??= tick;
                    if (tb.accepts.includes('accept trade (confirm)')) acceptedAt ??= tick;
                },
            }),
            KEY,
        );
        expect(t.made).not.toBeNull();
        expect(acceptedAt! - since!).toBeGreaterThanOrEqual(2);
    });
});

/** Adds coins in the very tick the bot's accept is read, and accepts himself. */
const late = (): Script => {
    let done = false;
    return (t, tick) => {
        t.willing = true;
        if (tick === 4) t.put('other', 'arravcertificate');
        // In the very tick the bot's accept travels, then accepting himself.
        if (!done && t.accepts.length > 0) {
            done = true;
            t.put('other', 'coins', 25);
        }
        if (done) t.accept('other', 'offer');
        if (t.screen === 'confirm') t.accept('other', 'confirm');
    };
};

const items = (pile: readonly { item: string; count: number }[]) => pile.map(p => `${p.count} ${p.item}`).toSorted();

describe('what is never accepted', () => {
    test('an item added as the accept is on its way: the second screen is read and declined', async () => {
        const { result, t } = await play(table({ other: late() }), HALF);
        // The first screen never showed it.
        expect(result).toMatchObject({
            ok: false,
            reason: 'wrong-offer',
            message: expect.stringMatching(/^on the second screen/),
        });
        expect(t.made).toBeNull();
        expect(t.screen).toBeNull();
        expect(t.accepts).toEqual(['accept trade (offer)']);
    });

    test.each([
        ['coins beside it', ['arravcertificate', 'coins']],
        ['two of one', ['arravcertificate', 'arravcertificate']],
        ['another partner item', ['arravcertificate', 'arravshield2']],
        ['the bank note of it', ['cert_arravcertificate']],
        ['something else for it', ['lobster']],
    ])('%s', async (_, goods) => {
        const { result, t } = await play(table({ other: honest(goods) }), HALF);
        expect(result).toMatchObject({ ok: false, reason: 'wrong-offer' });
        expect(t.accepts).toEqual([]);
        expect(t.screen).toBeNull();
    });

    test('a gift nobody asked for', async () => {
        const { result, t } = await play(table({ other: honest(['coins']) }), KEY);
        expect(result).toMatchObject({ ok: false, reason: 'wrong-offer' });
        expect(t.made).toBeNull();
        expect(t.pack.filter(Boolean).toSorted()).toEqual(['arravshield1', 'coins', 'lobster', 'phoenixkey2']);
    });

    test('too little: it is waited for, never accepted', async () => {
        const { result, t } = await play(table({ other: honest([]) }), HALF);
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
        expect(t.accepts).toEqual([]);
        expect(t.ticksElapsed).toBe(0);
        expect(t.state().tick).toBeLessThanOrEqual(TRADE_TICKS + REQUEST_TICKS.second + 10);
    });

    test('a random partner, with clicks 0 to 3 ticks late, never gets or gives anything but the goods', async () => {
        const junk = ['coins', 'arravcertificate', 'arravshield2', 'lobster', 'cert_arravcertificate', 'phoenixkey2'];
        let trades = 0;
        let refused = 0;
        for (let seed = 1; seed <= 3000; seed++) {
            let x = seed;
            const rnd = (n: number) => {
                x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
                return (x >> 8) % n;
            };
            const deal: HandOver = seed % 2 ? KEY : { ...HALF, give: [{ item: 'phoenixkey2', count: 1 }] };
            const t = table({
                lag: () => rnd(4),
                other: tb => {
                    tb.willing = true;
                    for (let n = rnd(3); n > 0; n--) {
                        const what = rnd(12);
                        if (what < 2) tb.put('other', junk[rnd(junk.length)]!, 1 + rnd(2));
                        else if (what === 2) tb.put('other', 'arravcertificate');
                        else if (what === 3) tb.take('other', rnd(2));
                        else if (what === 4 && rnd(8) === 0) tb.close();
                        else if (tb.screen) tb.accept('other', tb.screen);
                    }
                },
            });
            const { result } = await play(t, deal, 80);
            if (t.made) {
                trades++;
                expect(items(t.made.bot), `seed ${seed}`).toEqual(items(deal.give));
                expect(items(t.made.other), `seed ${seed}`).toEqual(items(deal.get));
            } else refused++;
            expect(result.ok, `seed ${seed}`).toBe(t.made !== null);
            expect(t.screen, `seed ${seed}: left open`).toBeNull();
        }
        // It must have been able to go wrong, and to go right.
        expect(trades).toBeGreaterThan(100);
        expect(refused).toBeGreaterThan(100);
    });
});

describe('whom the bot trades with', () => {
    test('a partner passing by out of the meeting place is not asked until he comes', async () => {
        const away = { players: (tick: number) => (tick < 20 ? 9 : 2) };
        const { result, t } = await play(table({ other: honest([]), away }), KEY);
        expect(result.ok).toBe(true);
        expect(t.sentAt[0]).toBeGreaterThanOrEqual(20);
    });

    test('a bot led after him out of the meeting place stops asking', async () => {
        const away = { bot: (tick: number) => Math.min(tick, 12) };
        const { result, t } = await play(table({ other: () => {}, away }), KEY);
        expect(result).toMatchObject({ ok: false, reason: 'strayed' });
        expect(t.asked).toEqual([7]);
    });

    test('a stranger is not asked, whoever else stands there', async () => {
        const { result, t } = await play(
            table({ players: { 3: 'Gang Mate2', 4: 'gang' }, other: honest([]) }),
            KEY,
            40,
        );
        expect(result).toEqual({
            ok: false,
            reason: 'no-partner',
            message: 'gang_mate did not come to the meeting place within 40 ticks',
        });
        expect(t.sent).toEqual([]);
    });

    test('the partner among strangers is the one asked', async () => {
        const { t } = await play(table({ players: { 3: 'Gang Mate2', 9: 'Gang Mate' }, other: honest([]) }), KEY);
        expect(new Set(t.asked)).toEqual(new Set([9]));
    });

    test("another player on the partner's index by now: declined before anything is offered", async () => {
        const { result, t } = await play(
            table({
                other: tb => {
                    if (tb.asked.length === 0) return;
                    if (tb.opened === 0) tb.open('Stranger');
                },
            }),
            KEY,
        );
        expect(result).toMatchObject({ ok: false, reason: 'stranger' });
        expect(t.sent.filter(r => r.startsWith('offer') || r.startsWith('accept'))).toEqual([]);
        expect(t.screen).toBeNull();
    });

    test('an unanswered request is sent again, less often than each tick', async () => {
        const { result, t } = await play(table({ other: () => {} }), KEY, 40);
        expect(result).toMatchObject({ ok: false, reason: 'no-answer' });
        expect(t.asked.length).toBe(Math.ceil(40 / REQUEST_TICKS.second));
    });
});

describe('a trade that ends early', () => {
    test('the partner gone in the middle of it: the goods are back and the op says so', async () => {
        const { result, t } = await play(
            table({
                other: (tb, tick) => {
                    tb.willing = tb.opened === 0;
                    if (tick === 6) tb.close();
                },
            }),
            KEY,
        );
        expect(result).toMatchObject({ ok: false, reason: 'declined' });
        expect(t.pack).toContain('phoenixkey2');
    });

    test('a trade open at the start is closed unread', async () => {
        const t = table({ other: honest([]) });
        t.open('Gang Mate');
        t.put('other', 'coins');
        const { result } = await play(t, KEY);
        expect(t.sent[0]).toBe('close trade');
        expect(result.ok).toBe(true);
        expect(t.made?.other).toEqual([]);
    });

    test('cut off by a guard, it leaves no screen open', async () => {
        const t = table({ other: tb => void (tb.willing = true) });
        let cut = false;
        const r = await interpret(handOver(t, KEY, 60), {
            driver: t,
            guards: [
                {
                    name: 'low-hp',
                    policy: 'abort',
                    when: () => t.offers.bot.length === 2 && !cut,
                    *run() {
                        cut = true;
                        yield* ticks(1);
                    },
                },
            ],
        });
        expect(r.kind).not.toBe('returned');
        expect(t.screen).toBeNull();
        expect(t.pack).toContain('arravshield1');
    });
});

const half = (item: 'arravshield1' | 'arravshield2') => [
    { slot: 0, id: partnerItemId(item), name: 'Broken shield', count: 1 },
];

describe('the goods', () => {
    test.each([
        ['nothing at all', { give: [], get: [] }, 'bad-deal'],
        ['an item that is not a partner item', { give: [{ item: 'coins', count: 1 }], get: [] }, 'bad-deal'],
        ["Grip's keyring", { give: [], get: [{ item: 'grip_keys', count: 1 }] }, 'bad-deal'],
        ['more than the pack holds', { give: [{ item: 'phoenixkey2', count: 2 }], get: [] }, 'not-held'],
    ])('%s is refused before anyone is asked', async (_, goods, reason) => {
        const { result, t } = await play(table({ other: honest([]) }), {
            partner: PARTNER,
            area,
            ...goods,
        } as HandOver);
        expect(result).toMatchObject({ ok: false, reason });
        expect(t.sent).toEqual([]);
    });

    test("the list is the server's own", () => {
        const ironman = readFileSync(join(REPO_ROOT, 'server/engine/src/engine/entity/Ironman.ts'), 'utf8');
        const set = ironman.slice(ironman.indexOf('IRONMAN_PARTNER_QUEST_ITEMS'), ironman.indexOf(']);'));
        const theirs = [...set.matchAll(/^\s+'(\w+)'/gm)].map(m => m[1]!);
        expect(theirs).toHaveLength(7);
        expect(Object.keys(PARTNER_ITEMS).toSorted()).toEqual(theirs.toSorted());
        const tradeable = theirs.filter(i => objInfo(i)?.tradeable !== false);
        expect([...HANDED_OVER].toSorted() as string[]).toEqual(tradeable.toSorted());
    });

    test('judge reads the obj, not its name: the two shield halves share one', () => {
        expect(judge(half('arravshield1'), [{ item: 'arravshield1', count: 1 }])).toBe('exact');
        expect(judge(half('arravshield2'), [{ item: 'arravshield1', count: 1 }])).toBe('wrong');
        expect(judge([], [{ item: 'arravshield1', count: 1 }])).toBe('short');
        expect(judge([], [])).toBe('exact');
    });
});

test('nothing else in the conductor asks a player for anything or touches a trade screen', () => {
    const root = join(REPO_ROOT, 'conductor');
    const files = ['actions', 'core', 'lib', 'plans', 'routes', 'tasks', 'tools'].flatMap(dir =>
        readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
            .filter(f => /\.tsx?$/.test(f))
            .map(f => join(dir, f)),
    );
    expect(files.length).toBeGreaterThan(300);
    const naming = (re: RegExp) => files.filter(f => re.test(readFileSync(join(root, f), 'utf8'))).toSorted();
    expect(naming(/interactPlayer'|sendTradeRequest|sendAcceptTrade|serveTrades|tradeWith\(|acceptTrade\(/)).toEqual([
        'actions/hand-over.ts',
        // carries out whatever action an op sends
        'core/drivers/live.ts',
    ]);
    // Numbers as these are map tiles too.
    expect(naming(/component\w*['":=\s(]+(3322|3415|3420|3546)\b/i)).toEqual([]);
    expect(naming(/\bhandOver\(/)).toEqual(['actions/hand-over.ts', 'tasks/hand-over.ts']);
});

// The client shuts the screen it declines at once, and the goods are on their way back for some ticks more: a plan that
// counted the pack then would be one short.
test('a trade it gives up ends with the goods in the pack again', async () => {
    const t = table({
        other: (at, tick) => ((at.willing = true), tick === 12 && at.put('other', 'lobster')),
        lag: () => 2,
    });
    const { result } = await play(t, KEY);
    expect(result).toMatchObject({ ok: false, reason: 'wrong-offer' });
    expect(t.pack).toEqual(expect.arrayContaining(['phoenixkey2', 'arravshield1']));
});
