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
    test('nothing runs while the plan’s `when` is closed, and a shop without a price is refused', () => {
        const { plan } = quest({ when: () => false });
        expect(run({ plan } as never, ALL).stuck).toContain('no phase applies');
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
