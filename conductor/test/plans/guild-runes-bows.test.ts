// The first Guild visit buys the yews' Nature runes off a shelf running short, after its teleport runes, and banks them.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { loadRoute } from '../../lib/run-cli';
import { costAt } from '../../lib/shop-stock';
import { runesCostEmpty } from '../../plans/lib/guild-runes';
import plan, { SHORT_SHELF } from '../../plans/guild-runes-bows';
import { TELEPORT_VISIT } from '../../plans/guild-runes-teleport';
import { BOW_NATURES, GUILD_STORE } from '../../plans/lib/ironman';

const NATURE = 'Nature rune';
interface Visit {
    coins?: number;
    /** What the legs up to the next that earns state. */
    keep?: number;
    /** Nature runes on the shelf as last seen. */
    shelf: number;
    /** Nature runes in the pack. */
    held?: number;
    /** Nature runes banked. */
    banked?: number;
    /** Of each teleport rune: what is held. */
    runes?: number;
    ran?: string[];
    outsideARoute?: true;
    coinsBanked?: number;
    /** Law runes held; default `runes`. */
    laws?: number;
    agility?: number;
    /** The Knight's Sword is done, as at yew-kit. */
    squire?: true;
    /** Where the bot stands; default in the store. */
    at?: { x: number; z: number };
}
const view = ({ coins = 15_000, keep = 200, shelf, held = 0, banked = 0, runes = 200, ran = [], ...o }: Visit) => {
    const pack: Record<string, number> = {
        ...Object.fromEntries(Object.keys(TELEPORT_VISIT).map(r => [r, runes])),
        'Law rune': o.laws ?? runes,
        Coins: coins,
        [NATURE]: held,
    };
    return {
        coins,
        inv: (i: string) => pack[i] ?? 0,
        held: (i: string) => pack[i] ?? 0,
        bank: (i: string) => (i === NATURE ? banked : i === 'Coins' ? (o.coinsBanked ?? 0) : 0),
        level: (s: string) => (s === 'Agility' ? (o.agility ?? 1) : 66),
        quest: () => 'none',
        questStage: () => undefined,
        questDone: () => o.squire ?? false,
        state: {
            inventory: Object.entries(pack)
                .filter(([, n]) => n > 0)
                .map(([name]) => ({ name })),
            skills: [{ name: 'Fletching', experience: 0 }],
        },
        within: (a: { x: number; z: number; radius?: number }) =>
            Math.max(Math.abs((o.at ?? GUILD_STORE).x - a.x), Math.abs((o.at ?? GUILD_STORE).z - a.z)) <=
            (a.radius ?? 0),
        x: GUILD_STORE.x,
        z: GUILD_STORE.z,
        runs: (p: string) => (ran.includes(p) ? 1 : 0),
        // the yews and the rest of the route may take all of it: `others` is not what this visit leaves alone
        purse: { need: 3_100, keep, ...(!o.outsideARoute && { others: 500_000 }) },
        shelf: (title: string, i: string) =>
            title === 'Magic Guild Store' && i === NATURE ? { count: shelf, ago: 0 } : undefined,
    } as unknown as PlanView;
};
const restartUntil = async (part: string, name: string, o: Visit) => {
    const { def } = await loadRoute(`ironman-${part}`);
    const leg = def.legs.find(l => l.name === name)!;
    return { until: leg.until(view(o)), made: leg.once?.made?.(view(o)) };
};
const phaseFor = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const bought = (o: Visit) => {
    const v = view(o);
    const p = plan.phases.find(x => x.name === 'buy-more')!;
    if (!p.when!(v)) return 0;
    const { buy } = (p.params as (v: PlanView) => { buy: { item: string; count: number }[] })(v);
    for (const b of buy) expect(b.item).toBe(NATURE);
    return buy.reduce((sum, b) => sum + b.count, 0);
};

describe('Nature runes at the first Guild visit', () => {
    test('the teleport runes come first, Law before the elementals', () => {
        expect(Object.keys(TELEPORT_VISIT)[0]).toBe('Law rune');
        expect(phaseFor(view({ shelf: 137, runes: 0, keep: 0 }))).toBe('buy');
    });
    test('from a short shelf, as many as the coins no leg up to the next that earns states pay for', () => {
        const n = bought({ shelf: 137, coins: 15_000, keep: 200 });
        expect(n).toBeGreaterThan(100);
        expect(costAt('Magic Guild Store', NATURE, n, 137)).toBeLessThanOrEqual(14_800);
        expect(costAt('Magic Guild Store', NATURE, n + 1, 137)).toBeGreaterThan(14_800);
    });
    test('no more than the yews cannot do without, less what is banked', () => {
        expect(bought({ shelf: 800, coins: 900_000 })).toBe(BOW_NATURES);
        expect(bought({ shelf: 800, coins: 900_000, banked: 150 })).toBe(BOW_NATURES - 150);
        expect(bought({ shelf: 90, coins: 900_000 })).toBe(90);
    });
    test.each([
        ['a full shelf', { shelf: SHORT_SHELF }],
        ['a bare shelf', { shelf: 0 }],
        ['coins the next legs state', { shelf: 137, coins: 15_000, keep: 15_000 }],
        ['no route', { shelf: 137, outsideARoute: true as const }],
        ['a second time', { shelf: 137, ran: ['buy-more'] }],
    ] as [string, Visit][])('none with %s, and the visit is done', (_, o) => {
        expect(bought(o)).toBe(0);
        expect(plan.until!(view(o))).toBe(true);
    });
    test('a short Law shelf with 12,000 coins: what part 2 still waits for is not spent on Natures', () => {
        const short = { shelf: 137, coins: 12_000, keep: 200, laws: 3, ran: ['buy'] };
        const missing = runesCostEmpty(view(short), TELEPORT_VISIT);
        expect(missing).toBe(47 * 240);
        expect(bought(short)).toBeLessThan(10);
        const n = bought({ ...short, coins: 15_000 });
        expect(costAt('Magic Guild Store', NATURE, n, 137)).toBeLessThanOrEqual(15_000 - 200 - missing);
        expect(n).toBeGreaterThan(0);
        // part 4 has no retry to keep coins for, nor has part 2 with the Law runes it waits for
        expect(bought({ ...short, agility: 99 })).toBeGreaterThan(80);
        expect(bought({ ...short, laws: 34 })).toBeGreaterThan(80);
    });
    test.each([
        ['2-fishing', 'guild-runes-teleport', 1, 50],
        ['4-unlocks', 'guild-runes-teleport-late', 99, 1],
    ])(
        'a restart at the counter with Natures in the pack: ironman-%s is not done until they are banked',
        async (part, name, agility, laws) => {
            const at = { shelf: 0, held: 120, agility, laws };
            for (const tile of [GUILD_STORE, { x: 2612, z: 3092 }]) {
                expect((await restartUntil(part, name, { ...at, at: tile })).until).toBe(false);
            }
            expect((await restartUntil(part, name, { ...at, held: 0, banked: 120 })).until).toBe(true);
            // yew-kit's own Natures at the counter, and those carried for alching elsewhere, walk nobody back
            expect((await restartUntil(part, name, { ...at, squire: true })).until).toBe(true);
            expect((await restartUntil(part, name, { ...at, at: { x: 3200, z: 3400 } })).until).toBe(true);
        },
    );
    test.each([
        ['at the counter', GUILD_STORE],
        ['in the bank', { x: 2612, z: 3092 }],
    ])('the Slayer route, whose plan stows nothing, has the leg met with Natures in the pack %s', async (_, at) => {
        const { def } = await loadRoute('skill-slayer');
        const leg = def.legs.find(l => l.name === 'guild-runes-teleport')!;
        const v = view({ shelf: 0, held: 120, laws: 50, at });
        expect(leg.plan).toBe('guild-runes-teleport');
        expect(leg.until(v)).toBe(true);
        expect(leg.once!.made!(v)).toBe(true);
    });
    test('part 2 does not close the errand before the Natures are banked: part 4 would then not be played', async () => {
        const at = { shelf: 0, held: 120, agility: 99, laws: 50 };
        expect((await restartUntil('2-fishing', 'guild-runes-teleport', at)).made).toBe(false);
        expect((await restartUntil('2-fishing', 'guild-runes-teleport', { ...at, held: 0 })).made).toBe(true);
    });
    test('a restart with 40 Law runes and the Natures in the pack earns no coins first: the bank is the first act', async () => {
        const { def } = await loadRoute('ironman-2-fishing');
        const leg = def.legs.find(l => l.name === 'guild-runes-teleport')!;
        const v = view({ shelf: 0, held: 120, laws: 40, coins: 0, keep: 0 });
        expect(typeof leg.coins === 'function' ? leg.coins(v) : leg.coins).toBe(0);
        expect(phaseFor(v)).toBe('bank-coins');
    });
    test("part 4's late visit, started again with runes short and no coins, ends after it banked the Natures", async () => {
        const at = { shelf: 0, laws: 0, coins: 0, keep: 0, agility: 99 };
        expect(phaseFor(view({ ...at, held: 120 }))).toBe('bank-coins');
        expect(plan.until!(view({ ...at, held: 120 }))).toBe(false);
        const after = { ...at, banked: 120, ran: ['bank-coins'] };
        expect(plan.until!(view(after))).toBe(true);
        expect((await restartUntil('4-unlocks', 'guild-runes-teleport-late', after)).until).toBe(true);
        // coins still banked are taken out first, and the visit goes on
        expect(plan.until!(view({ ...after, coinsBanked: 5_000 }))).toBe(false);
    });
    test('what was bought is banked before the visit is done', () => {
        const v = view({ shelf: 0, held: 120, ran: ['buy', 'buy-more'] });
        expect(plan.until!(v)).toBe(false);
        expect(phaseFor(v)).toBe('stow');
        expect(plan.until!(view({ shelf: 0, banked: 120, ran: ['buy', 'buy-more', 'stow'] }))).toBe(true);
    });
});
