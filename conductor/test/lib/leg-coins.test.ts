// The coins of a route (lib/purse.ts, `Leg.coins`): what a leg earns before it starts, the floor its purchases leave for
// the legs after it, who may go ahead of a blocked leg with them, and the plans that read them.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { definePlan, phase, type PlanDef, type PlanResult, type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import { coinsMissing, owedCoins, spendable } from '../../lib/purse';
import type { TaskResult } from '../../lib/task';
import { waitsFor } from '../../lib/route-needs';
import { COINS_PREP, defineRoute, type Leg } from '../../lib/route';
import { routeWarnings } from '../../lib/route-check';
import { hasItsCoins, sparesCoins, pursePlanned } from '../../lib/route-coins';
import { type LegRun, runRoute } from '../../lib/route-run';
import { routeView } from '../../lib/route-view';
import guildIronman, { FIRST_VISIT } from '../../plans/guild-runes-ironman';
import junglePotion, { FERRIES } from '../../plans/jungle-potion';
import karamjaHome from '../../plans/karamja-home';
import wayOut from '../../plans/way-out';
import knights99 from '../../plans/knights-99';
import legCoins, { FROM_A_MAN, nearestMan } from '../../plans/leg-coins';
import shantay, { shantayCoins } from '../../plans/shantay-shopping';
import wait from '../../tasks/wait';
import { ended } from '../view';
import { type World, world } from '../world';

const level = (skill: string, n: number) => (v: PlanView) => v.level(skill) >= n;
const leg = (name: string, skill: string, more: Partial<Leg> = {}): Leg => ({
    name,
    plan: name,
    trains: [skill],
    until: level(skill, 10),
    ...more,
});
const BASE = world().tick(100).skill('Attack', 1).skill('Mining', 1).skill('Smithing', 1).skill('Magic', 1);
const coins = (w: World, n: number) => w.inv('Coins', n, { id: 995 });
const banked = (n: number) => new Map([['Coins', n]]);
const planOf = (name: string): PlanDef => definePlan({ name, phases: [phase(wait, { ticks: 1 })] });

const shops = (s: { name: string }) =>
    definePlan({ name: s.name, phases: [phase({ ...wait, name: 'shop' }, { ticks: 1 })] });

const result = (over: Partial<PlanResult>): PlanResult =>
    ({
        task: 'plan',
        bot: 'tester',
        runId: 'r',
        status: 'done',
        reason: 'until met',
        xpGained: {},
        inventoryDelta: {},
        phases: [],
        recent: [],
        ...over,
    }) as unknown as PlanResult;

const done = (skill: string, left: number) => (w: World) => coins(w.skill(skill, 10), left);

const purseView = (pack: number, bank: number | null, keep: number, need = 0) =>
    routeView(coins(world(), pack).build(), bank === null ? null : banked(bank), { need, keep });

describe('the coins a leg may spend', () => {
    test('all of the pack but what later legs need and the bank does not hold', () => {
        expect(spendable(purseView(500, 0, 200))).toBe(300);
        expect(spendable(purseView(500, 150, 200))).toBe(450);
        expect(spendable(purseView(500, 5_000, 200))).toBe(500);
        expect(spendable(purseView(100, 0, 200))).toBe(0);
        expect(spendable(purseView(500, 0, 0))).toBe(500);
    });
    test('a bank not yet seen leaves the whole pack to spend', () => {
        expect(spendable(purseView(500, null, 200))).toBe(500);
        expect(owedCoins(purseView(500, null, 200), 600)).toBe(100);
    });
    test('owed: what a cost lacks with the later legs kept', () => {
        expect(owedCoins(purseView(500, 100, 200), 1_000)).toBe(600);
        expect(owedCoins(purseView(100, 0, 200), 50)).toBe(150);
        expect(owedCoins(purseView(500, 5_000, 200), 1_000)).toBe(0);
    });
    test('missing at the start: the need and the floor, pack and bank together', () => {
        expect(coinsMissing(purseView(100, 200, 400, 60))).toBe(160);
        expect(coinsMissing(purseView(300, 200, 400, 60))).toBe(0);
    });
});

const LEGS = [
    leg('one', 'Attack', { coins: 10 }),
    leg('two', 'Mining', { coins: v => (v.level('Smithing') > 5 ? 0 : 20) }),
    leg('never', 'Smithing', { coins: 30, skip: 'never played' }),
    leg('three', 'Magic', { coins: 40 }),
    leg('earner', 'Smithing', { refills: true }),
    leg('after', 'Magic', { coins: 100 }),
    leg('last', 'Mining', { coins: 200 }),
];
const named = (name: string) => LEGS.find(l => l.name === name)!;
const on = (w: World, bank = 0) => routeView(w.build(), banked(bank));

const planned = (name: string, w = BASE) => pursePlanned(LEGS, named(name), on(w));

const keepPast = (behind: string, of = 'after') => pursePlanned(LEGS, named(of), on(BASE), l => l.name === behind).keep;

describe('pursePlanned', () => {
    test('the need is its own, the floor the sum up to the next leg that earns', () => {
        expect(pursePlanned(LEGS.slice(0, 5), named('one'), on(BASE))).toEqual({ need: 10, keep: 60 });
        expect(planned('one')).toEqual({ need: 10, keep: 60 });
        // and what the three put off before it still ask
        expect(planned('earner')).toEqual({ need: 0, keep: 370 });
    });
    test('a leg put off before this one keeps its coins, a leg that is done needs none', () => {
        expect(planned('two')).toEqual({ need: 20, keep: 50 });
        expect(planned('two', BASE.skill('Attack', 10))).toEqual({ need: 20, keep: 40 });
    });
    test('before the leg that was to earn for it is done, a leg keeps nothing: that one earns for the rest', () => {
        expect(planned('after')).toEqual({ need: 100, keep: 0 });
        expect(planned('after', BASE.skill('Smithing', 10))).toEqual({ need: 100, keep: 200 });
    });
    test('one the route is through with earns no more, though the coins spent since leave its goal unmet', () => {
        expect([keepPast('earner'), keepPast('one')]).toEqual([200, 0]);
    });
    test('a leg put off before such an earner and played after it leaves the legs behind it theirs too', () => {
        expect(planned('two').keep).toBe(50);
        expect(keepPast('earner', 'two')).toBe(350);
    });
    test('of a leg and the one that stands in for it only one is counted', () => {
        const first = leg('first', 'Attack', { coins: 10 });
        const second = leg('second', 'Mining', { coins: 30, insteadOf: 'first' });
        const other = leg('other', 'Magic', { coins: 40 });
        const legs = [first, other, second];
        expect(pursePlanned(legs, first, on(BASE))).toEqual({ need: 10, keep: 40 });
        expect(pursePlanned(legs, second, on(BASE))).toEqual({ need: 30, keep: 40 });
        expect(pursePlanned(legs, other, on(BASE))).toEqual({ need: 40, keep: 10 });
        expect(pursePlanned(legs, other, on(BASE.skill('Attack', 10)))).toEqual({ need: 40, keep: 30 });
        const both = [first, second];
        expect(sparesCoins(both, second, on(coins(BASE, 30)))).toBe(true);
        const apart = { ...second, insteadOf: undefined };
        expect(sparesCoins([first, apart], apart, on(coins(BASE, 30)))).toBe(false);
    });
    test('an earner already done earns no more: the legs behind it live off the same coins', () => {
        // two and never count on Smithing; two then needs none
        expect(planned('one', BASE.skill('Smithing', 10))).toEqual({ need: 10, keep: 340 });
    });
});

describe('a leg that has its coins goes ahead of a blocked one', () => {
    const from = { plan: (s: { name: string }) => planOf(s.name) };
    const earner = leg('knights', 'Thieving', { refills: true });
    const buys = leg('buy', 'Fishing', { coins: 100, until: v => v.level('Fishing') >= 10 || v.inv('Coins') < 0 });
    const w = BASE.skill('Thieving', 1).skill('Fishing', 1);
    const there = { view: on(w), coins: true, spares: true };

    test('the amount counts pack and bank, beside what the legs before it state', () => {
        const legs = [earner, leg('sail', 'Mining', { coins: 60 }), buys];
        expect(hasItsCoins(legs, buys, on(coins(w, 100), 59))).toBe(false);
        expect(hasItsCoins(legs, buys, on(coins(w, 100), 60))).toBe(true);
        expect(hasItsCoins(legs, buys, on(coins(w.skill('Mining', 10), 100)))).toBe(true);
    });
    test('it spares what the legs before it cannot do without, unless that is not there', () => {
        const sail = leg('sail', 'Mining', { coins: 60, spends: 1_000 });
        const more = { ...buys, spends: 40 };
        const spares = (held: number, l: Leg = more) => sparesCoins([earner, sail, l], l, on(coins(w, held)));
        expect([59, 60, 199, 200].map(n => spares(n))).toEqual([true, false, false, true]);
        expect(spares(60, { ...buys, coins: 0 })).toBe(true);
        expect(hasItsCoins([sail, more], more, on(coins(w, 199)))).toBe(false);
        expect(hasItsCoins([sail, more], more, on(coins(w, 200)))).toBe(true);
    });
    test('without them it waits for the leg that earns, with them for its levels alone', () => {
        expect(waitsFor(buys, earner, from)).toBe('item Coins');
        expect(waitsFor(buys, earner, from, there)).toBeNull();
        const thief = { ...buys, until: (v: PlanView) => v.level('Fishing') >= 10 && v.level('Thieving') >= 5 };
        expect(waitsFor(thief, earner, from, there)).toBe('Thieving levels');
    });
    test('a blocked leg that spends an amount nobody states still holds it back', () => {
        const silent = leg('silent', 'Mining');
        expect(waitsFor(buys, silent, { plan: shops }, there)).toBe('Coins to spend');
        expect(waitsFor(buys, { ...silent, coins: 60 }, { plan: shops }, there)).toBeNull();
        expect(waitsFor(buys, { ...silent, coins: 60 }, { plan: shops }, { ...there, spares: false })).toBe(
            'Coins to spend',
        );
        // and a leg that shops without stating what for waits for the earner, however much there is
        expect(waitsFor(silent, earner, { plan: shops }, there)).toBe('Coins to spend');
        expect(waitsFor({ ...silent, spends: 60 }, earner, { plan: shops }, there)).toBeNull();
        // one that earns takes nobody's
        expect(waitsFor(earner, { ...silent, coins: 60 }, { plan: shops })).toBeNull();
    });
});

describe('runRoute with coins', () => {
    interface Setup {
        /** What a leg's run makes of the world. */
        does: Record<string, (w: World) => World>;
        dies?: string[];
        fails?: string[];
        goOn?: boolean;
        /** The bank, not seen before the route opens it. */
        unseen?: number;
    }
    /** Plays `legs`; a coins prep brings the pack to what is asked. */
    async function play(legs: Leg[], start: World, { does, dies = [], fails = [], goOn, unseen }: Setup) {
        let opens = 0;
        let state: BotWorldState = start.build();
        const ran: string[] = [];
        const purses: Record<string, LegRun['purse']> = {};
        const run = async (lr: LegRun) => {
            const name = lr.prepFor ? `${lr.prepFor}/${lr.leg.name}` : lr.leg.name;
            ran.push(name);
            purses[name] = lr.purse;
            const w = world(state).tick(state.tick + 10);
            if (lr.leg.name === COINS_PREP.name) {
                state = coins(w, lr.purse.need + lr.purse.keep).build();
                return result({});
            }
            if (fails.includes(name)) return result({ status: 'failed', reason: 'fails' });
            const died = dies[0] === name;
            if (died) dies.shift();
            state = (died ? coins(w, 0) : does[name]!(w)).build();
            return result(died ? { status: 'failed', code: 'died', reason: 'died' } : {});
        };
        const r = await runRoute(defineRoute({ name: 'r', legs }), {
            bot: 'tester',
            tickMs: 200,
            stops: [],
            ...(unseen === undefined
                ? { bank: new Map() }
                : {
                      openBank: async () => {
                          opens++;
                          return { bank: banked(unseen), result: result({}) as unknown as TaskResult };
                      },
                  }),
            plan: s => planOf(s.plan!),
            readState: () => state,
            runLeg: run,
            runPrep: run,
            appendJournal: () => {},
            ...(goOn && { goOn: {} }),
        });
        return { r, ran, purses, opens };
    }
    const BUY = leg('buy', 'Attack', { coins: 100 });
    const SAIL = leg('sail', 'Mining', { coins: 60 });

    test('with the coins there no leg stops to earn, and each run is handed its purse', async () => {
        const { r, ran, purses } = await play([BUY, SAIL], coins(BASE, 200), {
            does: { buy: done('Attack', 80), sail: done('Mining', 20) },
        });
        expect(ran).toEqual(['buy', 'sail']);
        expect(purses).toMatchObject({ buy: { need: 100, keep: 60 }, sail: { need: 60, keep: 0 } });
        expect(r.stop.kind).toBe('complete');
    });
    test('a short purse is filled to the need and the floor before the leg, and once', async () => {
        const { ran } = await play([BUY, SAIL], coins(BASE, 159), {
            does: { buy: done('Attack', 60), sail: done('Mining', 0) },
        });
        expect(ran).toEqual(['buy/leg-coins', 'buy', 'sail']);
    });
    test('a leg that dipped below the floor all the same does not strand the next', async () => {
        const { ran } = await play([BUY, SAIL], coins(BASE, 160), {
            does: { buy: done('Attack', 0), sail: done('Mining', 0) },
        });
        expect(ran).toEqual(['buy', 'sail/leg-coins', 'sail']);
    });
    test('a bank not yet seen is opened for coins only when the pack is short, and may hold them', async () => {
        const does = { buy: done('Attack', 0) };
        const enough = await play([BUY], coins(BASE, 100), { does, unseen: 0 });
        expect([enough.opens, enough.ran]).toEqual([0, ['buy']]);
        const inBank = await play([BUY], coins(BASE, 99), { does, unseen: 1 });
        expect([inBank.opens, inBank.ran]).toEqual([1, ['buy']]);
        const nowhere = await play([BUY], coins(BASE, 99), { does, unseen: 0 });
        expect([nowhere.opens, nowhere.ran]).toEqual([1, ['buy/leg-coins', 'buy']]);
    });
    test('a leg that has paid already makes no trip for the ones behind it', async () => {
        const { ran } = await play(
            [{ ...BUY, coins: v => (v.inv('Bread') > 0 ? 0 : 100) }, SAIL],
            BASE.inv('Bread', 1, { id: 2309 }),
            {
                does: { buy: done('Attack', 0), sail: done('Mining', 0) },
            },
        );
        expect(ran).toEqual(['buy', 'sail/leg-coins', 'sail']);
    });
    test('a leg that earns takes no such step: its own plan is told what to earn', async () => {
        const { ran, purses } = await play([leg('knights', 'Attack', { refills: true, coins: 5 }), SAIL], BASE, {
            does: { knights: done('Attack', 60), sail: done('Mining', 0) },
        });
        expect(ran).toEqual(['knights', 'sail']);
        expect(purses.knights).toMatchObject({ need: 0, keep: 60 });
    });
    test('after a death in a leg that is started again the need is asked again', async () => {
        const { r, ran } = await play([{ ...BUY, restartsOnDeath: 1 }], coins(BASE, 100), {
            does: { buy: done('Attack', 0) },
            dies: ['buy'],
        });
        expect(ran).toEqual(['buy', 'buy/leg-coins', 'buy']);
        expect(r.stop.kind).toBe('complete');
    });
    test('--go-on with the earner blocked: a leg with its coins plays, on its own need, and one without waits', async () => {
        const legs = [
            leg('knights', 'Thieving', { refills: true }),
            leg('fish', 'Fishing', { coins: 100, until: v => v.level('Fishing') >= 10 || v.inv('Coins') < 0 }),
            leg('mine', 'Mining', { coins: 500, until: v => v.level('Mining') >= 10 || v.inv('Coins') < 0 }),
        ];
        const { r, ran, purses } = await play(legs, coins(BASE.skill('Thieving', 1).skill('Fishing', 1), 120), {
            does: { fish: done('Fishing', 20) },
            fails: ['knights'],
            goOn: true,
        });
        expect(ran).toEqual(['knights', 'fish', 'knights']);
        expect(purses.fish).toMatchObject({ need: 100, keep: 0 });
        expect(r.waiting).toEqual([{ leg: 'mine', for: 'knights', why: 'item Coins' }]);
    });
    test('the food it buys is no warning on every leg that pays', () => {
        const r = defineRoute({ name: 'r', legs: [BUY, SAIL] });
        const found = routeWarnings(r, s => ({ def: s.plan === 'leg-coins' ? legCoins : planOf(s.plan!), source: '' }));
        expect(found.filter(w => w.includes('leg-coins'))).toEqual([]);
    });
    test('the step stands where a leg lists it itself, and is no need of the leg', () => {
        const out = { name: 'out', plan: 'x', until: () => true };
        const own = defineRoute({ name: 'r', legs: [leg('a', 'Attack', { coins: 5, prep: [out, COINS_PREP] })] });
        expect(own.legs[0]!.prep!.map(p => p.name)).toEqual(['out', 'leg-coins']);
        // joined into a bigger route it is not added again
        expect(defineRoute({ name: 's', legs: own.legs }).legs[0]!.prep).toHaveLength(2);
        const sources = { plan: (s: { plan?: string }) => (s.plan === 'leg-coins' ? legCoins : planOf(s.plan!)) };
        const [sail] = defineRoute({ name: 'r', legs: [SAIL] }).legs;
        expect(sail!.prep).toHaveLength(1);
        expect(waitsFor(sail!, leg('thief', 'Thieving'), sources)).toBeNull();
    });
});

/** What `plan` picks on the view of `state`. */
function picked(
    plan: PlanDef,
    state: BotWorldState,
    { bank = 0, need = 0, keep = 0, ran = {} as Record<string, number> } = {},
) {
    const view = planView(state, {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, ended(ran[p.name] ?? 0)])),
        last: null,
        bank: banked(bank),
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
        purse: { need, keep },
    });
    const p = plan.phases.find(x => !x.when || x.when(view));
    const params = (typeof p?.params === 'function' ? p.params(view) : p?.params) as Record<string, unknown>;
    return { name: p?.name, params, view };
}

const at = (x: number, z: number, thieving = 99) =>
    world().player({ at: { x, z }, hp: 31, maxHp: 31 }).skill('Thieving', thieving);

describe('leg-coins', () => {
    const market = at(2661, 3308).inv('Bread', 2, { id: 2309 });
    const BETTY = at(3012, 3259).build();

    test('up to 100 come from the nearest Man, more from the knights', () => {
        expect(picked(legCoins, BETTY, { need: FROM_A_MAN })).toMatchObject({
            name: 'man',
            params: { npc: 'Man', area: { x: 3014, z: 3237 } },
        });
        expect(picked(legCoins, BETTY, { need: FROM_A_MAN + 1 }).name).toBe('knights');
    });
    test('below the level of the knights all of it comes from a Man', () => {
        expect(picked(legCoins, at(3222, 3218, 54).build(), { need: 5_000 }).name).toBe('man');
    });
    test('the nearest Man of a bot in a dungeon is the one above it', () => {
        expect(nearestMan(picked(legCoins, at(3220, 9618).build()).view)).toMatchObject({ x: 3222, z: 3218 });
    });
    test('knights begun are not left for a Man for the last coins', () => {
        const last = { need: 1_000, ran: { knights: 1 } };
        expect(picked(legCoins, coins(market, 950).build(), last).name).toBe('knights');
        expect(picked(legCoins, coins(market, 950).build(), { need: 1_000 }).name).toBe('man');
    });
    test('hungry beside the knights it sees to its food first, and nowhere else', () => {
        const hungry = coins(at(2661, 3308), 900).build();
        expect(picked(legCoins, hungry, { need: 5_000 }).name).toBe('to-stall');
        expect(picked(legCoins, BETTY, { need: 5_000 }).name).toBe('knights');
    });
    test('it ends with the need and the floor, pack and bank together, and not before', () => {
        const ends = [99, 100].map(bank =>
            legCoins.until!(picked(legCoins, market.build(), { bank, need: 60, keep: 40 }).view),
        );
        expect(ends).toEqual([false, true]);
    });
    test('a full pack without coins makes room first, as each pick would be lost', () => {
        const ore = world().inv('Iron ore', 1, { id: 440 }).build().inventory[0]!;
        const full = { ...market.build(), inventory: Array.from({ length: 28 }, (_, slot) => ({ ...ore, slot })) };
        expect(picked(legCoins, full, { need: 500 }).name).toBe('room');
    });
    test('on Karamja it earns the fare there and sails before it earns the rest', () => {
        const quay = at(2954, 3147);
        expect(picked(legCoins, quay.build(), { need: 5_000 }).name).toBe('fare');
        expect(picked(legCoins, coins(quay, 30).build(), { need: 5_000 }).name).toBe('ferry');
    });
});

describe('the ways to Karamja and back', () => {
    test('home without the fare: the Man by the quay, then the ferry', () => {
        const quay = world().player({ at: { x: 2954, z: 3147 } });
        expect(picked(karamjaHome, coins(quay, 29).build())).toMatchObject({ name: 'fare', params: { npc: 'Man' } });
        expect(picked(karamjaHome, coins(quay, 30).build()).name).toBe('ferry');
    });
    test('a full pack without a coin gives up its least food for the first ones: no bank is on the island', () => {
        const quay = world().player({ at: { x: 2954, z: 3147 } });
        const fish = quay.inv('Shark', 20, { id: 385 }).inv('Trout', 8, { id: 333 });
        for (const plan of [karamjaHome, legCoins])
            expect(picked(plan, fish.build(), { need: 5_000 })).toMatchObject({
                name: 'fare-room',
                params: { drop: [{ item: '^Trout$', count: 1 }] },
            });
        expect(picked(karamjaHome, quay.inv('Shark', 27, { id: 385 }).build()).name).toBe('fare');
    });
    test('one without food gives up a plain material it has more of, and with none the plan ends by a name', () => {
        const quay = world().player({ at: { x: 2954, z: 3147 } });
        const gear = quay.inv('Rune pickaxe', 24, { id: 1275 });
        const ore = gear.inv('Gold bar', 2, { id: 2357 }).inv('Iron ore', 2, { id: 440 });
        for (const plan of [karamjaHome, legCoins, wayOut])
            expect(picked(plan, ore.build(), { need: 5_000 })).toMatchObject({
                name: 'fare-room',
                params: { drop: [{ item: '^Iron ore$', count: 1 }] },
            });
        // one of each, and nothing plain
        const last = gear
            .inv('Iron ore', 1, { id: 440 })
            .inv('Elemental ore', 2, { id: 2892 })
            .inv('Hammer', 1, { id: 2347 })
            .build();
        const v = { ...routeView(last, null), runs: () => 0, lastDone: () => false, lastFailed: () => false };
        for (const plan of [karamjaHome, wayOut]) {
            expect(plan.phases.find(p => p.when!(v) && !p.until?.(v))?.name).toBeUndefined();
            expect(Object.entries(plan.deadEnds!).find(([, holds]) => holds(v))?.[0]).toBe('karamja-full');
        }
    });
    test('jungle-potion sails with both fares and with nothing less', () => {
        const port = world()
            .player({ at: { x: 3028, z: 3218 } })
            .quests({});
        expect(FERRIES).toBe(60);
        expect(picked(junglePotion, coins(port, 60).build()).name).toBe('ship');
        expect(picked(junglePotion, coins(port, 59).build()).name).toBe('refit');
        expect(picked(junglePotion, coins(port, 59).build(), { ran: { refit: 1 } }).name).toBeUndefined();
    });
});

describe('guild runes keep the floor', () => {
    const yanille = world()
        .player({ at: { x: 2612, z: 3093 } })
        .skill('Magic', 80)
        .skill('Smithing', 80);
    const visit = (pack: number, bank: number, keep: number, ran = {}) =>
        picked(guildIronman, coins(yanille, pack).build(), { bank, keep, ran });

    test('the coins later legs need stay in the bank, or go there from the pack', () => {
        expect(visit(100, 50_000, 6_000)).toMatchObject({
            name: 'bank-coins',
            params: { withdraw: [{ item: 'Coins', count: 44_000, upTo: true }] },
        });
        const heavy = visit(50_000, 2_000, 6_000);
        expect(heavy).toMatchObject({ name: 'bank-coins', params: { deposit: [{ item: 'Coins', count: 4_000 }] } });
        expect(heavy.params.withdraw).toBeUndefined();
    });
    test('with the floor banked it goes to the store', () => {
        expect(visit(46_000, 6_000, 6_000, { 'bank-coins': 1 }).name).toBe('to-store');
    });
    test('outside a route it draws every coin, as before', () => {
        expect(visit(100, 50_000, 0).params.withdraw).toEqual([{ item: 'Coins', count: 50_000, upTo: true }]);
        expect(visit(50_000, 0, 0).name).toBe('to-store');
    });
    test('Law and Fire runes are bought before the Nature runes', () => {
        const store = coins(yanille.player({ at: { x: 2595, z: 3088, level: 1 } }), 9_000).build();
        const { name, params } = picked(guildIronman, store);
        expect(name).toBe('buy');
        expect([...new Set((params.buy as { item: string }[]).map(b => b.item))]).toEqual(Object.keys(FIRST_VISIT));
        expect(Object.keys(FIRST_VISIT)).toEqual(['Law rune', 'Fire rune', 'Water rune', 'Air rune', 'Nature rune']);
    });
});

test('shantay-shopping takes what an emptied shelf asks from a full bank', () => {
    const alKharid = coins(
        world()
            .player({ at: { x: 3269, z: 3167 } })
            .skill('Smithing', 1),
        300,
    ).build();
    const { name, params, view } = picked(shantay, alKharid, { bank: 50_000 });
    expect(name).toBe('kit');
    // 20 passes at 5, a Knife, a Hammer and six Bronze bars at 8, all at six times
    const count = shantayCoins(view);
    expect(count).toBe(6 * (100 + 6 + 1 + 48) + 80);
    expect(params.withdraw).toEqual([{ item: 'Coins', count, upTo: true, fillTo: { items: ['Coins'], count } }]);
});

test('knights-99 goes on past 99 for the coins the next legs need, and no further', () => {
    const market = world()
        .player({ at: { x: 2659, z: 3308 }, hp: 31, maxHp: 31 })
        .inv('Bread', 2, { id: 2309 });
    const ends = (thieving: number, held: number, keep: number) => {
        const { view } = picked(knights99, coins(market.skill('Thieving', thieving), held).build(), { keep });
        const knights = knights99.phases.find(p => p.name === 'knights')!;
        // the phase and the plan end together
        expect(knights.until!(view)).toBe(knights99.until!(view));
        return knights99.until!(view);
    };
    expect(ends(99, 22_000, 40_000)).toBe(false);
    expect(ends(99, 40_000, 40_000)).toBe(true);
    expect(ends(99, 0, 0)).toBe(true);
    expect(ends(98, 90_000, 40_000)).toBe(false);
});
