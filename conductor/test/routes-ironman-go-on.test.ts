// The Iron Man route played by a new process after the one before it was cut off in the middle of a leg (a lost line, a kill, a
// crash): which leg comes first, and does the route come to its end by itself. The legs, their ends and who waits for whom are the
// route's own; what a leg does is a stub. The accounts are a real run's (routes-chain.ts). That each plan's first phases start
// from the middle of its leg is routes-ironman-restarts.test.ts.
import { afterAll, describe, expect, test } from 'bun:test';
import { PLAGUE_KIT } from '../plans/plague-kit';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NO_BANK_REACHED } from '../lib/banks';
import type { PlanResult, PlanView } from '../lib/plan';
import { LEFT_MS, restockBook } from '../lib/restock';
import { type LegFailure } from '../lib/leg-failures';
import { type Leg, type LegSpec, taskLegPlan } from '../lib/route';
import { type RouteResult } from '../lib/route-result';
import { type LegRun, runRoute } from '../lib/route-run';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import { xpForLevel } from '../lib/xp';
import { inEntranaBounds } from '../tasks/crafting/glass';
import { stranded } from '../plans/lib/way-out';
import { withBareShops } from './bare-shops';
import { consume, walking } from './react';
import { type Account, chainAccounts, moved, stateOf, viewOf } from './routes-chain';
import { type PlanSimulation, simulatePlan } from './simulate';
import { world } from './world';

const { def } = await loadRoute('ironman');
const { plans } = await loadRoutePlans(def);
const planOf = (spec: LegSpec) => (spec.task ? taskLegPlan(spec) : plans.get(spec)!.def);
const legNo = (name: string) => def.legs.findIndex(l => l.name === name);
const chain = chainAccounts().filter(a => legNo(a.leg) >= 0);
// In memory where the machine has it: thousands of restock books are replaced here, and ext4 writes each through to the disk.
const dir = mkdtempSync(join(existsSync('/dev/shm') ? '/dev/shm' : tmpdir(), 'go-on-'));
afterAll(() => rmSync(dir, { recursive: true }));
let files = 0;

type End = 'done' | 'cut' | 'fails' | 'nowhere' | { deadEnd: string } | { real: Promise<PlanResult> };
interface Game {
    account: Account;
    /** The legs and `<leg>/<prep>`s whose end was brought about, and those that are to do whatever the account has. */
    met: Set<string>;
    due: Set<string>;
    book: string;
    records: Record<string, LegFailure>;
    /** The wall clock, ms. */
    now: number;
    /** How a leg or prep ends; what it changes of the account it changes here. */
    how(name: string, game: Game, run: LegRun): End;
    /** Enough of it was seen: the process is cut off before its next leg. */
    enough?(ran: readonly string[]): boolean;
}
const gameOf = (account: Account, how: Game['how'], due: string[] = []): Game => ({
    account,
    met: new Set(),
    due: new Set(due),
    book: join(dir, `${files++}.json`),
    records: {},
    now: 0,
    how,
});

/** One process: what it ran, and how it ended (null: cut off in the middle of its last). */
async function start(g: Game): Promise<{ ran: string[]; end: RouteResult | null }> {
    const real = new Map<LegSpec, LegSpec>();
    const stub = <T extends LegSpec>(spec: T, key: string): T => {
        const until = (v: PlanView) => {
            if (g.met.has(key)) return true;
            // asked of one that is due too: what the others wait for is read off it (lib/route-needs.ts)
            const is = spec.until(v);
            return is && !g.due.has(key);
        };
        const s = { ...spec, until };
        real.set(s, spec);
        return s;
    };
    const legs = def.legs.map((leg): Leg => ({
        ...stub(leg, leg.name),
        ...(leg.prep && { prep: leg.prep.map(p => stub(p, `${leg.name}/${p.name}`)) }),
    }));
    // a leg's copy is what the plans are asked of
    legs.forEach((s, i) => real.set(s, def.legs[i]!));
    const of = (spec: LegSpec) => real.get(spec) ?? spec;
    const ran: string[] = [];
    const cut = Promise.withResolvers<null>();
    const play = (lr: LegRun): Promise<PlanResult> => {
        const name = lr.prepFor ? `${lr.prepFor}/${lr.leg.name}` : lr.leg.name;
        if (g.enough?.(ran)) {
            cut.resolve(null);
            return new Promise<never>(() => {});
        }
        ran.push(name);
        if (ran.length > 400) throw new Error(`no end: ${ran.slice(-20).join(' ')}`);
        const end = g.how(name, g, lr);
        if (typeof end === 'object' && 'real' in end) return end.real;
        if (end === 'cut') {
            // by a signal: a crash or a lost line has the leg go last after three in a row
            restocks.said();
            cut.resolve(null);
            return new Promise<never>(() => {});
        }
        if (end === 'done') g.met.add(name);
        return Promise.resolve({
            task: `plan:${name}`,
            runId: name,
            status: end === 'done' ? 'done' : 'failed',
            reason:
                end === 'nowhere'
                    ? lr.prepFor
                        ? `bank: preflight: ${NO_BANK_REACHED}`
                        : "walk: can't travel to (3510,3480): No path to (3510, 3480) from (2855, 3366): unreachable"
                    : `${name} stub`,
            ...(typeof end === 'object' && { deadEnd: end.deadEnd, ranOut: true }),
            xpGained: {},
            phases: [],
            recent: [],
        } as unknown as PlanResult);
    };
    const restocks = restockBook({ path: g.book, warn: () => {}, now: () => g.now });
    const running = runRoute(
        { ...def, legs },
        {
            bot: 't',
            stops: [],
            plan: spec => planOf(of(spec)),
            readState: () => stateOf(g.account),
            bank: new Map(viewBank(g.account)),
            runLeg: play,
            runPrep: play,
            appendJournal: () => {},
            failures: {
                records: { ...g.records },
                set: (row, rec) => {
                    if (rec) g.records[row] = rec;
                    else delete g.records[row];
                },
            },
            fingerprintOf: () => 'same',
            wallNow: () => g.now,
            goOn: {
                source: spec => plans.get(of(spec))?.source,
                restocks,
            },
        },
    );
    return { ran, end: await Promise.race([running, cut.promise]) };
}
const viewBank = (a: Account) => {
    const bank = new Map<string, number>();
    for (const { name, count } of a.bank) bank.set(name, (bank.get(name) ?? 0) + count);
    return bank;
};

const CRAFTING = 12;
const crafted = (a: Account, level: number): Account => ({
    ...a,
    xp: a.xp.map((x, i) => (i === CRAFTING ? xpForLevel(level) : x)),
});
const ENTRANA: Account['at'] = [2855, 3366, 0];

/**
 * 23 Dec 2026, 18:00Z on the public server: the temple passed at its dead end, the ghasts done since, and the line lost in the
 * middle of the glass on Entrana.
 */
const onTheIsland = (cuts: number): Game => {
    const ranged = chain.find(a => a.leg === 'buy-pickaxe' && a.when === 'start')!;
    const account = crafted({ ...ranged, done: ranged.done.filter(q => q !== 'mortton'), begun: ['mortton'] }, 80);
    let left = cuts;
    return gameOf(
        account,
        (name, g) => {
            const leg = name.split('/')[0]!;
            if (leg === 'entrana-glass') {
                if (name === leg && left-- > 0) {
                    g.account = { ...crafted(g.account, 90), at: ENTRANA };
                    return 'cut';
                }
                if (name === leg) g.account = { ...crafted(g.account, 99), at: [3047, 3236, 0] };
                return 'done';
            }
            if (inEntranaBounds(g.account.at[0], g.account.at[1])) return 'nowhere';
            return leg === 'mortton-temple' ? { deadEnd: 'no-serum' } : 'done';
        },
        ['ghast-ranged'],
    );
};

test('cut off in the glass on Entrana, the temple passed at its dead end: the glass goes on, and the temple is not played again', async () => {
    const g = onTheIsland(3);
    const first = await start(g);
    expect(first.ran.filter(r => !r.includes('/'))).toEqual(['mortton-temple', 'ghast-ranged', 'entrana-glass']);
    for (const _ of [2, 3]) expect((await start(g)).ran).toEqual(['entrana-glass']);
    const last = await start(g);
    expect(last.ran[0]).toBe('entrana-glass');
    expect(last.ran).not.toContain('mortton-temple');
    expect(last.end?.stop.kind).toBe('complete');
    expect(g.records).toEqual({});
});

test('Razmire not cured by a first run of the temple: a second before the glass, which finishes Crafting after its dead end', async () => {
    let runs = 0;
    const { account, how } = onTheIsland(0);
    const g = gameOf(
        account,
        (name, game, run) => {
            if (name !== 'mortton-temple') return how(name, game, run);
            return runs++ === 0 ? 'fails' : { deadEnd: 'razmire-untreated' };
        },
        ['ghast-ranged'],
    );
    const { ran, end } = await start(g);
    const [again, glass] = [ran.lastIndexOf('mortton-temple'), ran.indexOf('entrana-glass')];
    expect(runs).toBe(2);
    expect(again).toBeLessThan(glass);
    expect(end?.stop.kind).toBe('complete');
});

// ---- every leg ----

const LEGS = def.legs.filter(l => !l.skip);
/** The account in the middle of the leg, where the recorded run has one; else that at the next start it has. */
const middleOf = (leg: string): Account =>
    chain.find(a => a.leg === leg && a.when === 'middle') ??
    chain.find(a => a.leg === leg && a.when !== 'start') ??
    chain.find(a => a.when === 'start' && legNo(a.leg) >= legNo(leg)) ??
    chain.at(-1)!;

/** That leg and three more after it: from there on the route stands as in the case of a later leg. */
const wellPast = (name: string, before?: string) => (ran: readonly string[]) => {
    const legs = ran.filter(r => !r.includes('/'));
    const at = Math.max(legs.indexOf(name), before === undefined ? 0 : legs.indexOf(before));
    return legs.includes(name) && (before === undefined || legs.includes(before)) && legs.length > at + 3;
};
/** Of the legs, those played on to the end of the route: the first, and each tenth. */
const TO_THE_END = 10;

/** The leg cut off once, every leg before it done but `before`, which fails or ends at its dead end. What a new process does. */
async function cutIn(leg: Leg, before: Leg | null) {
    let cut = false;
    const g = gameOf(
        middleOf(leg.name),
        name => {
            if (name === leg.name && !cut) {
                cut = true;
                return 'cut';
            }
            if (cut || !before || name.split('/')[0] !== before.name) return 'done';
            return before.deadEnds && !name.includes('/') ? { deadEnd: before.deadEnds[0]! } : 'fails';
        },
        [leg.name, ...(before ? [before.name] : [])],
    );
    for (const l of LEGS) if (legNo(l.name) < legNo(leg.name) && l !== before) g.met.add(l.name);
    // it stands right behind `before`: not among the next few, it waits for that one
    if (before) g.enough = ran => ran.filter(r => !r.includes('/')).length > 4;
    await start(g);
    delete g.enough;
    if (!cut) return 'not come to';
    if (LEGS.indexOf(leg) % TO_THE_END) g.enough = wellPast(leg.name, before?.name);
    const { ran, end } = await start(g);
    const first = ran[0]?.split('/')[0];
    if (first !== leg.name) return `${first} first`;
    if (!end) return 'goes on';
    return end?.stop.kind === 'complete' ? 'goes on' : `ends ${end?.stop.kind}: ${end?.stop.reason}`;
}

/** What is not gone on with, and why that is right. */
const NOT_GONE_ON: Record<string, string> = {
    'guild-runes-teleport-late: not come to': 'the visit is made once, by guild-runes-teleport before it (Leg.once)',
    'own-laws: not come to': 'played only for a Law shelf found bare (Leg.ifBare)',
};

test('cut off in the middle of any leg, the route goes on with it and comes to its end by itself', async () => {
    const found: string[] = [];
    for (const leg of LEGS) found.push(`${leg.name}: ${await cutIn(leg, null)}`);
    expect(found.filter(f => !f.endsWith(': goes on'))).toEqual(Object.keys(NOT_GONE_ON));
}, 60_000);

test('the same with a leg in front of it put off or passed at its dead end', async () => {
    const wrong: string[] = [];
    let played = 0;
    for (const [i, leg] of LEGS.entries()) {
        // the one before it; and of each with a dead end the leg after it and its stand-in
        const fronts = LEGS.slice(0, i).filter(
            (b, j) => j === i - 1 || (b.deadEnds && (b.standIn === leg.name || j === i - 2)),
        );
        for (const before of fronts) {
            const how = await cutIn(leg, before);
            // it waits for the one before it
            if (how === 'not come to') continue;
            played++;
            if (how !== 'goes on') wrong.push(`${before.name} < ${leg.name}: ${how}`);
        }
    }
    expect(wrong).toEqual([]);
    expect(played).toBeGreaterThan(30);
}, 60_000);

/** The legs whose goal is met in their middle as the recorded run had it: the next one is played, and what was left is little. */
const OVER: Record<string, string> = {
    'skip-tutorial': 'its one talk ends in Lumbridge',
    'first-coins': 'the coins are in the pack',
    'entrana-buckets': 'the Buckets are held, only stash is left: the next bank stop does it',
    'agility-99': 'only runes-back is left, and the next bank stop finds the runes in the bank',
    'priest-in-peril': "only Drezel's last talk is left, which nature-spirit's own talk stands in for",
    'opening-coins': 'only check-bank is left',
    'buy-dragon-dagger': 'only wield-dagger is left, and the legs that fight wear it themselves',
    'bone-yard-prayer': 'the recorded run has its Druid pouch and sickle: the ghasts do the rest of Prayer now',
    'magic-smithing-99': 'three platebodies are left unalched: 1,008 coins',
};

test('by the goals as they are, with the accounts of a real run: the same leg, whatever stands before it', async () => {
    const over = new Set<string>();
    const wrong: string[] = [];
    const ledOut: string[] = [];
    let inside = 0;
    for (const account of chain.filter(a => a.when !== 'start')) {
        const g = gameOf(account, () => 'cut');
        restockBook({ path: g.book, warn: () => {} }).playing(account.leg, '', 0);
        const { ran } = await start(g);
        const first = ran[0]?.split('/')[0];
        if (first === account.leg) {
            // in a closed-off place the leg itself, not its way out of there
            const place = stranded(viewOf(account));
            if (place) inside++;
            if (place && ran[0] !== account.leg) ledOut.push(`${account.leg} (${account.when}) in ${place}: ${ran[0]}`);
            continue;
        }
        if (LEGS.find(l => l.name === account.leg)?.until(viewOf(account))) over.add(account.leg);
        else wrong.push(`${account.leg} (${account.when}): ${first}`);
    }
    expect([...over].sort()).toEqual(Object.keys(OVER).sort());
    expect(wrong).toEqual([]);
    // home from Karamja on the ship at Port Sarim: ashore is its own way on
    expect(ledOut).toEqual(['crafting80 (first phase done) in deck: crafting80/way-out']);
    expect(inside).toBeGreaterThan(10);
}, 60_000);

test('a leg with a stand-in has a dead end, and the stand-in comes after it', () => {
    for (const leg of def.legs.filter(l => l.standIn)) {
        expect(legNo(leg.standIn!)).toBeGreaterThan(legNo(leg.name));
        expect(leg.deadEnds?.length).toBeGreaterThan(0);
    }
});

// ---- coins ----

const coinsOf = (a: Account) => viewOf(a).coins + (viewOf(a).bank('Coins') ?? 0);
const withPurse = (a: Account, count: number): Account => ({
    ...a,
    pack: [{ name: 'Coins', id: 995, count }, ...a.pack.filter(i => i.name !== 'Coins')],
    bank: a.bank.filter(i => i.name !== 'Coins'),
});
/** What the coin leg's own plan ends with, handed this purse: 50 a pick. */
function earned(a: Account, { def: plan, purse }: LegRun): number {
    let coins = coinsOf(a);
    const banked = (count: number) => ({ ...a, bank: [...a.bank, { name: 'Coins', id: 995, count }] });
    const none = { ...withPurse(a, 1), pack: a.pack.filter(i => i.name !== 'Coins') };
    while (!plan.until!(viewOf({ ...banked(coins), pack: none.pack }, purse))) coins += 50;
    return coins;
}
/** What the recorded run's legs took or paid (c6fresh2), to the nearest thousand. */
const PAID: Record<string, number> = {
    'yew-kit': -31_000,
    'fletch-arrows': -23_000,
    'yew-alch': 178_000,
    'silver-bar': -300,
    'buy-dragon-dagger': -30_000,
};
/** The route from `off` on, which fails once, with `coins`: the order it plays part 4 in, and what the knights end with. */
async function putOff(off: string, coins: number, change = (a: Account) => a) {
    const knights: number[] = [];
    const at = chain.find(a => a.leg === off && a.when === 'start') ?? chain.find(a => legNo(a.leg) > legNo(off))!;
    let failed = false;
    const g = gameOf(
        withPurse(change(at), coins),
        (name, game, lr) => {
            if (name === off && !failed) {
                failed = true;
                return 'fails';
            }
            if (name === 'knight-coins') {
                knights.push(earned(game.account, lr));
                game.account = withPurse(game.account, knights.at(-1)!);
                // done by its own goal, not by the word of this test
                return { real: Promise.resolve(ranDone(name)) };
            }
            game.account = withPurse(game.account, Math.max(0, coinsOf(game.account) + (PAID[name] ?? 0)));
            return 'done';
        },
        [off],
    );
    for (const l of LEGS) if (legNo(l.name) < legNo(off)) g.met.add(l.name);
    const { ran, end } = await start(g);
    return { knights, ran: ran.filter(r => !r.includes('/')), end: end?.stop.kind };
}
const ranDone = (name: string) =>
    ({
        task: name,
        runId: name,
        status: 'done',
        reason: 'stub',
        xpGained: {},
        phases: [],
        recent: [],
    }) as unknown as PlanResult;
const noStaff = (a: Account) => moved(a, 'Staff of fire', 'gone') ?? a;

// Before, each of the first six sent the bot for 173,000 coins, up to 10,000 ticks; the yews pay 178,000 once they are cut.
test.each([
    // the yew kit's 76,000, the quest's 300 before it begins and 250 over: 11,600 coins
    ['holy-grail', 64_995, [76_595]],
    ['yew-kit', 64_880, []],
    ['fm-wc-99', 34_105, []],
    ['fletch-arrows', 34_105, []],
    ['zaff-fire', 10_788, []],
    ['yew-alch', 10_788, []],
    ['ranged-bow', 188_964, []],
] as [string, number, number[]][])(
    '%s put off with %i coins: the knights end with %p',
    async (off, coins, sums) => {
        const { knights, ran, end } = await putOff(off, coins, off === 'zaff-fire' ? noStaff : undefined);
        expect(knights).toEqual(sums);
        expect(ran.filter(r => r === off)).toHaveLength(2);
        if (sums.length) expect(ran.slice(0, 3)).toEqual([off, 'knight-coins', 'yew-kit']);
        // the dear ones come once the yews have paid
        expect(ran.indexOf('buy-dragon-dagger')).toBeGreaterThan(ran.indexOf('yew-alch'));
        expect(end).toBe('complete');
    },
    30_000,
);

const isKit = (i: { name: string }) => i.name in PLAGUE_KIT;
const isOfTheHouse = (i: string) => i === 'Spade' || i === 'Picture';

/** 24 Dec 2026, local: cut in plague-kit with the Holy Grail put off; the knights' bank stop took the kit, and Plague City had no step left. */
test('cut in plague-kit with an earlier leg open: the legs in between bank the kit, and Plague City fetches it', async () => {
    const at = chain.find(a => a.leg === 'silver-bar' && a.when === 'start')!;
    const kitIds = Object.entries(PLAGUE_KIT).map(([name, count], i) => ({ name, count, id: 9_100 + i }));
    const place = (a: Account, to: 'pack' | 'bank'): Account => {
        const without = { ...a, pack: a.pack.filter(i => !isKit(i)), bank: a.bank.filter(i => !isKit(i)) };
        return { ...without, [to]: [...without[to], ...kitIds] };
    };
    let cut = false;
    let first: string | undefined;
    const g = gameOf(
        withPurse(place(at, 'bank'), 1_000),
        (name, game, lr) => {
            if ((name === 'holy-grail' || name === 'knight-coins') && !cut) return 'fails';
            if (name === 'plague-kit') {
                if (!cut) {
                    cut = true;
                    return 'cut';
                }
                game.account = place(game.account, 'pack');
            } else if (name === 'knight-coins') {
                game.account = withPurse(place(game.account, 'bank'), earned(game.account, lr));
                return { real: Promise.resolve(ranDone(name)) };
            } else if (name === 'plague-city') {
                const begun = { ...game.account, at: [2575, 3333, 0] as Account['at'], begun: ['elena'] };
                const v = { ...viewOf(begun, lr.purse), runs: () => 0, timesDone: () => 0 };
                const v2 = { ...v, inv: (i: Parameters<typeof v.inv>[0]) => (isOfTheHouse(String(i)) ? 1 : v.inv(i)) };
                first = lr.def.phases.find(p => p.name !== 'journal-read' && p.when!(v2))?.name;
            }
            return 'done';
        },
        ['holy-grail'],
    );
    for (const l of LEGS)
        if (legNo(l.name) < legNo('plague-kit') && l.name !== 'holy-grail' && l.name !== 'knight-coins')
            g.met.add(l.name);
    await start(g);
    expect(cut).toBe(true);
    const { ran } = await start(g);
    expect(ran[0]).toBe('plague-kit');
    const legs = ran.filter(r => !r.includes('/'));
    expect(legs.indexOf('knight-coins')).toBeGreaterThan(0);
    expect(legs.indexOf('plague-city')).toBeGreaterThan(legs.indexOf('knight-coins'));
    expect(first).toBe('kit-back');
}, 30_000);

describe('the coins the legs after the knights spend', () => {
    const before = chain.find(a => a.leg === 'silver-bar' && a.when === 'start')!;
    /** From the knights on, with `coins`; `off` fails first. The Guild's early visit takes 47,000, a full shelf's price. */
    const after = (coins: number, off: string[] = [], cutAt?: string) => {
        const keeps: Record<string, number> = {};
        const fails = new Set(off);
        let cut = false;
        const g = gameOf(
            withPurse(before, coins),
            (name, game, lr) => {
                if (fails.delete(name)) return 'fails';
                if (name === 'knight-coins') {
                    game.account = withPurse(game.account, earned(game.account, lr));
                    return { real: Promise.resolve(ranDone(name)) };
                }
                keeps[name] ??= lr.purse.keep;
                const spends = name === 'guild-runes-early' && !(cut && cutAt === name) ? 47_000 : 0;
                game.account = withPurse(game.account, coinsOf(game.account) - spends);
                if (name !== cutAt || cut) return 'done';
                cut = true;
                return 'cut';
            },
            off,
        );
        for (const l of LEGS) if (legNo(l.name) < legNo('knight-coins') && !off.includes(l.name)) g.met.add(l.name);
        return { g, keeps };
    };

    test.each([
        ['during the visit', 'guild-runes-early', []],
        ['after it', 'lost-city', []],
        ['after it, the Holy Grail put off', 'lost-city', ['holy-grail']],
    ] as [string, string, string[]][])('are not earned again: a restart %s', async (_, inLeg, off) => {
        const { g } = after(173_050, off, inLeg);
        const cutOff = await start(g);
        // it is put off in truth: tried, and still open
        expect(cutOff.ran).toEqual(expect.arrayContaining(off));
        expect(coinsOf(g.account)).toBe(126_050);
        const { ran, end } = await start(g);
        expect(ran[0]).toBe(inLeg);
        expect(ran).not.toContain('knight-coins');
        expect(end?.stop.kind).toBe('complete');
    });
    test('leave the later legs theirs: the knights behind it, a leg keeps what those state', async () => {
        const { g, keeps } = after(173_000);
        g.how = (how => (name, game, lr) => {
            if (name === 'silver-bar') game.account = withPurse(game.account, 172_900);
            return how(name, game, lr);
        })(g.how);
        await start(g);
        expect(keeps['silver-bar']).toBeGreaterThan(60_000);
        expect(keeps['guild-runes-early']).toBeGreaterThan(60_000);
        // a purchase put off before the knights and made after them
        const late = after(173_000, ['yew-kit']);
        await start(late.g);
        expect(late.keeps['yew-kit']).toBeGreaterThan(20_000);
        // the knights themselves put off: they will earn it
        const poor = after(1_000, ['knight-coins']);
        await start(poor.g);
        expect(poor.keeps['silver-bar']).toBe(0);
    });
});

// ---- every shop bare ----

const COINS = { name: 'Coins', id: 995, count: 1_000 };
/** What a leg, or its prep, cannot go on without, where in the recorded run it stands and the phase that buys it. */
const BARE: [name: string, when: string, items: string[], phase: string][] = [
    [
        'knights-sword/ks-prep',
        'first phase done',
        ['Bucket', 'Jug', 'Bucket of water', 'Jug of water'],
        'shop-containers',
    ],
    // the flour is held: the berries alone, which no other shop has
    ['knights-sword/ks-prep', 'shopping done', ['Redberries'], 'shop-flour'],
    ['merlins-crystal/merlins-prep', 'first phase done', ['Tinderbox', 'Bucket'], 'buy-tinderbox-bucket'],
    ['fm-wc-99', 'first phase done', ['Tinderbox'], 'buy-tinderbox'],
    ['plague-kit', 'start', ['Bucket'], 'buckets'],
    ['shantay-shopping', 'first phase done', ['Hammer'], 'buy'],
    ['crafting80', 'first phase done', ['Shears'], 'buy-shears'],
    // plans/food-stock.ts, as part 4's food-stock leg
    ['harpoon-99', 'before the last phase', ['Harpoon', 'Lobster pot'], 'buy-pot'],
];

test.each(BARE)(
    '%s with every shop bare: its waits logged out, then the legs that can do without it, and it is come back to',
    async (name, when, items, phase) => {
        const [leg, prep] = name.split('/') as [string, string?];
        const recorded = chain.find(a => a.leg === leg && a.when === when)!;
        const without = items.reduce((a, item) => moved(a, item, 'gone') ?? a, recorded);
        const account = { ...without, pack: [...without.pack.filter(i => i.name !== 'Coins'), COINS] };
        let bare = true;
        const asked: string[][] = [];
        const g = gameOf(
            account,
            (n, _, lr) => {
                if (n !== name || !bare) return 'done';
                const played = withBareShops(lr.def, stateOf(account), {
                    bank: viewBank(account),
                    ...(lr.waitsOut && { waitsOut: lr.waitsOut }),
                });
                return { real: played.then(p => (asked.push(p.asked), p.result)) };
            },
            [leg, ...(prep ? [name] : [])],
        );
        for (const l of LEGS) if (legNo(l.name) < legNo(leg)) g.met.add(l.name);

        // each a process of its own, so logged out between: nothing but the leg is played
        for (const _ of [1, 2]) {
            const { ran, end } = await start(g);
            expect(ran.at(-1)).toBe(name);
            expect(ran.filter(r => r.split('/')[0] !== leg)).toEqual([]);
            expect(end?.stop.kind).toBe('restock');
            g.now += 10 * 60_000;
        }
        // then it is put off, and others are played
        const { ran, end } = await start(g);
        expect(ran[0]).toBe(name);
        expect(ran.filter(r => r.split('/')[0] !== leg).length).toBeGreaterThan(0);
        expect(ran.filter(r => r === name)).toHaveLength(1);
        expect(end?.stop).toMatchObject({ kind: 'put-off', leg });
        expect(end?.stop.reason).toContain('its waits used up');
        expect(asked).toHaveLength(3);
        for (const phases of asked) expect(phases).toContain(phase);
        // not at once: the shelf is as bare as it was
        g.now += 10 * 60_000;
        expect((await start(g)).ran).not.toContain(name);

        bare = false;
        g.now += LEFT_MS;
        g.enough = wellPast(leg);
        const last = await start(g);
        expect(last.ran[0]?.split('/')[0]).toBe(leg);
        expect(last.ran).toContain(name);
        expect(last.end?.stop.kind ?? 'goes on').toMatch(/^(goes on|complete)$/);
    },
    30_000,
);

const WORN: Record<string, number> = {
    'Amulet of power': 2,
    'Dramen staff': 3,
    'Mirror shield': 5,
    'Climbing boots': 10,
};

test.each([2, 0])(
    'cut off under attack at 30 Hitpoints with %i fish: the leg in hand comes first, and the bot eats and gets away before its plan goes on',
    async fish => {
        const at: Account['at'] = [3412, 3535, 0]; // the Slayer Tower
        const middle = chain.find(a => a.leg === 'slayer-99' && a.when === 'middle')!;
        let kept = 0;
        const food = middle.pack.filter(i => i.name === 'Swordfish' && kept++ < fish);
        const pack = [...middle.pack.filter(i => !/^(swordfish|tuna)$/i.test(i.name)), ...food];
        const account = { ...middle, at, hp: 30, pack };
        const base = stateOf(account);
        const equipment = base.equipment.map(i => ({ ...i, slot: WORN[i.name] ?? i.slot }));
        // a demon that hits for 2 every 4 ticks
        const timeline = Array.from({ length: 200 }, (_, t) =>
            world({ ...base, equipment })
                .tick(100 + t)
                .player({
                    hp: 30 - Math.floor(t / 8),
                    maxHp: 99,
                    combatLevel: 110,
                    inCombat: true,
                    lastDamageTick: 100 + t - (t % 4),
                })
                .npc('Abyssal demon', at[0] + 1, at[1], { attacking: true, combatLevel: 124 })
                .build(),
        );
        const react = walking((action, state) => {
            if (/Lumbridge Teleport/.test(action.reason)) {
                let landed: { hp: number; tick: number } | undefined;
                return s => {
                    landed ??= { hp: s.player!.hp, tick: s.tick };
                    // out of the fight the Hitpoints come back by themselves
                    const hp = landed.hp + Math.floor((s.tick - landed.tick) / 10);
                    const calm = world(s).player({ at: { x: 3222, z: 3218 }, hp, inCombat: false, lastDamageTick: -1 });
                    return { ...calm.build(), nearbyNpcs: [] };
                };
            }
            const eaten = consume(action, state);
            if (!eaten) return undefined;
            return s => {
                const after = eaten(s);
                return after === s
                    ? s
                    : world(after)
                          .player({ hp: after.player!.hp + 14 })
                          .build();
            };
        });
        let sim: PlanSimulation | undefined;
        const g = gameOf(
            account,
            (name, _, lr) => {
                if (name !== 'slayer-99' || sim) return 'done';
                const bank = viewBank(account);
                const real = simulatePlan(lr.def, { timeline, react, bank, stops: [{ kind: 'ticks', ticks: 150 }] });
                return { real: real.then(r => ((sim = r), r.result)) };
            },
            ['magic-smithing-99'],
        );
        restockBook({ path: g.book, warn: () => {} }).playing('slayer-99', '', 0);
        expect((await start(g)).ran[0]).toBe('slayer-99');

        const sent = sim!.driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
        const away = sent.findIndex(r => /Lumbridge Teleport/.test(r));
        expect(sent.slice(0, away).filter(r => r.startsWith('Eat '))).toHaveLength(fish);
        expect(sent[0]).toMatch(fish ? /^Eat Swordfish/ : /^Protect from Melee on|Lumbridge Teleport/);
        expect(sent.slice(0, away).filter(r => !/^Eat |^Protect from Melee on|^walk to/.test(r))).toEqual([]);
        const phases = sim!.runs.map(r => r.phase);
        expect(phases.slice(0, 2)).toEqual(['slayer-check', 'escape-attack']);
        expect(sim!.runs[1]!.result.status).toBe('done');
        // then the plan goes on, and first waits for its Hitpoints
        expect(phases.length).toBeGreaterThan(2);
        expect(sim!.result.reason).toBe('reached 150 ticks');
    },
);
