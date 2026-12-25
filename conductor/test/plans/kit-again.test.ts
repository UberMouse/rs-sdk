// The shared "kit again after a death" (kitAgain, plans/lib/quest-steps.ts) on a plan of its own: what the bank has from the
// bank, the rest from a shop, a person or an errand, and an end only for what the game gives no second one of, and for coins.
import { describe, expect, test } from 'bun:test';
import { definePlan, type PlanDef } from '../../lib/plan';
import {
    all,
    bank,
    go,
    item,
    kitAgain,
    type KitAgainSpec,
    not,
    type Step,
    who,
    within,
} from '../../plans/lib/quest-steps';
import { type Shelf } from '../../plans/lib/shelves';
import type { EndedRun } from '../../lib/task';
import { next, paramsOf, phaseOf, viewOf } from '../view';
import { world } from '../world';
import { count, gain, type Paper, pay, play, start, take } from './paper-quest';

const AMULET = 'Ghostspeak amulet';
const NET = 'Small fishing net';
const VIAL = 'Vial of water';
const LEGS = "Toad's legs";
const MANUAL = 'Crafting manual';
const GERRANT: Shelf = { npc: 'Gerrant', at: { x: 3013, z: 3225 }, sells: { [NET]: 10, [VIAL]: 5 } };
const OBJ: Record<string, string> = {
    [AMULET]: 'amulet_of_ghostspeak',
    [NET]: 'net',
    [VIAL]: 'vial_water',
    [LEGS]: 'toads_legs',
    [MANUAL]: 'tbwt_crafting_manual',
    Coins: 'coins',
};
type W = Paper<{ seen: boolean; asked: number }>;
const GOAL = [3100, 3100] as const;

const full = ([name, n]: readonly [string, number]) => all(v => v.inv(name) >= n);
/** All five things in the pack at the goal ends it. */
function quest(spec: KitAgainSpec = {}, near = false) {
    const kit = kitAgain(
        [
            { item: NET, due: () => true, from: { shelf: GERRANT, ...(near && { nearer: () => true }) } },
            { item: VIAL, count: 2, due: () => true, from: { shelf: GERRANT } },
            { item: AMULET, due: () => true, from: { person: who('Father Urhney', [3147, 3175, 3]) } },
            { item: LEGS, count: 2, due: () => true, from: { errand: [item('legs', 'Swamp toad', 'Remove-legs')] } },
            { item: MANUAL, due: () => true, from: { never: 'Tinsay writes one alone' } },
        ],
        spec,
    );
    const want: [string, number][] = [NET, AMULET, MANUAL].map(n => [n, 1] as [string, number]);
    const complete = all(...[...want, [VIAL, 2] as const, [LEGS, 2] as const].map(full));
    const steps: Step[] = [
        ...kit.steps((name, visit, when) => bank(name, { x: 3092, z: 3243, radius: 4 }, visit, when)),
        go('goal', GOAL, [complete, not(within(...GOAL, 1))]),
    ];
    const plan: PlanDef = definePlan({
        name: 'kit-again-paper',
        description: 'x',
        phases: steps.flatMap(s => s({ stage: [] })),
        until: all(complete, within(...GOAL, 1)),
        lacks: kit.lacks,
        maxIdlePhases: 20,
    });
    return { kit, plan };
}
const amount = (list: string[], name: string) =>
    list.filter(e => e.split(':')[0] === OBJ[name]).reduce((n, e) => n + Number(e.split(':')[1] ?? 1), 0);
function run({ plan }: ReturnType<typeof quest>, inBank: Record<string, number>, pack: string[] = [], seen = false) {
    const from: W = start([3222, 3218, 0], { seen, asked: 0 }, pack, []);
    from.bank = Object.entries(inBank).flatMap(([name, n]) =>
        name === 'Coins' ? [`coins:${n}`] : Array.from({ length: n }, () => OBJ[name]!),
    );
    return play(
        {
            plan,
            id: 'none',
            levels: {},
            tab: () => 'none',
            journal: () => '',
            bank: (w: W, name: string) => (w.bits.seen ? amount(w.bank, name) : undefined),
            acts: {
                'kit-from-bank': (w: W, p) => {
                    w.bits.seen = true;
                    const kept = new Set((p.depositAllExcept as string[]).map(n => OBJ[n]));
                    const stays = (e: string) => kept.has(e.split(':')[0]);
                    w.bank.push(...w.pack.filter(e => !stays(e)));
                    w.pack = w.pack.filter(stays);
                    for (const { item: name, count: n } of (p.withdraw ?? []) as { item: string; count: number }[]) {
                        const there = amount(w.bank, name);
                        const got = Math.min(there, n - count(w, OBJ[name]!));
                        w.bank = w.bank.filter(e => e.split(':')[0] !== OBJ[name]);
                        const put = (list: string[], k: number) => {
                            if (name === 'Coins') {
                                if (k) list.push(`coins:${k}`);
                            } else for (let i = 0; i < k; i++) list.push(OBJ[name]!);
                        };
                        if (name === 'Coins' && count(w, 'coins')) {
                            const had = count(w, 'coins');
                            take(w, 'coins');
                            put(w.pack, had + got);
                        } else put(w.pack, got);
                        put(w.bank, there - got);
                    }
                },
                'buy-gerrant': (w: W, p) => {
                    for (const { item: name, count: n } of p.buy as { item: string; count: number }[])
                        for (let i = 0; i < n; i++) {
                            pay(w, GERRANT.sells[name]!);
                            gain(w, OBJ[name]!);
                        }
                },
                'again-ghostspeak-amulet': (w: W) => gain(w, OBJ[AMULET]!),
                legs: (w: W) => gain(w, OBJ[LEGS]!),
                beg: (w: W) => gain(w, 'coins:100'),
            },
        },
        from,
    );
}
const ALL = { [NET]: 1, [VIAL]: 2, [AMULET]: 1, [LEGS]: 2, [MANUAL]: 1, Coins: 100 };

describe('kitAgain', () => {
    test('all in the bank: one visit and no other way', () => {
        expect(run(quest(), ALL)).toMatchObject({ path: ['kit-from-bank', 'goal'] });
    });
    test('whatever the bank lacks but the only one is had again, the bank known or not, the pack empty or full', () => {
        const names = [NET, VIAL, AMULET, LEGS];
        for (let bits = 0; bits < 16; bits++)
            for (const seen of [false, true])
                for (const pack of [
                    [],
                    Array.from({ length: 28 }, () => 'bones'),
                    [...Array.from({ length: 27 }, () => 'vial_water'), 'coins:9'],
                ]) {
                    const inBank = {
                        ...ALL,
                        ...Object.fromEntries(names.filter((_, i) => bits & (1 << i)).map(n => [n, 0])),
                    };
                    expect([bits, seen, run(quest(), inBank, pack, seen).stuck]).toEqual([bits, seen, undefined]);
                }
    });
    test('coins in hand, the bank known to have none of it, every other slot taken: the visit makes the room first', () => {
        const pack = [...Array.from({ length: 27 }, () => 'bones'), 'coins:100'];
        const { stuck, path } = run(quest(), { [MANUAL]: 1 }, ['tbwt_crafting_manual', ...pack.slice(1)], true);
        expect(stuck).toBeUndefined();
        expect(path[0]).toBe('kit-from-bank');
    });
    test('one of two in the bank: the other is bought', () => {
        const { stuck, end } = run(quest(), { ...ALL, [VIAL]: 1 });
        expect(stuck).toBeUndefined();
        expect(count(end, 'coins')).toBe(95);
    });
    test('the only one gone: named at the bank with the reason, before anything is bought', () => {
        const { stuck, path } = run(quest(), { ...ALL, [MANUAL]: 0, [NET]: 0 });
        expect(stuck).toContain('plan needs 1 Crafting manual (Tinsay writes one alone)');
        expect(path).toEqual(['kit-from-bank']);
    });
    test('coins short: earned where the plan says how, else the sum is named', () => {
        const poor = { ...ALL, [NET]: 0, [VIAL]: 0, Coins: 3 };
        expect(run(quest(), poor).stuck).toContain('plan needs 17 Coins more');
        const { stuck, path } = run(quest({ earn: [item('beg', 'Cup', 'Beg')] }), poor);
        expect(stuck).toBeUndefined();
        expect(path).toEqual(['kit-from-bank', 'beg', 'buy-gerrant', 'goal']);
    });
    test('coins to be earned with a full pack: a slot is made for them first', () => {
        const pack = Array.from({ length: 28 }, () => 'bones');
        const { stuck } = run(
            quest({ earn: [item('beg', 'Cup', 'Beg')] }),
            { [MANUAL]: 1 },
            pack.with(0, 'tbwt_crafting_manual'),
            true,
        );
        expect(stuck).toBeUndefined();
    });
    test('the plan’s own coins are kept back from the shops', () => {
        expect(run(quest({ coins: () => 95 }), { ...ALL, [NET]: 0 }).stuck).toContain('plan needs 5 Coins more');
    });
    test('a shop nearer than the bank is used though the bank may have one', () => {
        const { path } = run(quest({}, true), { [MANUAL]: 1 }, [
            'coins:50',
            'vial_water',
            'vial_water',
            'toads_legs',
            'toads_legs',
        ]);
        expect(path[0]).toBe('kit-from-bank');
        expect(path.filter(n => n === 'buy-gerrant')).toHaveLength(1);
    });
    test('nothing runs and nothing is missed while the plan’s `when` is closed; a shop without a price is refused', () => {
        const { plan } = quest({ when: () => false });
        expect(run({ plan } as never, { ...ALL, [MANUAL]: 0 }, [], true).stuck).toContain('no phase applies');
        expect(() => kitAgain([{ item: 'Rope', due: () => true, from: { shelf: GERRANT } }])).toThrow(
            'no price for Rope',
        );
    });
    test('a route is asked for all of it, and only the only one is a must', () => {
        expect(
            quest()
                .kit.needs.filter(n => !('optional' in n))
                .map(n => n.item),
        ).toEqual([MANUAL]);
    });
});

const plan = (kit: ReturnType<typeof kitAgain>): PlanDef =>
    definePlan({
        name: 'kit-again-views',
        description: 'x',
        phases: kit
            .steps((name, visit, when) => bank(name, { x: 3092, z: 3243, radius: 4 }, visit, when))
            .flatMap(s => s({ stage: [] })),
        lacks: kit.lacks,
    });
const HAT = 'Wizards hat';
const [BLUE, BLACK] = [579, 1017];
const BETTY: Shelf = { npc: 'Betty', at: { x: 3012, z: 3259 }, sells: { [HAT]: 6 } };

describe('kitAgain: two things of one name', () => {
    const def = plan(kitAgain([{ item: HAT, ids: [BLACK], due: () => true, from: { shelf: BETTY } }]));
    const at = world().player({ at: { x: 3092, z: 3243 } });
    const hat = (id: number) => at.pack({ Coins: 100 }).inv(HAT, 1, { id });
    test('the bank’s other one is seen for what it is after one visit, and the right one is bought by its id', () => {
        const [before, after] = [viewOf(def, hat(BLUE), { bank: { [HAT]: 1 } }), viewOf(def, hat(BLUE))];
        expect(next(def, before)).toBe('kit-from-bank');
        // the pack's blue one goes with it, so that it takes no slot
        const visit = paramsOf(def, 'kit-from-bank', before);
        expect(visit.depositAllExcept).not.toContain(HAT);
        expect(visit.withdraw).toEqual([{ item: HAT, ids: [BLACK], count: 1, upTo: true }]);
        const counted = phaseOf(def, 'kit-from-bank').counts!({ status: 'done' } as EndedRun, before, after);
        const v = viewOf(def, hat(BLUE), { bank: { [HAT]: 2 }, ran: ['kit-from-bank'], counted });
        expect(next(def, v)).toBe('buy-betty');
        expect(phaseOf(def, 'buy-betty').params).toBeFunction();
        const { asked } = phaseOf(def, 'buy-betty').params as unknown as { asked: (x: typeof v) => object };
        expect(asked(v)).toMatchObject({ buy: [{ item: HAT, ids: [BLACK], count: 1 }] });
    });
    test('the right one held is enough', () => {
        expect(next(def, viewOf(def, hat(BLACK), { bank: {} }))).toBeUndefined();
    });
});

describe('kitAgain: an empty shelf', () => {
    const GERRANTS: Shelf = { ...GERRANT, sells: { Harpoon: 10 } };
    const def = plan(kitAgain([{ item: 'Harpoon', due: () => true, from: { shelf: GERRANTS } }]));
    const at = world()
        .player({ at: { x: 3013, z: 3225 } })
        .pack({ Coins: 100 });
    const lack = { shop: 'Gerrant', item: 'Harpoon', short: 1, each: 500 };
    const bare = {
        status: 'failed',
        code: 'sold-out',
        reason: 'out of stock',
        inventoryDelta: {},
        diagnostics: { soldOut: [lack] },
    } as unknown as EndedRun;
    test('each bare look is waited out and tried again, no failure of the plan’s, till the bound ends it by name', () => {
        const failed: Record<string, number> = {};
        const counted: Record<string, number> = {};
        const path: string[] = [];
        let v = viewOf(def, at, { bank: {} });
        while (!def.lacks!(v).length && path.length < 100) {
            const name = next(def, v)!;
            path.push(name);
            failed[name] = (failed[name] ?? 0) + 1;
            if (name === 'buy-gerrant') {
                const phase = phaseOf(def, name);
                for (const line of phase.counts!(bare, v)) counted[line] = (counted[line] ?? 0) + 1;
                expect(phase.elsewhere!(bare, v)).toBe(true);
            } else expect(phaseOf(def, name)).toMatchObject({ onFail: 'retry', maxFails: 13 });
            v = viewOf(def, at, { bank: {}, failed: { ...failed }, counted: { ...counted } });
        }
        expect(path).toEqual([
            ...Array.from({ length: 12 }, () => ['buy-gerrant', 'wait-gerrant']).flat(),
            // a route reads what was sold out off the last phase
            'buy-gerrant',
        ]);
        expect(def.lacks!(v)).toEqual(['1 Harpoon (Gerrant was out of it for 3000 ticks)']);
    });
    test('a shop not reached is a failure that counts', () => {
        const lost = { status: 'failed', reason: 'cannot walk to shop', inventoryDelta: {} } as unknown as EndedRun;
        const v = viewOf(def, at, { bank: {} });
        expect(phaseOf(def, 'buy-gerrant').counts!(lost, v)).toEqual([]);
        expect(phaseOf(def, 'buy-gerrant').elsewhere!(lost, v)).toBe(false);
    });
});

const from = (shelf: Shelf) => ({ due: () => true, from: { shelf } });
test('a long list says itself: keepers of one name, a second store of one man, spares that only the bank has', () => {
    const swords = { 'Steel sword': 500, 'Steel longsword': 750, 'Steel dagger': 190 };
    const SWORDS: Shelf = { npc: 'Shop keeper', at: { x: 3204, z: 3398 }, sells: swords };
    const GENERAL: Shelf = { npc: 'Shop keeper', at: { x: 3218, z: 3415 }, sells: { Hammer: 3 } };
    const RAZMIRE: Shelf = {
        npc: 'Razmire Keelgan',
        at: { x: 3488, z: 3296 },
        trade: '^Trade-General-Store$',
        sells: { [VIAL]: 5 },
    };
    const PLANKS: Shelf = { ...RAZMIRE, trade: '^Trade-Builders-Store$', sells: { Plank: 3 } };
    const never = { due: () => true, from: { never: 'no shop sells it' } };
    const def = plan(
        kitAgain([
            { item: AMULET, due: () => true, from: { person: who('Father Urhney', [3235, 3153, 2]) } },
            { item: 'Steel sword', count: 2, ...from(SWORDS) },
            { item: 'Steel longsword', ...from(SWORDS) },
            { item: 'Steel dagger', ...from(SWORDS) },
            { item: 'Hammer', ...from(GENERAL) },
            { item: VIAL, ...from(RAZMIRE) },
            { item: 'Plank', count: 3, ...from(PLANKS) },
            { item: 'Bronze wire', count: 3, ...never },
            { item: 'Nails', count: 30, ...never },
        ]),
    );
    expect(new Set(def.phases.map(p => p.name)).size).toBe(def.phases.length);
    const at = world().pack({ Coins: 9_000 });
    expect(def.lacks!(viewOf(def, at, { bank: { 'Bronze wire': 2, Nails: 40 } }))).toEqual([]);
    expect(def.lacks!(viewOf(def, at, { bank: { Nails: 40 } }))).toEqual(['3 Bronze wire (no shop sells it)']);
});
