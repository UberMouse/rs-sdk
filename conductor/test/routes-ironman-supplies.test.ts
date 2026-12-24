// What the Iron Man route does when a shelf gave too little: the real legs, needs and book of waits over as many processes as it
// takes, the runs of the legs scripted. The accounts are a real run's (routes-chain.ts).
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memoryDeaths } from '../lib/deaths';
import { type ItemSpec, pattern } from '../lib/intents';
import type { PlanResult, PlanView } from '../lib/plan';
import { restockBook } from '../lib/restock';
import { type FailureLedger, type LegFailure } from '../lib/leg-failures';
import { type Leg, type LegSpec } from '../lib/route';
import { pursePlanned } from '../lib/route-coins';
import { type RouteResult } from '../lib/route-result';
import { runRoute } from '../lib/route-run';
import { routeView } from '../lib/route-view';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import { TELEPORT_KIT } from '../lib/teleport-kit';
import { MAX_XP, xpForLevel } from '../lib/xp';
import { FIRST_VISIT } from '../plans/guild-runes-ironman';
import { herbloreLaws } from '../plans/guild-runes-rc';
import { IRONMAN_COINS } from '../plans/knight-coins';
import { runesCost } from '../plans/lib/guild-runes';
import { naturesRest } from '../plans/lib/ironman';
import { coinsWanted } from '../plans/mortton-temple';
import { type Account, chainAccounts, stateOf, viewOf } from './routes-chain';

const { def } = await loadRoute('ironman');
const { plans } = await loadRoutePlans(def);
const specs: LegSpec[] = def.legs.flatMap(l => [l, ...(l.prep ?? [])]);
const planOf = (spec: LegSpec) => plans.get(specs.find(l => l.name === spec.name)!);
const chain = chainAccounts();
const startOf = (leg: string): Account => chain.find(a => a.leg === leg && a.when === 'start')!;
const legNo = (name: string) => def.legs.findIndex(l => l.name === name);
const bare = (leg: Leg): Leg => ({ ...leg, prep: undefined, coins: undefined, spends: undefined });
const named = (...names: string[]) => names.map(n => bare(def.legs[legNo(n)]!));

const dir = mkdtempSync(join(tmpdir(), 'supplies-'));
afterAll(() => rmSync(dir, { recursive: true }));

const SKILLS = (
    'Attack Defence Strength Hitpoints Ranged Prayer Magic Cooking Woodcutting Fletching Fishing Firemaking ' +
    'Crafting Smithing Mining Herblore Agility Thieving Slayer Stat19 Runecraft'
).split(' ');
const withXp = (a: Account, xp: Record<string, number>): Account => ({
    ...a,
    xp: a.xp.map((x, i) => xp[SKILLS[i]!] ?? x),
});
const xpOf = (a: Account, skill: string) => a.xp[SKILLS.indexOf(skill)]!;
const withRunes = (a: Account, name: string, count: number): Account => {
    const others = (list: Account['bank']) => list.filter(s => s.name !== name);
    return {
        ...a,
        // in the pack: the route keeps its own record of the bank
        pack: count ? [...others(a.pack), { name, id: 561, count }] : others(a.pack),
        bank: others(a.bank),
    };
};
const runesOf = (a: Account, name: string) =>
    [...a.pack, ...a.bank].filter(s => s.name === name).reduce((n, s) => n + s.count, 0);

/** What the route moves its record of the bank by. */
const bankDelta = (from: Account, to: Account): Record<string, number> => {
    const moved: Record<string, number> = {};
    for (const s of to.bank) moved[s.name] = (moved[s.name] ?? 0) + s.count;
    for (const s of from.bank) moved[s.name] = (moved[s.name] ?? 0) - s.count;
    return moved;
};

/** `cut`: the process is stopped by a signal in the leg's run, which ends no more. */
type Run = Partial<PlanResult> & { account: Account; cut?: true };
const MAXED = Object.fromEntries(SKILLS.map(s => [s, MAX_XP]));
let files = 0;
/** Processes one after another on the same files. `play` is a leg's run: what it leaves, and how it ended (done when not said). */
function route(
    legs: Leg[],
    start: Account,
    play: (leg: string, a: Account, purse: PlanView['purse']) => Run,
    keptCounts?: () => ReadonlyMap<string, number>,
) {
    const path = join(dir, `${files++}.json`);
    const records: Record<string, LegFailure> = {};
    const failures: FailureLedger = {
        records,
        set: (row, rec) => {
            if (rec) records[row] = rec;
            else delete records[row];
        },
    };
    const at = { account: start, now: 0 };
    const process = async (): Promise<{ ran: string[]; result: RouteResult }> => {
        const ran: string[] = [];
        at.now += 60_000;
        const restocks = restockBook({ path, warn: () => {}, now: () => at.now });
        const cutOff = Promise.withResolvers<RouteResult>();
        const run = ({ leg, purse }: { leg: LegSpec; purse: PlanView['purse'] }) => {
            ran.push(leg.name);
            const before = at.account;
            const { account, cut, ...end } = play(leg.name, before, purse);
            at.account = account;
            if (cut) {
                restocks.said();
                cutOff.resolve({ stop: { kind: 'stopped' } } as unknown as RouteResult);
                return new Promise<never>(() => {});
            }
            const gained = SKILLS.flatMap((s): [string, number][] => {
                const n = xpOf(account, s) - xpOf(before, s);
                return n > 0 ? [[s, n]] : [];
            });
            return Promise.resolve({
                ...({ task: leg.name, runId: 'r', status: 'done', reason: 'stub', phases: [], recent: [] } as object),
                xpGained: Object.fromEntries(gained),
                bankDelta: bankDelta(before, account),
                ...end,
            } as PlanResult);
        };
        const running = runRoute(
            { name: 'supplies', legs },
            {
                bot: 't',
                stops: [],
                plan: spec => planOf(spec)!.def,
                readState: () => stateOf(at.account),
                bank: new Map(at.account.bank.map(s => [s.name, s.count])),
                runPrep: run,
                runLeg: run,
                appendJournal: () => {},
                failures,
                keptCounts,
                fingerprintOf: () => 'same',
                goOn: {
                    deaths: memoryDeaths(),
                    source: spec => planOf(spec)?.source,
                    restocks,
                },
            },
        );
        return { ran, result: await Promise.race([running, cutOff.promise]) };
    };
    return { at, process };
}

/** The block asks for more fish than when the accounts were recorded. */
const fed = (a: Account) => ({ ...a, bank: [...a.bank, { name: 'Shark', id: 385, count: 200 }] });

describe('the Law runes run out in the middle of Herblore', () => {
    test('the route goes on to Slayer, and makes the rest after it', async () => {
        const legs = def.legs.slice(legNo('herblore-to-slayer')).map(bare);
        const low = { Herblore: xpForLevel(80) };
        const order = [
            'slayer-supplies',
            'power-amulet',
            'slayer-99',
            'ghast-prayer',
            'herblore-99',
            'rc-runes',
            'body-talisman',
            'body-runecraft-99',
        ];
        let herblore = false;
        const { process } = route(legs, fed(startOf('herblore-to-slayer')), (leg, a) => {
            if (leg === 'herblore-to-slayer')
                return {
                    account: withRunes(withXp(a, low), 'Law rune', 2),
                    status: 'failed',
                    code: 'plan-requires',
                    reason: 'plan requires Law runes for the trips',
                    deadEnd: 'no-laws',
                };
            herblore ||= leg === 'herblore-99';
            const after = order[order.indexOf(leg) + 1];
            // the recorded run made the rest of Prayer at the Bone Yard: the ghasts begin with the same account
            const recorded = after === 'ghast-prayer' ? 'bone-yard-prayer' : after;
            const next = recorded ? fed(startOf(recorded)) : withXp(a, MAXED);
            return { account: herblore ? next : withXp(next, low) };
        });
        const first = await process();
        expect(first.ran[0]).toBe('herblore-to-slayer');
        expect(first.ran.filter(l => order.includes(l))).toEqual(order);
        expect(first.result.stop.kind).toBe('complete');
    });
});

/** The Law runes the rest of Herblore takes, by the counts its plan has kept. */
const wanted = (a: Account, counts: ReadonlyMap<string, number>) =>
    herbloreLaws(routeView(stateOf(a), new Map(a.bank.map(s => [s.name, s.count])), undefined, counts));

const ropeless = (list: Account['bank']) => list.filter(s => s.name !== 'Rope');

describe('a Kalphite task and no Rope to be had', () => {
    test('Slayer is played again the first time the shop has one, however often it had none', async () => {
        const start = startOf('slayer-99');
        const without = { ...start, xp: withXp(start, { Slayer: xpForLevel(40) }).xp };
        const bareOf = { ...without, pack: ropeless(without.pack), bank: ropeless(without.bank) };
        let visits = 0;
        const r = route(named('slayer-supplies', 'slayer-99'), bareOf, (leg, a) => {
            if (leg === 'slayer-supplies') {
                const bought = ++visits > 8;
                return { account: bought ? { ...a, bank: [...a.bank, { name: 'Rope', id: 954, count: 1 }] } : a };
            }
            if (runesOf(a, 'Rope') > 0) return { account: withXp(a, MAXED) };
            return {
                account: a,
                status: 'failed',
                code: 'plan-requires',
                reason: 'plan requires a task it can fight',
                deadEnd: 'no-kit',
            };
        });
        let kind = '';
        for (let i = 0; i < 12 && kind !== 'complete'; i++) kind = (await r.process()).result.stop.kind;
        expect(kind).toBe('complete');
        expect(visits).toBe(9);
    });
});

test("Dommik's empty shelf is seen once: the processes after it go straight to Slayer", async () => {
    const legs = named('power-amulet', 'slayer-99');
    const start = startOf('power-amulet');
    const { process } = route(legs, start, (leg, a) =>
        leg === 'power-amulet' ? { account: a } : { account: a, status: 'failed', reason: 'the client went away' },
    );
    const ran = [await process(), await process(), await process()].map(p => p.ran.includes('power-amulet'));
    expect(ran).toEqual([true, false, false]);
});

describe('Herblore without Snape grass, after Slayer', () => {
    const leg = def.legs[legNo('herblore-99')]!;
    const LEGS = [{ ...bare(leg), prep: leg.prep!.filter(p => p.name === 'herblore-laws') }];
    const start = withXp(startOf('herblore-99'), { Herblore: xpForLevel(90) });
    const POOR = new Map([['poor-grass-late', 2]]);
    /** The leg's runs in turn: true ends it at 99, false without Law runes. A Guild visit buys what the counts ask for. */
    const played = (account: Account, counts: Map<string, number>, runs: boolean[]) => {
        const visits: { had: number; got: number }[] = [];
        const r = route(
            LEGS,
            account,
            (name, a) => {
                if (name === 'herblore-laws') {
                    visits.push({ had: runesOf(a, 'Law rune'), got: wanted(a, counts) });
                    return { account: withRunes(a, 'Law rune', wanted(a, counts)) };
                }
                if (runs.shift()) return { account: withXp(a, { Herblore: MAX_XP }) };
                for (const [c, n] of POOR) counts.set(c, n);
                return {
                    account: withRunes(a, 'Law rune', 2),
                    status: 'failed',
                    code: 'plan-requires',
                    reason: 'plan requires Law runes for the trips',
                    deadEnd: 'no-laws',
                };
            },
            () => counts,
        );
        return { ...r, visits };
    };

    test('the Law runes run out: the route buys for the trips without grass, and goes back to the leg', async () => {
        const enough = withRunes(start, 'Law rune', wanted(start, new Map()));
        const r = played(enough, new Map(), [false, true]);
        const ran: string[] = [];
        let end = await r.process();
        ran.push(...end.ran);
        for (let i = 0; i < 3 && end.result.stop.kind !== 'complete'; i++) {
            end = await r.process();
            ran.push(...end.ran);
        }
        expect(end.result.stop.kind).toBe('complete');
        expect(ran).toEqual(['herblore-99', 'herblore-laws', 'herblore-99']);
        expect(r.visits).toEqual([{ had: 2, got: wanted(start, POOR) }]);
    });
});

const broke = (list: Account['bank']) => list.filter(s => s.name !== 'Coins');
const without = (a: Account, ...names: string[]) => names.reduce((x, n) => withRunes(x, n, 0), a);
const coinsOf = (a: Account) => runesOf(a, 'Coins');
describe('Herblore after Slayer with no coins, all its preps played', () => {
    const leg = def.legs[legNo('herblore-99')]!;
    const LAW_AT_EMPTY = 240;
    const start = fed(startOf('herblore-99'));
    const noCoins = { ...start, pack: broke(start.pack), bank: broke(start.bank) };
    const brewing = withXp(noCoins, { Herblore: 694_017 });
    /** One process: leg-coins earns what the purse says, the Guild sells for coins alone, the plan refuses by its own `requires`. */
    const played = async (from: Account) => {
        let short = 0;
        const r = route([leg], from, (name, a, purse) => {
            const laws = runesOf(a, 'Law rune');
            if (name === 'leg-coins')
                return { account: withRunes(a, 'Coins', Math.max(coinsOf(a), purse.need + purse.keep)) };
            if (name === 'teleport-out')
                return { account: { ...withRunes(a, 'Law rune', laws - 1), at: [2965, 3378, 0] } };
            if (name === 'herblore-laws') {
                const got = Math.min(wanted(a, new Map()) - laws, Math.floor(coinsOf(a) / LAW_AT_EMPTY));
                short = wanted(a, new Map()) - laws - got;
                const paid = withRunes(a, 'Coins', coinsOf(a) - got * LAW_AT_EMPTY);
                return { account: withRunes(paid, 'Law rune', laws + got) };
            }
            if (name !== 'herblore-99') return { account: a };
            const unmet = Object.entries(planOf(leg)!.def.requires!).filter(([, ok]) => !ok(viewOf(a)));
            return unmet.length
                ? { account: a, status: 'failed', code: 'plan-requires', reason: unmet.map(([k]) => k).join() }
                : { account: withXp(a, { Herblore: MAX_XP }) };
        });
        const { ran, result } = await r.process();
        return { ran, end: result.stop.kind, short };
    };

    test('7 Laws and a batch without Vials: the coins for them are earned first', async () => {
        const at = without(withRunes(brewing, 'Law rune', 7), 'Vial', 'Vial of water');
        expect(await played(at)).toEqual({ ran: ['leg-coins', 'herblore-99'], end: 'complete', short: 0 });
    });
    test('Vials for the batch in the bank: nothing is earned', async () => {
        const at = withRunes(withRunes(brewing, 'Law rune', 7), 'Vial of water', 200);
        expect(await played(at)).toEqual({ ran: ['herblore-99'], end: 'complete', short: 0 });
    });
    test.each([7, 5])('in Zanaris with %i Laws: the cast out is counted in the coins', async laws => {
        const vials = withRunes(brewing, 'Vial of water', 200);
        const at: Account = { ...withRunes(withRunes(vials, 'Water rune', 20), 'Law rune', laws), at: [2452, 4473, 0] };
        const air = withRunes(at, 'Air rune', 20);
        expect(await played(air)).toEqual({
            ran: ['teleport-out', 'leg-coins', 'herblore-laws', 'herblore-99'],
            end: 'complete',
            short: 0,
        });
    });
});

describe('the Law runes for the rest of Herblore', () => {
    const start = startOf('herblore-99');
    /** The recorded start at another Herblore XP, with these leaves banked. */
    const at = (xp: number, bank: Record<string, number>) =>
        Object.entries(bank).reduce((a, [leaf, n]) => withRunes(a, leaf, n), withXp(start, { Herblore: xp }));

    // What the accounts of 2026-12-24 went on to cast from there.
    test.each([
        ['the start, Herblore 84', 352_721, { 'Dwarf weed': 5 }, 98],
        ['c6fresh2 after Slayer', 694_017, { 'Dwarf weed': 5 }, 32],
        ['all leaves banked, 13 wines to take', 894_123, { 'Dwarf weed': 13, Cadantine: 17 }, 20],
        ['all leaves banked, 5 wines to take', 924_161, { 'Dwarf weed': 5, Cadantine: 19 }, 9],
    ])('%s: enough for what it cast', (_, xp, bank, cast) => {
        expect(wanted(at(xp, bank), new Map())).toBeGreaterThanOrEqual(cast);
    });

    /**
     * Processes on a Guild shelf that holds `shelf` Laws and gets `back` between two of them. A run of the leg casts what is
     * held down to the 2 its plan cannot begin a trip with, for 7,000 XP each.
     */
    const played = async (laws: number, shelf: number, back = 0, processes = 1) => {
        const leg = def.legs[legNo('herblore-99')]!;
        const prep = leg.prep!.filter(p => p.name === 'herblore-laws');
        const from = withXp(start, { Herblore: 352_721 });
        const asked: number[] = [];
        const r = route([{ ...bare(leg), prep }], withRunes(from, 'Law rune', laws), (name, a) => {
            const held = runesOf(a, 'Law rune');
            if (name === 'herblore-laws') {
                const lacks = wanted(a, new Map()) - held;
                asked.push(lacks);
                const got = Math.min(Math.floor(shelf), lacks);
                shelf -= got;
                return {
                    account: withRunes(a, 'Law rune', held + got),
                    ...(got && { bought: { 'law rune': got } }),
                    ...(got < lacks && {
                        soldOut: [{ shop: 'Magic Store owner', item: 'Law rune', short: lacks - got, each: 300 }],
                    }),
                };
            }
            const xp = Math.min(MAX_XP, xpOf(a, 'Herblore') + (held - 2) * 7_000);
            const after = withRunes(withXp(a, { Herblore: xp }), 'Law rune', 2);
            return xp === MAX_XP
                ? { account: after }
                : { account: after, status: 'failed', code: 'plan-requires', deadEnd: 'no-laws' };
        });
        const ran: string[][] = [];
        const ends: string[] = [];
        for (let i = 0; i < processes && ends.at(-1) !== 'complete'; i++) {
            const { ran: legs, result } = await r.process();
            ran.push(legs.map(l => l.replace('herblore-', '')));
            ends.push(result.stop.kind);
            shelf += back;
        }
        return { ran, ends, asked, xp: xpOf(r.at.account, 'Herblore') };
    };

    test.each([80, 20])('a bare shelf: %i Laws are cast first, and then the leg waits for more', async laws => {
        const r = await played(laws, 0, 0, 3);
        expect(r.ran).toEqual([['99'], ['laws'], ['laws']]);
        expect(r.ends.slice(1)).toEqual(['restock', 'restock']);
        expect(r.xp).toBe(352_721 + (laws - 2) * 7_000);
    });
    test('a bare shelf and 2 Laws: the leg waits, and plays on as soon as a round is there', async () => {
        const none = await played(2, 0, 0, 2);
        expect(none.ran).toEqual([['laws'], ['laws']]);
        expect(none.ends).toEqual(['restock', 'restock']);
        const some = await played(2, 0, 7.5, 2);
        expect(some.ran).toEqual([['laws'], ['laws', '99']]);
    });
    test('a restart in the middle goes straight on, whatever the shelf had', async () => {
        for (const laws of [80, 20, 7]) expect((await played(laws, 0)).ran).toEqual([['99']]);
        expect((await played(6, 1_000)).ran).toEqual([['laws', '99']]);
    });
    test('a full shelf: one visit, which asks for all the rest takes', async () => {
        const r = await played(80, 1_000, 0, 5);
        expect(r.ran.flat()).toEqual(['99', 'laws', '99']);
        expect(r.ends.at(-1)).toBe('complete');
    });
    test('a shelf at a trickle ends at Herblore 99 with no failure on record', async () => {
        const r = await played(80, 0, 15, 20);
        expect(r.ends.at(-1)).toBe('complete');
        expect(r.ends.slice(1, -1).every(e => e === 'restock' || e === 'failed')).toBe(true);
    });
});

describe('the Nature runes part 6 was short of', () => {
    const LEGS = named('guild-natures', 'magic-smithing-rest', 'smithing-furnace');
    /** Magic as Runecraft leaves it, and 387 bars missing: what c6fresh2 would have lacked with a bare shelf at part 6. */
    const short = withRunes(
        withXp(startOf('body-runecraft-99'), { Magic: MAX_XP, Smithing: MAX_XP - 387 * 937.5, Slayer: MAX_XP }),
        'Nature rune',
        0,
    );
    const few = (bars: number) => withXp(short, { Smithing: MAX_XP - bars * 937.5 });
    /** Plays processes until the route is complete, on a shelf that gets `back` runes between two of them. */
    const until = async (start: Account, shelf: number, back = 7.5) => {
        const r = route(LEGS, start, (leg, a) => {
            const held = runesOf(a, 'Nature rune');
            if (leg === 'guild-natures') {
                const lacks = naturesRest(viewOf(a)) - held;
                const got = Math.min(Math.floor(shelf), lacks);
                shelf -= got;
                return {
                    account: withRunes(a, 'Nature rune', held + got),
                    ...(got && { bought: { 'nature rune': got } }),
                    ...(got < lacks && {
                        soldOut: [{ shop: 'Magic Store owner', item: 'Nature rune', short: lacks - got, each: 300 }],
                    }),
                };
            }
            if (leg === 'smithing-furnace') return { account: withXp(a, { Smithing: MAX_XP }) };
            const smithing = Math.min(MAX_XP, xpOf(a, 'Smithing') + held * 937.5);
            return {
                account: withRunes(withXp(a, { Smithing: smithing }), 'Nature rune', 0),
                ...(smithing < MAX_XP && { status: 'failed', code: 'plan-idle', ranOut: true, deadEnd: 'no-natures' }),
            };
        });
        const ran: string[] = [];
        const waits: number[] = [];
        for (let n = 1; n <= 5; n++) {
            const { result, ran: legs } = await r.process();
            ran.push(...legs);
            if (result.stop.kind === 'complete') return { ran, waits };
            waits.push(result.stop.waitMs ?? 0);
            shelf += back;
        }
        return { ran, waits: null };
    };
    const ALL = ['guild-natures', 'magic-smithing-rest', 'smithing-furnace'];

    test('a bare shelf: the furnace makes every bar, in the same process, with no wait', async () => {
        expect(await until(short, 0)).toEqual({ ran: ALL, waits: [] });
    });
    test('a shelf with some: those are cast, the furnace makes the rest', async () => {
        expect(await until(short, 169)).toEqual({ ran: ALL, waits: [] });
    });
    test('a shelf with all: the furnace is not lit', async () => {
        expect(await until(short, 1_000)).toEqual({ ran: ALL.slice(0, 2), waits: [] });
    });
    test('what one wait brings back is waited for, once', async () => {
        const { ran, waits } = await until(few(5), 0);
        expect(ran).toEqual(['guild-natures', ...ALL.slice(0, 2)]);
        expect(waits).toHaveLength(1);
        expect(waits![0]).toBeGreaterThan(0);
    });
    test('and when others take that too, the furnace makes them', async () => {
        const { ran, waits } = await until(few(5), 0, 0);
        expect(ran).toEqual(['guild-natures', ...ALL]);
        expect(waits).toHaveLength(1);
    });
    test('Magic short too: the shelf is asked again, for no furnace makes Magic', async () => {
        const r = route(LEGS, withXp(short, { Magic: MAX_XP - 1325 }), (leg, a) =>
            leg === 'smithing-furnace'
                ? { account: withXp(a, { Smithing: MAX_XP }) }
                : {
                      account: a,
                      ...(leg === 'magic-smithing-rest' && {
                          status: 'failed',
                          code: 'plan-idle',
                          ranOut: true,
                          deadEnd: 'no-natures',
                      }),
                  },
        );
        expect((await r.process()).result.stop.kind).not.toBe('complete');
        expect((await r.process()).ran).toContain('guild-natures');
    });
    test('no coins at all: the shelf is passed by, and the furnace makes them', async () => {
        const none = { ...short, pack: broke(short.pack), bank: broke(short.bank) };
        expect(await until(none, 1_000)).toEqual({ ran: ALL.slice(1), waits: [] });
    });
    test('a restart at the furnace goes on there, not by the Guild', async () => {
        const r = route(LEGS, short, (leg, a) => ({
            account: leg === 'smithing-furnace' ? withXp(a, { Smithing: xpOf(a, 'Smithing') + 10_000 }) : a,
            ...(leg === 'magic-smithing-rest' && {
                status: 'failed',
                code: 'plan-idle',
                ranOut: true,
                deadEnd: 'no-natures',
            }),
            ...(leg === 'smithing-furnace' && { status: 'failed', reason: 'killed here' }),
        }));
        await r.process();
        expect((await r.process()).ran).not.toContain('guild-natures');
    });
});

describe('the visit for the teleport runes counts once', () => {
    const LEGS = named('guild-runes-teleport-late', 'knights-sword');
    const early = withRunes(startOf('knights-sword'), 'Law rune', 0);
    /** The late visit brings `laws`; the quest casts them all and ends, killed. */
    const twice = async (laws: number) => {
        const r = route(LEGS, early, (leg, a) =>
            leg === 'knights-sword'
                ? { account: withRunes(a, 'Law rune', 0), status: 'failed', reason: 'stub' }
                : { account: withRunes(a, 'Law rune', laws) },
        );
        return [(await r.process()).ran, (await r.process()).ran].map(ran => ran.includes('guild-runes-teleport-late'));
    };

    test('never made, with no Law rune, it is made; its runes cast, a restart leaves it closed', async () => {
        expect(await twice(50)).toEqual([true, false]);
    });
    test('nor does an empty shelf send every restart there again', async () => {
        expect(await twice(0)).toEqual([true, false]);
    });
    test('runes in hand say it was made, in a process that kept no note of it', async () => {
        const leg12 = named('guild-runes-teleport');
        const r = route([...leg12, ...LEGS], withRunes(early, 'Law rune', 5), (_, a) => ({
            account: withRunes(a, 'Law rune', 0),
            status: 'failed',
            reason: 'stub',
        }));
        expect((await r.process()).ran).not.toContain('guild-runes-teleport-late');
        expect((await r.process()).ran).not.toContain('guild-runes-teleport-late');
    });
    test("part 2's closes it too, unless it brought no Law rune", async () => {
        const [first] = named('guild-runes-teleport');
        const beforeAgility = withXp(early, { Agility: 0, Magic: xpForLevel(66), Firemaking: 0, Fletching: 0 });
        for (const [laws, late] of [
            [50, false],
            [0, true],
        ] as const) {
            const r = route([first!, ...LEGS], beforeAgility, (leg, a) => {
                if (leg === 'guild-runes-teleport') return { account: withRunes(a, 'Law rune', laws) };
                // killed in the quest, with Agility made and the runes cast
                const cast = withXp(withRunes(a, 'Law rune', 0), { Agility: MAX_XP });
                return { account: cast, status: 'failed', reason: 'stub' };
            });
            expect((await r.process()).ran[0]).toBe('guild-runes-teleport');
            expect((await r.process()).ran.includes('guild-runes-teleport-late')).toBe(late);
        }
    });
    test('after the course an empty shelf closes both: the route goes there once', async () => {
        const [first] = named('guild-runes-teleport');
        const late = withXp(early, { Agility: MAX_XP, Magic: xpForLevel(67), Firemaking: 0, Fletching: 0 });
        const r = route([first!, ...LEGS], late, (leg, a) =>
            leg === 'guild-runes-teleport' ? { account: a } : { account: a, status: 'failed', reason: 'stub' },
        );
        const ran = [(await r.process()).ran, (await r.process()).ran].flat();
        expect(ran.filter(l => l.startsWith('guild-runes-teleport'))).toEqual(['guild-runes-teleport']);
    });
});

const begins = (a: Account, quest: string): Account => ({ ...a, begun: [...a.begun, quest] });
const ends = (a: Account, quest: string): Account => ({ ...a, done: [...a.done, quest] });

describe("part 6's runes are looked for twice", () => {
    const EARLY = 'guild-runes-early';
    const LATE = 'guild-runes';
    const LEGS = named('read-scroll', EARLY, 'lost-city', LATE, 'death-plateau');
    const NATURE = 'Nature rune';
    /** c6fresh2 with the scroll read: 98 Laws, 199 Natures and 188,688 coins. */
    const start = startOf('lost-city');
    const WANTED: Record<string, number> = Object.fromEntries(
        Object.entries(FIRST_VISIT).map(([rune, n]) => [rune, n(viewOf(start))]),
    );
    const visit = (a: Account, natures: number) =>
        Object.entries(WANTED).reduce(
            (x, [rune, want]) =>
                withRunes(x, rune, rune === NATURE ? Math.min(want, runesOf(a, rune) + natures) : want),
            a,
        );
    interface Game {
        /** Natures on the shelf at the early visit; the late one finds a full shelf. */
        shelf?: number;
        /** What the legs between cast of each rune. */
        cast?: Record<string, number>;
        /** The leg whose first run is cut off, or fails, with nothing done. */
        cut?: string;
        fails?: string;
        from?: Account;
        legs?: Leg[];
    }
    /** What two processes play up to Death Plateau, and the Natures after each visit. */
    const played = async ({ shelf = 1_000, cast = {}, cut, fails, from = start, legs = LEGS }: Game) => {
        const natures: number[] = [];
        let toCut = cut;
        const r = route(legs, from, (leg, a) => {
            if (leg === toCut) {
                toCut = undefined;
                return { account: a, cut: true };
            }
            if (leg === fails) return { account: a, status: 'failed', reason: 'the way there was not found' };
            if (leg === EARLY || leg === LATE) {
                const after = visit(a, leg === EARLY ? shelf : 1_000);
                natures.push(runesOf(after, NATURE));
                return { account: after };
            }
            if (leg === 'lost-city') {
                const spent = Object.entries(cast).reduce(
                    (x, [rune, n]) => withRunes(x, rune, runesOf(x, rune) - n),
                    a,
                );
                return { account: ends(spent, 'zanaris') };
            }
            return { account: begins(a, 'death') };
        });
        const ran = [...(await r.process()).ran, ...(await r.process()).ran];
        return { ran: ran.filter((l, i) => l !== 'death-plateau' && l !== ran[i - 1]), natures };
    };

    test('a full shelf: the early visit brings all, and what is cast after it sends nobody back', async () => {
        const all = { ran: [EARLY, 'lost-city'], natures: [WANTED[NATURE]!] };
        expect(await played({})).toEqual(all);
        // c6fresh2 cast 3 Laws, 2 Water and 1 Earth up to there
        expect(await played({ cast: { 'Law rune': 3, 'Water rune': 2, 'Fire rune': 2, 'Air rune': 30 } })).toEqual(all);
        expect(await played({ cast: { 'Law rune': 20, 'Water rune': 60, 'Fire rune': 30 } })).toEqual(all);
    });
    test.each([0, 150])('%i Natures on it: the later visit goes for the rest', async shelf => {
        const { ran, natures } = await played({ shelf });
        expect(ran).toEqual([EARLY, 'lost-city', LATE]);
        expect(natures).toEqual([199 + shelf, WANTED[NATURE]!]);
    });
    const shortOf = (n: number) => played({ shelf: WANTED[NATURE]! - 199 - n });
    test('ten Natures short are the spare ones, eleven are fetched', async () => {
        expect((await shortOf(10)).ran).toEqual([EARLY, 'lost-city']);
        expect((await shortOf(11)).ran).toEqual([EARLY, 'lost-city', LATE]);
    });
    test('too many Laws cast: the later visit goes for them', async () => {
        expect((await played({ cast: { 'Law rune': 21 } })).ran).toContain(LATE);
    });
    test('cut off in the visit it is made again, cut off after it the shelf is not asked twice', async () => {
        expect((await played({ cut: EARLY })).ran).toEqual([EARLY, 'lost-city']);
        expect(await played({ cut: 'lost-city', shelf: 0 })).toEqual({
            ran: [EARLY, 'lost-city', LATE],
            natures: [199, WANTED[NATURE]!],
        });
    });
    test('the way there not found: Lost City is played all the same, and the later visit brings the runes', async () => {
        const { ran, natures } = await played({ fails: EARLY });
        expect(ran).toEqual([EARLY, 'lost-city', LATE]);
        expect(natures).toEqual([WANTED[NATURE]!]);
    });
    test('cut off before it, the visit is still to come', async () => {
        const from = { ...start, pack: [...start.pack, { name: 'A magic scroll', id: 1505, count: 1 }] };
        expect((await played({ from, cut: 'read-scroll' })).ran[0]).toBe('read-scroll');
        expect((await played({ from, cut: 'read-scroll' })).ran).toContain(EARLY);
    });
    test('with Lost City begun or done, or from a later leg, only the later visit is made, as before', async () => {
        for (const how of [begins, ends])
            expect((await played({ from: how(start, 'zanaris') })).ran.filter(l => l !== 'lost-city')).toEqual([LATE]);
        const legs = named(LATE, 'death-plateau');
        expect((await played({ legs, from: startOf(LATE) })).ran).toEqual([LATE]);
    });

    describe('the coins of the legs between', () => {
        const leg = def.legs[legNo(EARLY)]!;
        const DAGGER = 30_300;
        const PICKAXE = 32_000;
        const viewWith = (coins: number) => {
            const v = viewOf(withRunes(start, 'Coins', coins));
            return { ...v, purse: pursePlanned(def.legs, leg, v) };
        };
        /** The coins its bank stop leaves alone. */
        const keeps = (v: PlanView) => {
            const stop = planOf(leg)!.def.phases.find(p => p.name === 'bank-coins')!;
            const { deposit: back } = (stop.params as (v: PlanView) => { deposit?: { count: number }[] })(v);
            return back![0]!.count;
        };

        test('the dagger, the temple and the pickaxe keep theirs, by what each leg asks', () => {
            const v = viewWith(188_688);
            expect(v.purse.keep).toBeGreaterThanOrEqual(DAGGER + PICKAXE);
            expect(keeps(v)).toBe(v.purse.keep + coinsWanted(v));
            expect(coinsWanted(v)).toBeGreaterThan(30_000);
            // what the runes take at a full shelf is there, with c6fresh2's coins and with no more than the knights top up to
            for (const coins of [188_688, IRONMAN_COINS])
                expect(coins - keeps(viewWith(coins))).toBeGreaterThan(runesCost(v, FIRST_VISIT));
        });
        test('the temple done takes none', () => {
            const v = viewOf(withXp(withRunes(start, 'Coins', 188_688), { Crafting: MAX_XP }));
            const planned = { ...v, purse: pursePlanned(def.legs, leg, v) };
            expect(keeps(planned)).toBe(planned.purse.keep);
        });
        test('coins that reach fewer than 50 Natures make no visit, and it earns none', () => {
            const v = viewWith(0);
            const few = { 'Law rune': FIRST_VISIT['Law rune'], 'Fire rune': FIRST_VISIT['Fire rune'] };
            const rest = { ...few, 'Water rune': FIRST_VISIT['Water rune'], 'Air rune': FIRST_VISIT['Air rune'] };
            const least =
                v.purse.keep + coinsWanted(v) + runesCost(v, rest) + runesCost(v, { [NATURE]: () => 199 + 50 });
            expect([least - 1, least].map(n => leg.until(viewWith(n)))).toEqual([true, false]);
            expect(leg.coins).toBeUndefined();
        });
        test("the legs up to part 6 keep the later visit's coins only while its runes are missing", () => {
            const dagger = def.legs[legNo('buy-dragon-dagger')]!;
            const keep = (a: Account) => pursePlanned(def.legs, dagger, viewOf(ends(a, 'zanaris'))).keep;
            expect(keep(start) - keep(visit(start, 0))).toBeGreaterThan(10_000);
        });
    });

    test("Lost City's tools and the runes of its cast stay in the pack", () => {
        const { depositAllExcept } = (
            planOf(LEGS[1]!)!.def.phases[0]!.params as (v: PlanView) => { depositAllExcept: ItemSpec[] }
        )(viewOf(start));
        const kept = (name: string) => depositAllExcept.some(i => pattern(i, viewOf(start)).test(name));
        for (const name of ['Knife', 'Adamant axe', ...TELEPORT_KIT, NATURE, 'Coins'])
            expect([name, kept(name)]).toEqual([name, true]);
        expect(kept('Bucket')).toBe(false);
    });

    test('with nothing to fetch at the Guild the way from the mine to Yanille casts', () => {
        const way = def.legs[legNo('magic-smithing-99')]!.prep!.find(p => p.name === 'to-yanille');
        const at = (spot: Account['at']) => way!.until(viewOf({ ...startOf('buy-pickaxe'), at: spot }));
        expect(way!.spells).toEqual({});
        expect(at([2995, 9846, 0])).toBe(false);
        // the Guild, the bank, the anvil and the rocks: a restart in the loop goes on there
        for (const spot of [
            [2595, 3088, 1],
            [2613, 3092, 0],
            [2613, 3080, 0],
            [2631, 3142, 0],
        ] as const)
            expect(at([...spot])).toBe(true);
    });
});

describe('no Law rune at part 7', () => {
    const start = fed(startOf('herblore-to-slayer'));
    const LEGS = ['own-laws', 'herblore-to-slayer', 'slayer-supplies'] as const;
    /** What runs from the leg's start with `laws` and `talismans`, no shelf found bare. */
    const ranWith = async (laws: number, talismans: number) => {
        const at = withRunes(withRunes(start, 'Law rune', laws), 'Law talisman', talismans);
        const r = route(named(...LEGS), at, (name, a) => ({
            account:
                name === 'herblore-to-slayer'
                    ? withXp(a, { Herblore: MAX_XP })
                    : ['Rope', 'Shantay pass'].reduce(
                          (x, item) => withRunes(x, item, 1),
                          withRunes(a, 'Law rune', 130),
                      ),
        }));
        const { ran, result } = await r.process();
        return { ran, end: result.stop.kind };
    };
    test.each([0, 1])(
        'and none made (%i talismans): Slayer and its Guild visit come next, Herblore is left to part 9',
        async n => expect(await ranWith(0, n)).toEqual({ ran: ['slayer-supplies'], end: 'complete' }),
    );
    test('with 3 it is played', async () => expect((await ranWith(3, 0)).ran[0]).toBe('herblore-to-slayer'));
});

describe('Slayer with no Law rune', () => {
    const start = withRunes(startOf('slayer-supplies'), 'Law rune', 0);
    const BLOCK_DONE = Object.fromEntries(
        ['Slayer', 'Attack', 'Strength', 'Defence', 'Hitpoints'].map(s => [s, MAX_XP]),
    );

    test('a bare shelf: once the waits are used up the block is played, and not waited for', async () => {
        const lack = { shop: 'Magic Store owner', item: 'Law rune', short: 1, each: 300 };
        const r = route(named('slayer-supplies', 'slayer-99'), start, (name, a) =>
            name === 'slayer-99'
                ? { account: withXp(a, BLOCK_DONE) }
                : { account: a, soldOut: [lack], atCounter: true, bought: {} },
        );
        const ran: string[] = [];
        let end = '';
        for (let i = 0; i < 6 && end !== 'complete'; i++) {
            const { ran: legs, result } = await r.process();
            ran.push(...legs);
            end = result.stop.kind;
        }
        expect({ last: ran.at(-1), blocks: ran.filter(l => l === 'slayer-99').length, end }).toEqual({
            last: 'slayer-99',
            blocks: 1,
            end: 'complete',
        });
    });

    test('its plan refuses nothing for want of them', () => {
        const plan = planOf(def.legs[legNo('slayer-99')]!)!.def;
        // the scripted account has no combat level and wears nothing, which is refused with Law runes as well
        const refused = (laws: number) => {
            const v = viewOf(withRunes(startOf('slayer-99'), 'Law rune', laws));
            return Object.entries(plan.requires!).flatMap(([need, holds]) => (holds(v) ? [] : [need]));
        };
        expect(refused(0)).toEqual(refused(130));
        const laws = (plan.bankNeeds ?? []).filter(n => n.item === 'Law rune');
        expect(laws.map(n => n.optional)).toEqual([true]);
    });
});
