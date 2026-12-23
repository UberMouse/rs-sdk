// What the Iron Man route does when a shelf gave too little: the real legs, needs and book of waits over as many processes as it
// takes, the runs of the legs scripted. The accounts are a real run's (routes-chain.ts).
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memoryDeaths } from '../lib/deaths';
import type { PlanResult } from '../lib/plan';
import { restockBook } from '../lib/restock';
import { type FailureLedger, type Leg, type LegFailure, type LegSpec, type RouteResult, runRoute } from '../lib/route';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import { MAX_XP, xpForLevel } from '../lib/xp';
import { naturesWanted } from '../plans/lib/ironman';
import { type Account, chainAccounts, stateOf, viewOf } from './routes-chain';

const { def } = await loadRoute('ironman');
const { plans } = await loadRoutePlans(def);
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

type Run = Partial<PlanResult> & { account: Account };
let files = 0;
/** Processes one after another on the same files. `play` is a leg's run: what it leaves, and how it ended (done when not said). */
function route(legs: Leg[], start: Account, play: (leg: string, a: Account) => Run) {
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
        const run = ({ leg }: { leg: LegSpec }) => {
            ran.push(leg.name);
            const before = at.account;
            const { account, ...end } = play(leg.name, before);
            at.account = account;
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
        const result = await runRoute(
            { name: 'supplies', legs },
            {
                bot: 't',
                stops: [],
                plan: spec => plans.get(def.legs.find(l => l.name === spec.name)!)!.def,
                readState: () => stateOf(at.account),
                bank: new Map(at.account.bank.map(s => [s.name, s.count])),
                runPrep: run,
                runLeg: run,
                appendJournal: () => {},
                failures,
                fingerprintOf: () => 'same',
                goOn: {
                    deaths: memoryDeaths(),
                    source: spec => plans.get(def.legs.find(l => l.name === spec.name)!)?.source,
                    restocks: restockBook({ path, warn: () => {}, now: () => at.now }),
                },
            },
        );
        return { ran, result };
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
            'bone-yard-prayer',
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
            const next = after ? fed(startOf(after)) : withXp(a, Object.fromEntries(SKILLS.map(s => [s, MAX_XP])));
            return { account: herblore ? next : withXp(next, low) };
        });
        const first = await process();
        expect(first.ran[0]).toBe('herblore-to-slayer');
        expect(first.ran.filter(l => order.includes(l))).toEqual(order);
        expect(first.result.stop.kind).toBe('complete');
    });
});

describe('the Nature runes part 6 was short of', () => {
    const LEGS = named('guild-natures', 'magic-smithing-rest');
    const short = withRunes(
        withXp(startOf('body-runecraft-99'), { Magic: xpForLevel(89), Smithing: 448_825, Slayer: MAX_XP }),
        'Nature rune',
        0,
    );
    /** Plays processes until the route is complete, on a shelf that gets `brought()` runes between two of them. */
    const until = async (start: number, brought: (nth: number) => number, most: number) => {
        let shelf = start;
        const r = route(LEGS, short, (leg, a) => {
            const held = runesOf(a, 'Nature rune');
            if (leg === 'guild-natures') {
                const lacks = naturesWanted(viewOf(a)) - held;
                const got = Math.min(shelf, lacks);
                shelf -= got;
                return {
                    account: withRunes(a, 'Nature rune', held + got),
                    ...(got && { bought: { 'nature rune': got } }),
                    ...(got < lacks && {
                        soldOut: [{ shop: 'Magic Store owner', item: 'Nature rune', short: lacks - got, each: 300 }],
                    }),
                };
            }
            // five casts and the alch of their platebody
            const plates = held / 6;
            const smithing = xpOf(a, 'Smithing') + plates * 5 * 937.5;
            const magic = xpOf(a, 'Magic') + plates * (5 * 1325 + 1625);
            const done = smithing >= MAX_XP && magic >= MAX_XP;
            return {
                account: withRunes(withXp(a, { Magic: magic, Smithing: smithing }), 'Nature rune', 0),
                ...(!done && { status: 'failed', code: 'plan-idle', ranOut: true, deadEnd: 'no-natures' }),
            };
        });
        const waits: number[] = [];
        for (let n = 1; n <= most; n++) {
            const { result } = await r.process();
            if (result.stop.kind === 'complete') return { n, waits };
            waits.push(result.stop.waitMs ?? 0);
            shelf += brought(n);
        }
        return { n: null, waits };
    };

    test('are waited for logged out, all of them, on a shelf that starts bare', async () => {
        const { n, waits } = await until(0, () => 7.5, 200);
        expect(n).not.toBeNull();
        expect(waits.every(ms => ms >= 300_000)).toBe(true);
    });

    test('someone who buys every one for a day is waited out, and the forging is not blocked for it', async () => {
        const { n, waits } = await until(0, nth => (nth < 100 ? 0 : 7.5), 400);
        expect(n).not.toBeNull();
        // two waits that bring nothing: then the route ends each time, and its supervisor pauses
        expect(waits.slice(0, 5).filter(ms => ms > 0)).toHaveLength(2);
    });

    test('a few now and then are cast as they come, and block nothing', async () => {
        expect((await until(3, nth => (nth % 4 ? 0 : 40), 400)).n).not.toBeNull();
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
});
