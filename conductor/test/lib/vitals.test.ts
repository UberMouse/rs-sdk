// Healing up at the bank a bot stands at: case by case, and over small worlds against a search of every order of moves.
import { describe, expect, test } from 'bun:test';
import { type Body, healStep, type Rules, type Step } from '../../lib/vitals';

type Pieces = Record<string, number>;
const counts = (p: Pieces) => new Map(Object.entries(p));
interface Case {
    what: string;
    hp: number;
    pack?: Pieces;
    bank?: Pieces | null;
    reserve?: Pieces;
    keepPack?: boolean;
    begun?: Pieces;
    more?: Partial<Body>;
    is: Partial<Step> & { do: Step['do'] };
}
const ask = (c: Omit<Case, 'what' | 'is'>): Step =>
    healStep(
        {
            hp: c.hp,
            maxHp: 99,
            pack: counts(c.pack ?? {}),
            bank: c.bank === null ? null : counts(c.bank ?? {}),
            freeSlots: 20,
            bitePending: false,
            poisonHit: 0,
            embattled: false,
            ...c.more,
        },
        { reserve: counts(c.reserve ?? {}), keepPack: c.keepPack ?? false } satisfies Rules,
        c.begun ? counts(c.begun) : null,
    );
const FULL = { Shark: 9, Trout: 64, Tuna: 69, Kebab: 41 };

const cases: Case[] = [
    // when it begins and ends
    { what: '50/99: not begun', hp: 50, bank: FULL, is: { do: 'go' } },
    {
        what: '49/99: the weakest sure food, enough of it for 85 hp',
        hp: 49,
        bank: FULL,
        is: { do: 'withdraw', name: 'Trout', count: 6 },
    },
    { what: 'begun, 84/99: on to the target', hp: 84, bank: FULL, begun: {}, is: { do: 'withdraw', count: 1 } },
    { what: 'begun, 85/99: over', hp: 85, bank: FULL, begun: {}, is: { do: 'go' } },
    // what is not its business
    { what: 'attacked, held or a hit in the air', hp: 39, bank: FULL, more: { embattled: true }, is: { do: 'today' } },
    { what: 'no bank seen open here', hp: 39, pack: { Tuna: 6 }, bank: null, is: { do: 'today' } },
    { what: 'a bite on its way', hp: 39, bank: FULL, more: { bitePending: true }, is: { do: 'today' } },
    { what: 'dead', hp: 0, bank: FULL, is: { do: 'today' } },
    { what: '20/99 with ten Bread: the guard eats them', hp: 20, pack: { Bread: 10, Cake: 3 }, is: { do: 'today' } },
    { what: 'scraps in the bank are no food either', hp: 20, bank: { Shrimps: 50 }, is: { do: 'today' } },
    // the pack's own food
    {
        what: 'own Shark, Trout banked: the Shark stays',
        hp: 39,
        pack: { Shark: 5 },
        bank: { Trout: 9 },
        is: { do: 'withdraw', name: 'Trout' },
    },
    {
        what: 'what was taken out is eaten',
        hp: 39,
        pack: { Shark: 5, Trout: 7 },
        bank: { Trout: 2 },
        begun: { Shark: 5 },
        is: { do: 'eat', name: 'Trout' },
    },
    { what: 'nothing banked: the own food', hp: 39, pack: { Shark: 5 }, is: { do: 'eat', name: 'Shark' } },
    {
        what: 'nothing banked, the own food needed next',
        hp: 39,
        pack: { Shark: 5 },
        keepPack: true,
        is: { do: 'today' },
    },
    // no slot free
    {
        what: 'no slot, the bank has the same: one is eaten',
        hp: 39,
        pack: { Tuna: 26 },
        bank: { Tuna: 5, Trout: 5 },
        keepPack: true,
        more: { freeSlots: 0 },
        is: { do: 'eat', name: 'Tuna' },
    },
    {
        what: 'and taken back in the end',
        hp: 85,
        pack: { Tuna: 25 },
        bank: { Tuna: 5 },
        begun: { Tuna: 26 },
        more: { freeSlots: 1 },
        is: { do: 'withdraw', name: 'Tuna', count: 1 },
    },
    {
        what: 'no slot, the bank has other food',
        hp: 39,
        pack: { Shark: 26 },
        bank: { Trout: 5 },
        more: { freeSlots: 0 },
        is: { do: 'today' },
    },
    {
        what: 'one slot: one piece',
        hp: 39,
        bank: { Tuna: 20 },
        more: { freeSlots: 1 },
        is: { do: 'withdraw', name: 'Tuna', count: 1 },
    },
    {
        what: 'taken back too where nothing more may be eaten',
        hp: 39,
        bank: { Tuna: 1 },
        begun: { Tuna: 1 },
        reserve: { Tuna: 1 },
        keepPack: true,
        is: { do: 'withdraw', name: 'Tuna', count: 1 },
    },
    {
        what: 'half a pizza where the own Trout belongs is eaten first',
        hp: 90,
        pack: { '1/2 meat pizza': 1 },
        bank: { Trout: 1 },
        begun: { Trout: 1 },
        more: { freeSlots: 0 },
        is: { do: 'eat', name: '1/2 meat pizza' },
    },
    // kebabs and poison
    {
        what: 'kebabs with nothing sure at hand',
        hp: 39,
        bank: { Kebab: 41 },
        is: { do: 'withdraw', name: 'Kebab', count: 5 },
    },
    {
        what: 'own Tuna before banked kebabs',
        hp: 39,
        pack: { Tuna: 1 },
        bank: { Kebab: 41 },
        is: { do: 'eat', name: 'Tuna' },
    },
    {
        what: 'own Tuna needed next: the kebabs',
        hp: 39,
        pack: { Tuna: 1 },
        bank: { Kebab: 41 },
        keepPack: true,
        is: { do: 'withdraw', name: 'Kebab' },
    },
    {
        what: 'poisoned: no kebab',
        hp: 39,
        pack: { Kebab: 1 },
        bank: { Kebab: 41 },
        more: { poisonHit: 4 },
        is: { do: 'today' },
    },
    {
        what: '1/99, poison 4, Tuna held: the bite before any withdrawal',
        hp: 1,
        pack: { Tuna: 1 },
        bank: FULL,
        keepPack: true,
        more: { poisonHit: 4 },
        is: { do: 'eat', name: 'Tuna' },
    },
    {
        what: '11/99, poison 4: there is time for the withdrawal',
        hp: 11,
        pack: { Tuna: 1 },
        bank: FULL,
        more: { poisonHit: 4 },
        is: { do: 'withdraw', name: 'Trout' },
    },
    {
        what: '8/99, poison 4: two hits kill',
        hp: 8,
        pack: { Tuna: 1 },
        bank: FULL,
        more: { poisonHit: 4 },
        is: { do: 'eat', name: 'Tuna' },
    },
    {
        what: '10/99: the pack goes first',
        hp: 10,
        pack: { Shark: 1 },
        bank: FULL,
        keepPack: true,
        is: { do: 'eat', name: 'Shark' },
    },
    {
        what: '10/99 with nothing banked: the guard eats',
        hp: 10,
        pack: { Shark: 1 },
        bank: {},
        keepPack: true,
        is: { do: 'today' },
    },
    // reserves
    {
        what: 'ten Trout reserved, ten there',
        hp: 39,
        pack: { Trout: 4 },
        bank: { Trout: 6 },
        reserve: { Trout: 10 },
        is: { do: 'today' },
    },
    {
        what: 'twelve there: two may go',
        hp: 39,
        bank: { Trout: 12 },
        reserve: { Trout: 10 },
        is: { do: 'withdraw', name: 'Trout', count: 2 },
    },
    {
        what: 'the bank not seen releases none',
        hp: 39,
        pack: { Trout: 10 },
        bank: null,
        reserve: { Trout: 10 },
        is: { do: 'today' },
    },
    {
        what: 'what a bite leaves of a pizza is eaten',
        hp: 47,
        pack: { '1/2 meat pizza': 1 },
        begun: {},
        is: { do: 'eat', name: '1/2 meat pizza' },
    },
];
describe('healStep', () => {
    for (const c of cases) test(c.what, () => expect(ask(c)).toMatchObject(c.is));
});

/** The world's own table: hp a bite heals, and what it leaves. A kebab's is the world's to say. */
const BITES: Record<string, { heals: number; leaves?: string; scrap?: true }> = {
    Trout: { heals: 7 },
    Tuna: { heals: 10 },
    Swordfish: { heals: 14 },
    Bread: { heals: 4, scrap: true },
    'Meat pizza': { heals: 7, leaves: '1/2 meat pizza' },
    '1/2 meat pizza': { heals: 7 },
    Kebab: { heals: 0 },
};
interface World {
    hp: number;
    pack: Pieces;
    bank: Pieces;
    slots: number;
}
/** What does not change in a world. */
interface Terms {
    maxHp: number;
    poison: number;
    kebab: number;
    reserve: Pieces;
}
const minus = (p: Pieces, name: string, n = 1): Pieces =>
    Object.fromEntries(Object.entries({ ...p, [name]: (p[name] ?? 0) - n }).filter(([, k]) => k > 0));
const plus = (p: Pieces, name: string, n = 1): Pieces => ({ ...p, [name]: (p[name] ?? 0) + n });
const mayEat = (w: World, t: Terms, name: string) =>
    (w.pack[name] ?? 0) > 0 && (w.pack[name] ?? 0) + (w.bank[name] ?? 0) > (t.reserve[name] ?? 0);
function bite(w: World, t: Terms, name: string): World {
    const { heals, leaves } = BITES[name]!;
    const pack = minus(w.pack, name);
    return {
        ...w,
        hp: Math.min(t.maxHp, w.hp + (name === 'Kebab' ? t.kebab : heals)),
        pack: leaves ? plus(pack, leaves) : pack,
        slots: leaves ? w.slots : w.slots + 1,
    };
}
/** The poison strikes on every withdrawal: the worst it can do. */
const fetched = (w: World, t: Terms, name: string, n: number): World => ({
    hp: w.hp - t.poison,
    pack: plus(w.pack, name, n),
    bank: minus(w.bank, name, n),
    slots: w.slots - n,
});
const sorted = (p: Pieces) => Object.entries(p).toSorted(([a], [b]) => a.localeCompare(b));
/** Whether some order of bites and withdrawals brings the bot to `line`; without scraps, and no kebab while poisoned. */
function canReach(w: World, t: Terms, line: number, seen = new Set<string>()): boolean {
    if (w.hp <= 0) return false;
    if (w.hp >= line) return true;
    const key = JSON.stringify([w.hp, sorted(w.pack), sorted(w.bank)]);
    if (seen.has(key)) return false;
    seen.add(key);
    const wanted = (name: string) => !BITES[name]!.scrap && !(t.poison > 0 && name === 'Kebab');
    return (
        Object.keys(w.pack).some(n => wanted(n) && mayEat(w, t, n) && canReach(bite(w, t, n), t, line, seen)) ||
        Object.entries(w.bank).some(
            ([n, k]) =>
                wanted(n) &&
                Array.from({ length: Math.min(k, w.slots) }, (_, i) => i + 1).some(c =>
                    canReach(fetched(w, t, n, c), t, line, seen),
                ),
        )
    );
}
/** mulberry32: the same worlds every run. */
const dice = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Plays one small world to its end and throws where the rule does what it must not, or less than the search can. */
function play(seed: number): { end: string; reached: boolean } {
    const roll = dice(seed);
    const upTo = (n: number) => Math.floor(roll() * (n + 1));
    const names = Object.keys(BITES);
    const some = (n: number) =>
        Array.from({ length: n }).reduce<Pieces>(p => plus(p, names[upTo(names.length - 1)]!), {});
    const inPack = upTo(4);
    const maxHp = 10 + upTo(50);
    const line = Math.ceil(maxHp / 2);
    const t: Terms = {
        maxHp,
        poison: roll() < 0.3 ? 1 + upTo(4) : 0,
        kebab: [0, 8, 15][upTo(2)]!,
        reserve: roll() < 0.3 ? { [names[upTo(2)]!]: 1 + upTo(1) } : {},
    };
    const keepPack = roll() < 0.3;
    let w: World = { hp: 1 + upTo(line - 2), pack: some(inPack), bank: some(4 - inPack), slots: upTo(2) };
    const first = w;
    let begun: Pieces | null = null;
    let reached = false;
    for (let step = 0; ; step++) {
        const told = () => `seed ${seed} step ${step}: ${JSON.stringify({ first, now: w, ...t, keepPack, next })}`;
        const next = healStep(
            {
                hp: w.hp,
                maxHp,
                pack: counts(w.pack),
                bank: counts(w.bank),
                freeSlots: w.slots,
                bitePending: false,
                poisonHit: t.poison,
                embattled: false,
            },
            { reserve: counts(t.reserve), keepPack },
            begun && counts(begun),
        );
        // Every bite uses food up and every withdrawal empties the bank, which nothing fills: 4 pieces of 2 bites, 4 moves.
        if (step > 12) throw new Error(`never ends: ${told()}`);
        if (next.do === 'go' || next.do === 'today') {
            if (next.do === 'go' && w.hp < line) throw new Error(`goes on low: ${told()}`);
            if (next.do === 'today' && w.hp < line && w.slots > 0 && !keepPack && canReach(w, t, line))
                throw new Error(`gives up, though the line can be reached: ${told()}`);
            const short = Object.entries(first.pack).some(([n, k]) => (w.pack[n] ?? 0) < k);
            // Near death the pack goes first, whether or not the bank gives it back.
            if (keepPack && t.poison === 0 && first.hp > maxHp / 4 && short)
                throw new Error(`the pack's own food is gone: ${told()}`);
            return { end: next.do, reached };
        }
        begun ??= w.pack;
        if (next.do === 'eat') {
            if (!mayEat(w, t, next.name)) throw new Error(`reserved, or not in the pack: ${told()}`);
            if (t.poison > 0 && next.name === 'Kebab') throw new Error(`a kebab while poisoned: ${told()}`);
            w = bite(w, t, next.name);
        } else {
            if (next.count < 1 || next.count > w.slots || next.count > (w.bank[next.name] ?? 0))
                throw new Error(`cannot be taken out: ${told()}`);
            const saved = canReach(w, t, line);
            w = fetched(w, t, next.name, next.count);
            if (saved && w.hp <= 0) throw new Error(`the poison kills, though it need not: ${told()}`);
        }
        reached ||= w.hp >= line;
    }
}

test('small worlds: it gets to the line wherever some order of moves does, or leaves it to the guards', () => {
    const ends = new Map<string, number>();
    for (let seed = 1; seed <= 30_000; seed++) {
        const { end, reached } = play(seed);
        const kind = reached ? `${end}, healed` : end;
        ends.set(kind, (ends.get(kind) ?? 0) + 1);
    }
    for (const kind of ['go, healed', 'today, healed', 'today']) expect(ends.get(kind) ?? 0).toBeGreaterThan(500);
});
