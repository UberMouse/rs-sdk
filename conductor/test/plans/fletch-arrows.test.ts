// The arrow route to Fletching 70: the counts from the XP still to go, the phase each state calls for, a whole run on a
// scripted shop and grove with a restart at every step, and the willows when the shops are short.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { planView } from '../../lib/plan/view';
import { defineTask } from '../../lib/task';
import { xpForLevel } from '../../lib/xp';
import { levelForXp } from '../../lib/xp';
import plan, { arrows, shopCost, STEEL_ARROWS, tipsBought } from '../../plans/fletch-arrows';
import { STARTER_ARROWS } from '../../plans/ranged-prep';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const AT = {
    seers: { x: 2727, z: 3494 },
    guild: { x: 2596, z: 3400 },
    hickton: { x: 2822, z: 3442 },
};

interface Sim {
    at: keyof typeof AT;
    xp: number;
    inv: Record<string, number>;
    /** null: the bank not yet seen by this plan run. */
    bank: Record<string, number> | null;
    realBank: Record<string, number>;
    runs: Record<string, number>;
    stock: Record<string, number>;
}
const SHELF: Record<string, number> = {
    Feather: 1500,
    'Steel arrowtips': 600,
    'Mithril arrowtips': 400,
    'Iron arrowtips': 800,
    Shortbow: 4,
    'Iron arrow': 800,
};
const fresh = (over: Partial<Sim> = {}): Sim => ({
    at: 'seers',
    xp: 0,
    inv: { Knife: 1, 'Steel axe': 1 },
    bank: null,
    realBank: { Coins: 39_000, Feather: 146 },
    runs: {},
    stock: { ...SHELF },
    ...over,
});

const view = (s: Sim) => {
    let w = world().player({ at: AT[s.at] }).skill('Ranged', 1).skill('Fletching', levelForXp(s.xp), s.xp);
    for (const [name, count] of Object.entries(s.inv)) w = w.inv(name, count, { id: 2000 });
    return planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: s.runs[p.name] ?? 0 }])),
        last: null,
        bank: s.bank && new Map(Object.entries(s.bank)),
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
    });
};
const next = (s: Sim) => {
    const v = view(s);
    return plan.phases.find(p => !p.when || p.when(v));
};

const add = (bag: Record<string, number>, item: string, n: number) => {
    bag[item] = (bag[item] ?? 0) + n;
    if (bag[item] <= 0) delete bag[item];
};
/** 15 a use (arrows.rs2). */
function assemble(s: Sim, use: string, on: string, out: string, xpEach: number) {
    const n = Math.min(s.inv[use] ?? 0, s.inv[on] ?? 0);
    add(s.inv, use, -n);
    add(s.inv, on, -n);
    add(s.inv, out, n);
    s.xp += n * xpEach;
}
const WARE_PRICE: Record<string, number> = {
    Feather: 2,
    'Steel arrowtips': 6,
    'Mithril arrowtips': 16,
    'Iron arrowtips': 2,
    Shortbow: 50,
    'Iron arrow': 3,
};

/** What a run of the phase does to the scripted world. */
function run(s: Sim, name: string) {
    const phase = plan.phases.find(p => p.name === name)!;
    const params = (typeof phase.params === 'function' ? phase.params(view(s)) : phase.params) as {
        depositAllExcept?: string[];
        withdraw?: { item: string; count: number }[];
        buy?: { item: string; count: number }[];
    };
    s.runs[name] = (s.runs[name] ?? 0) + 1;
    switch (name) {
        case 'draw-stock':
            for (const [item, n] of Object.entries(s.inv))
                if (!params.depositAllExcept!.includes(item)) {
                    add(s.realBank, item, n);
                    add(s.inv, item, -n);
                }
            for (const { item, count } of params.withdraw!) {
                const n = Math.min(count - (s.inv[item] ?? 0), s.realBank[item] ?? 0);
                if (n > 0) {
                    add(s.realBank, item, -n);
                    add(s.inv, item, n);
                }
            }
            s.bank = { ...s.realBank };
            break;
        case 'buy-feathers':
        case 'buy-tips':
        case 'buy-starter':
            s.at = name === 'buy-feathers' ? 'guild' : 'hickton';
            for (const { item, count } of params.buy!) {
                let got = 0;
                const full = SHELF[item]!;
                while (got < count && (s.stock[item] ?? 0) > 0) {
                    const price = shopCost(WARE_PRICE[item]!, full - s.stock[item]! + 1);
                    const unit = price - shopCost(WARE_PRICE[item]!, full - s.stock[item]!);
                    if ((s.inv.Coins ?? 0) < unit) break;
                    add(s.inv, 'Coins', -unit);
                    add(s.inv, item, 1);
                    s.stock[item]!--;
                    got++;
                }
            }
            break;
        case 'chop-logs': {
            while (!phase.until!(view(s))) add(s.inv, 'Logs', 1);
            s.at = 'hickton';
            break;
        }
        case 'cut-shafts': {
            const logs = s.inv.Logs!;
            add(s.inv, 'Logs', -logs);
            add(s.inv, 'Arrow shaft', 15 * logs);
            s.xp += 187.5 * logs;
            break;
        }
        case 'headless':
            assemble(s, 'Feather', 'Arrow shaft', 'Headless arrow', 25);
            break;
        case 'steel':
            assemble(s, 'Steel arrowtips', 'Headless arrow', 'Steel arrow', 125);
            break;
        case 'mithril':
            assemble(s, 'Mithril arrowtips', 'Headless arrow', 'Mithril arrow', 187.5);
            break;
        case 'iron':
            assemble(s, 'Iron arrowtips', 'Headless arrow', 'Iron arrow', 62.5);
            break;
        default:
            throw new Error(`no effect for ${name}`);
    }
}

/**
 * Runs the plan to its end, or to the first willow phase. `restart` forgets the run's memory after every phase that is
 * not the bank visit a fresh run opens with.
 */
function play(s: Sim, restart = false) {
    const done: string[] = [];
    for (let i = 0; i < 100; i++) {
        if (plan.until!(view(s))) return done;
        if (restart && done.length && done.at(-1) !== 'draw-stock') {
            s.bank = null;
            s.runs = {};
        }
        const name = next(s)!.name;
        done.push(name);
        if (!(name in EFFECTS)) return done;
        run(s, name);
    }
    throw new Error(`no end: ${done.join(', ')}`);
}
const EFFECTS = Object.fromEntries(
    [
        'draw-stock',
        'buy-feathers',
        'chop-logs',
        'cut-shafts',
        'to-hickton',
        'buy-tips',
        'buy-starter',
        'carry-back',
        'headless',
        'steel',
    ]
        .concat('mithril', 'iron')
        .map(n => [n, true]),
);

/** A phase that does nothing: a shop's fails, as at an empty shelf. */
const stub = (name: string) =>
    defineTask({
        name,
        description: 'fletch-arrows test stub',
        params: z.object({}),
        steps: [
            { name, when: () => true, run: () => (name.startsWith('buy-') ? { fail: 'sold out' } : { done: name }) },
        ],
    });

/** The phases the runner goes through with nothing sold, to the first after them. */
const ran = async (inv: Record<string, number>) => {
    const s = fresh({ xp: xpForLevel(46), inv });
    const phases = plan.phases.map(p => ({ ...p, task: stub(p.name!), params: {} }) as unknown as typeof p);
    const r = await simulatePlan(
        { ...plan, phases, kit: undefined },
        { timeline: [view(s).state], bank: new Map([['Coins', 0]]) },
    );
    return r.runs.map(x => x.phase);
};

const WILLOWS = ['to-seers', 'get-knife', 'bank-and-fetch'];

describe('fletch-arrows: the counts', () => {
    test('from nothing: 600 Steel tips, Mithril for the rest, a Feather an arrow, a log for 15', () => {
        const a = arrows(view(fresh()));
        const { 'Steel arrowtips': steel = 0, 'Mithril arrowtips': mithril = 0, ...others } = a.short;
        expect([steel, others]).toEqual([STEEL_ARROWS, {}]);
        const xp = steel * 162.5 + mithril * 225;
        expect(xp).toBeGreaterThanOrEqual(xpForLevel(70));
        expect(xp - 225).toBeLessThan(xpForLevel(70));
        expect(a.feathers).toBe(a.count);
        expect(a.logs).toBe(Math.ceil(a.count / 15));
    });

    test('parts already held give only the XP still in them', () => {
        const all = arrows(view(fresh())).count;
        const xp = 187.5 * 51 + 25 * 300;
        const a = arrows(view(fresh({ xp, inv: { Knife: 1, 'Headless arrow': 300, 'Arrow shaft': 465 } })));
        expect(a.count).toBeLessThanOrEqual(all);
        expect(a.logs).toBe(0);
        expect(a.feathers).toBe(a.count - 300);
    });

    test('a shop price rises a hundredth a unit, to six times', () => {
        expect(shopCost(6, 1)).toBe(6);
        expect(shopCost(6, 101) - shopCost(6, 100)).toBe(12);
        expect(shopCost(6, 601) - shopCost(6, 600)).toBe(36);
    });
});

describe('fletch-arrows: the run', () => {
    test('banks, buys the Feathers it lacks and the tips, then chops and makes the arrows', () => {
        const s = fresh();
        const done = play(s);
        expect(done.slice(0, 5)).toEqual(['draw-stock', 'buy-feathers', 'buy-tips', 'buy-starter', 'chop-logs']);
        expect([s.inv.Shortbow, s.inv['Iron arrow']]).toEqual([1, STARTER_ARROWS]);
        expect(done).not.toContain('to-seers');
        expect(levelForXp(s.xp)).toBe(70);
        expect(s.inv['Steel arrow']).toBe(STEEL_ARROWS);
        expect(s.stock['Steel arrowtips']).toBe(0);
        expect(s.inv.Coins).toBeGreaterThan(0);
        expect(done.filter(n => n === 'buy-tips')).toHaveLength(1);
        // the first load is small, and its shafts are feathered before more is cut
        expect(done.slice(4, 7)).toEqual(['chop-logs', 'cut-shafts', 'headless']);
    });

    test('forgetting the run before every phase still ends at 70 with the Steel arrows', () => {
        const s = fresh();
        play(s, true);
        expect(levelForXp(s.xp)).toBe(70);
        expect((s.inv['Steel arrow'] ?? 0) + (s.realBank['Steel arrow'] ?? 0)).toBe(STEEL_ARROWS);
    });

    test('a shop short of Steel is made up in Mithril on a second visit', () => {
        const s = fresh({ stock: { Feather: 1500, 'Steel arrowtips': 400, 'Mithril arrowtips': 400 } });
        play(s);
        expect(levelForXp(s.xp)).toBe(70);
        expect(s.inv['Steel arrow']).toBe(400);
    });

    test('Steel and Mithril both sold out: Iron tips to the level of the willows, then those', () => {
        const s = fresh({ stock: { ...SHELF, 'Steel arrowtips': 0, 'Mithril arrowtips': 0 } });
        const done = play(s);
        expect(done.filter(n => n === 'buy-feathers')).toHaveLength(1);
        expect(done).toContain('iron');
        expect(levelForXp(s.xp)).toBe(40);
        expect(WILLOWS).toContain(done.at(-1)!);
    });

    test('Hickton is paid once, whichever tips he had: Iron ones say so too, as tips and as arrows', () => {
        const paid = (inv: Record<string, number>, ranged = 1) => {
            const v = view(fresh({ inv }));
            return tipsBought({ ...v, level: s => (s === 'Ranged' ? ranged : v.level(s)) });
        };
        expect(paid({ Coins: 900, Knife: 1 })).toBe(false);
        for (const item of ['Steel arrowtips', 'Mithril arrow', 'Iron arrowtips', 'Iron arrow'])
            expect([item, paid({ [item]: 40 })]).toEqual([item, true]);
        // Lowe sells Iron arrows too, to an account that has begun Ranged
        expect(paid({ 'Iron arrow': 40 }, 40)).toBe(false);
        // over a whole run on Iron alone, at every step after the counter
        const s = fresh({ stock: { ...SHELF, 'Steel arrowtips': 0, 'Mithril arrowtips': 0 } });
        play(s);
        expect(tipsBought(view(s))).toBe(true);
    });

    test('tips held above the level wait for shafts, not for ever', () => {
        const s = fresh({ stock: { Feather: 1500, 'Steel arrowtips': 40 } });
        play(s);
        expect(s.inv['Steel arrow']).toBe(40);
        expect(levelForXp(s.xp)).toBeGreaterThanOrEqual(40);
    });

    test('every shelf bare ends in the willows, whose one plain log is not cut into shafts', () => {
        const s = fresh({ stock: { Feather: 1500 } });
        const done = play(s);
        expect(done.filter(n => n === 'buy-tips')).toHaveLength(3);
        expect(WILLOWS).toContain(done.at(-1)!);
        s.inv.Logs = 1;
        expect(next(s)!.name).not.toBe('cut-shafts');
    });

    test('too few coins buy what they reach, then the willows', () => {
        const s = fresh({ realBank: { Coins: 9_000, Feather: 146 } });
        const done = play(s);
        expect(s.xp).toBeGreaterThan(xpForLevel(45));
        expect(s.xp).toBeLessThan(xpForLevel(70));
        expect(done.at(-1)).not.toBe('buy-tips');
    });

    test('started again with parts and no coins, it asks no shop: it fletches what it has, then the willows', () => {
        const none: Partial<Sim> = { realBank: { Feather: 20 }, xp: xpForLevel(46) };
        const kit = { Knife: 1, 'Steel axe': 1 };
        for (const [parts, made] of [
            [{ 'Steel arrowtips': 100, Feather: 30 }, 50],
            [{ 'Steel arrowtips': 40, Feather: 300 }, 40],
            [{ 'Mithril arrowtips': 25, 'Headless arrow': 25 }, 25],
            [{ Feather: 300 }, 0],
            [{ 'Steel arrowtips': 40 }, 20],
        ] as [Record<string, number>, number][]) {
            const s = fresh({ ...none, inv: { ...kit, ...parts }, realBank: { ...none.realBank } });
            const done = play(s);
            expect([parts, done.filter(n => n.startsWith('buy-'))]).toEqual([parts, []]);
            expect([parts, (s.inv['Steel arrow'] ?? 0) + (s.inv['Mithril arrow'] ?? 0)]).toEqual([parts, made]);
            expect(WILLOWS).toContain(done.at(-1)!);
        }
        // one coin in the bank is asked for first
        expect(next(fresh({ ...none, realBank: { Coins: 1 } }))!.name).toBe('draw-stock');
    });

    test('an empty shelf of Feathers, or of what ranged-prep wants, does not end the plan', async () => {
        const parts = { Knife: 1, 'Steel axe': 1, Coins: 900, 'Mithril arrowtips': 400, 'Arrow shaft': 1_100 };
        const starter = { Shortbow: 1, 'Iron arrow': STARTER_ARROWS, 'Steel arrowtips': 600 };
        const fed = await ran({ ...parts, ...starter });
        expect(fed.slice(0, 2)).toEqual(['buy-feathers', 'buy-feathers']);
        expect(WILLOWS).toContain(fed[2]!);
        const bare = await ran({ ...parts, 'Steel arrowtips': 600 });
        expect(bare.filter(n => n === 'buy-starter')).toHaveLength(1);
        expect(WILLOWS).toContain(bare.find(n => !n.startsWith('buy-'))!);
    });

    test('a level already reached ends it', () => expect(plan.until!(view(fresh({ xp: xpForLevel(70) })))).toBe(true));
});
