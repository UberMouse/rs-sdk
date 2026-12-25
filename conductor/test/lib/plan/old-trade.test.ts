// A runner killed in the middle of a trade leaves it open, with what the bot had offered held outside its pack. A plan that
// counted the pack then would spend the partner's certificate, or go to Katrine with his candlestick.
import { describe, expect, test } from 'bun:test';
import { OLD_TRADE_CODE } from '../../../lib/engine/end';
import { TimelineDriver } from '../../../core/drivers/timeline';
import { definePlan, phase, type PlanDef } from '../../../lib/plan';
import { heldOf, type PartnerItem } from '../../../lib/partner';
import wait from '../../../tasks/wait';
import handOver from '../../../tasks/hand-over';
import { simulate, simulatePlan } from '../../simulate';
import { TradeTable } from '../../trade-table';
import { LUMBRIDGE, world } from '../../world';

const PARTNER = 'Gang Mate';
/** One phase for each number of `item` the pack can hold: which ran first is what the plan chose by. */
const byCount = (item: PartnerItem): PlanDef =>
    definePlan({
        name: 'by-count',
        description: 'chooses by what the pack holds',
        phases: [0, 1, 2].map(n =>
            phase(wait, { ticks: 1 }, { name: `holds-${n}`, when: v => heldOf(v.state, item) === n }),
        ),
        until: v => v.last !== null,
    });

interface Left {
    item: PartnerItem;
    screen: 'offer' | 'confirm';
    /** Whose goods are in the trade. */
    side: 'bot' | 'other';
    /** What the bot's pack held before the trade. */
    had: number;
    lag?: number;
    other?: (t: TradeTable, tick: number) => void;
}
function leftOpen({ item, screen, side, had, lag = 0, other = () => {} }: Left): TradeTable {
    const inOffer = side === 'bot' ? 1 : 0;
    const t = new TradeTable(world().build(), {
        players: { 7: PARTNER },
        pack: Array.from({ length: had - inOffer }, () => item),
        lag: () => lag,
        other,
    });
    t.open(PARTNER);
    t.put(side, item);
    if (screen === 'confirm') {
        t.accept('bot', 'offer');
        t.accept('other', 'offer');
    }
    return t;
}
const chosen = (r: Awaited<ReturnType<typeof simulatePlan>>) => r.runs.map(x => x.phase);

describe.each(['arravcertificate', 'petecandlestick'] as const)('%s, a trade left open', item => {
    describe.each(['offer', 'confirm'] as const)('on the %s screen', screen => {
        // The answer to a click takes one to three ticks more on the public server, and the client shuts the screen at once.
        test.each([0, 3])('the giver chooses by both, a click %d ticks on its way', async lag => {
            const t = leftOpen({ item, screen, side: 'bot', had: 2, lag });
            const r = await simulatePlan(byCount(item), { driver: t });
            expect(chosen(r)).toEqual(['old-trade', 'holds-2']);
            expect(r.result.status).toBe('done');
            expect(r.result.inventoryDelta).toEqual({});
            expect(t.accepts).toEqual([]);
            expect(t.made).toBeNull();
        });

        test('the taker has none and waits for it again', async () => {
            const t = leftOpen({ item, screen, side: 'other', had: 0, lag: 3 });
            const r = await simulatePlan(byCount(item), { driver: t });
            expect(chosen(r)).toEqual(['old-trade', 'holds-0']);
            expect(t.screen).toBeNull();
            expect(t.accepts).toEqual([]);
        });
    });

    test('made in the moment it is declined, the pack without it counts', async () => {
        const t = leftOpen({
            item,
            screen: 'confirm',
            side: 'bot',
            had: 2,
            lag: 3,
            other: (table, tick) => tick === 2 && table.accept('other', 'confirm'),
        });
        t.accept('bot', 'confirm');
        const r = await simulatePlan(byCount(item), { driver: t });
        expect(t.made).not.toBeNull();
        expect(chosen(r)).toEqual(['old-trade', 'holds-1']);
    });

    test('goods that do not come back stop the plan before it chooses', async () => {
        const t = leftOpen({ item, screen: 'offer', side: 'bot', had: 2, lag: 1000 });
        const r = await simulatePlan(byCount(item), { driver: t });
        expect(chosen(r)).toEqual(['old-trade']);
        expect(r.result).toMatchObject({ status: 'failed', code: OLD_TRADE_CODE });
        expect(r.result.reason).toContain('not back in the pack');
    });
});

test('a plan that finds no trade open starts at once', async () => {
    const t = new TradeTable(world().build(), { players: {}, pack: ['arravcertificate'], other: () => {} });
    const r = await simulatePlan(byCount('arravcertificate'), { driver: t });
    expect(chosen(r)).toEqual(['holds-1']);
    expect(t.sent).toEqual([]);
});

test('hand-over run by itself is not refused for want of what lies in the old trade', async () => {
    const before = process.env.RS_PARTNER;
    process.env.RS_PARTNER = PARTNER;
    try {
        const t = leftOpen({ item: 'arravcertificate', screen: 'offer', side: 'bot', had: 1, lag: 2 });
        const { result } = await simulate(handOver, {
            driver: t,
            params: {
                area: { ...LUMBRIDGE, radius: 4 },
                give: [{ item: 'arravcertificate' }],
                waitTicks: 20,
            },
        });
        // The quest of the test world is not started: that refusal comes after the one for the pack.
        expect(result.reason).toContain('is not started');
        expect(t.pack).toContain('arravcertificate');
    } finally {
        if (before === undefined) delete process.env.RS_PARTNER;
        else process.env.RS_PARTNER = before;
    }
});

test('attacked while the old trade was seen off, a task that cannot fight is refused', async () => {
    const t = leftOpen({ item: 'arravcertificate', screen: 'offer', side: 'bot', had: 1, lag: 2 });
    const calm = t.state.bind(t);
    // The first hit lands a tick after the start.
    const from = calm().tick;
    t.state = () => {
        const s = calm();
        return s.tick === from ? s : world(s).player({ inCombat: true, lastDamageTick: s.tick }).build();
    };
    const { result } = await simulate(wait, { driver: t, params: { ticks: 1 } });
    expect(result.code).toBe('under-attack');
});

// A replay gives each recorded event at the read it came at, so one read more at the start shifts them all.
test('no trade open: the state is read once from the start to the preflight', async () => {
    let reads = 0;
    let atPreflight = 0;
    class Counted extends TimelineDriver {
        override state() {
            reads++;
            return super.state();
        }
    }
    const task = { ...wait, preflight: () => ((atPreflight = reads), null) };
    await simulate(task, { params: { ticks: 1 }, driver: new Counted(world().series(3)) });
    expect(atPreflight).toBe(1);
});
