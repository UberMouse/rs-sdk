// What a bot does next about its Hitpoints and food, case by case and over random worlds, and the spell that keeps it from
// doing it over and over.
import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    type Ahead,
    type Bank,
    biteFate,
    type Body,
    type Choice,
    decide,
    type Foe,
    lessReserve,
    needOf,
    NO_SPELL,
    REGEN_TICKS,
    SPELL_CAP_TICKS,
    type Spell,
    spellWith,
    stockHp,
    stockOf,
    type Trip,
} from '../../lib/vitals';
import { vitalsBook } from '../../lib/vitals-book';

type Counts = Record<string, number>;
const stock = (counts: Counts) => stockOf(new Map(Object.entries(counts)));
const body = (hp: number, pack: Counts = {}, more: Partial<Body> = {}): Body => ({
    hp,
    maxHp: 99,
    pack: stock(pack),
    freeSlots: 26,
    eatDelay: 0,
    bitePending: false,
    poisonHit: 0,
    embattled: false,
    restSafe: true,
    ...more,
});
const bank = (food: Counts | null, more: Partial<Bank> = {}): Bank => ({
    id: 'bank',
    extraTicks: 0,
    way: 'none',
    food: food && stock(food),
    ...more,
});
const foe = (more: Partial<Foe> = {}): Foe => ({ name: 'Foe', maxHit: 8, every: 4, count: 1, ...more });
const danger = (foes: Foe[], more: Partial<Extract<Ahead, { kind: 'danger' }>> = {}): Ahead => ({
    kind: 'danger',
    foes,
    wayOut: 0,
    ...more,
});
const SAFE: Ahead = { kind: 'safe' };
const NONE = new Map<string, number>();
const OPEN: Spell = { ...NO_SPELL, until: { hp: 85, held: 0 } };
const TRIED: Spell = { ...OPEN, tried: ['withdraw:bank'], spentTicks: 20 };
const RICH = { Tuna: 69, Trout: 64, Salmon: 29, Kebab: 41 };

interface Case {
    what: string;
    b: Body;
    ahead?: Ahead;
    banks?: Bank[];
    reserve?: Counts;
    spell?: Spell | null;
    is: Partial<Choice> & { do: Choice['do'] };
}
const cases: Case[] = [
    {
        what: '39/99 at a full bank, no food held: it takes the least food',
        b: body(39),
        banks: [bank(RICH)],
        is: { do: 'withdraw', name: 'Kebab', count: 7 },
    },
    { what: 'full but for 1 hp: nothing is done', b: body(98), banks: [bank(RICH)], is: { do: 'go' } },
    {
        what: '48/99 and the bank 400 ticks off: resting costs less',
        b: body(48),
        banks: [bank(RICH, { extraTicks: 400, way: 'safe' })],
        is: { do: 'rest', until: 50 },
    },
    {
        what: 'a far bank whose food does not reach the trigger is not walked to',
        b: body(20),
        banks: [bank({ Tuna: 1 }, { extraTicks: 30, way: 'safe' })],
        is: { do: 'rest' },
    },
    {
        what: '45/99 with food held: it eats, no bank',
        b: body(45, { Tuna: 6 }),
        banks: [bank(RICH)],
        is: { do: 'eat', bite: 'Tuna' },
    },
    {
        what: 'a bank not seen yet is looked into rather than resting for long',
        b: body(20),
        banks: [bank(null, { extraTicks: 30, way: 'safe' })],
        is: { do: 'look', bank: 'bank' },
    },
    { what: 'an empty bank: rest', b: body(39), banks: [bank({})], is: { do: 'rest' } },
    { what: 'no free slot: rest', b: body(39, {}, { freeSlots: 0 }), banks: [bank(RICH)], is: { do: 'rest' } },
    { what: 'a bank already tried: rest', b: body(39), banks: [bank(RICH)], spell: TRIED, is: { do: 'rest' } },
    {
        what: 'the trip in hand goes on, though its bank is in the list',
        b: body(39),
        banks: [bank(RICH)],
        spell: { ...TRIED, trip: { bank: 'bank', spentBefore: 0 } },
        is: { do: 'withdraw' },
    },
    { what: 'poisoned: never a rest', b: body(39, {}, { poisonHit: 4 }), is: { do: 'today' } },
    {
        what: 'poison that kills on the way: no trip',
        b: body(5, {}, { poisonHit: 4 }),
        banks: [bank(RICH, { extraTicks: 60, way: 'safe' })],
        is: { do: 'today' },
    },
    {
        what: 'poisoned at 6/10: the sure Tuna before the Kebab, which may take hp',
        b: body(6, { Kebab: 1, Tuna: 1 }, { maxHp: 10, poisonHit: 4 }),
        ahead: danger([], { leastHp: 9 }),
        is: { do: 'eat', bite: 'Tuna' },
    },
    {
        what: 'the same from the bank',
        b: body(6, {}, { maxHp: 10, poisonHit: 4 }),
        banks: [bank({ Kebab: 9, Tuna: 1 })],
        ahead: danger([], { leastHp: 9 }),
        is: { do: 'withdraw', name: 'Tuna' },
    },
    {
        what: 'poison that kills with the next hit does not bar the bank the bot stands at',
        b: body(1, {}, { poisonHit: 4 }),
        banks: [bank(RICH)],
        is: { do: 'withdraw' },
    },
    {
        what: 'foes on the way to the bank, or a way nobody knows: no trip',
        b: body(39, {}, { restSafe: false }),
        banks: [bank(RICH, { id: 'a', way: 'foes' }), bank(RICH, { id: 'b', way: 'unknown' })],
        is: { do: 'today' },
    },
    {
        what: 'only reserved Trout in the bank: it is no food',
        b: body(39),
        banks: [bank({ Trout: 10 })],
        reserve: { Trout: 10 },
        is: { do: 'rest' },
    },
    {
        what: 'reserved Trout in the pack stays while the bank is unseen',
        b: body(30, { Trout: 10 }),
        reserve: { Trout: 10 },
        is: { do: 'rest' },
    },
    {
        what: 'and is food once the bank holds the ten',
        b: body(30, { Trout: 10 }),
        banks: [bank({ Trout: 10 })],
        reserve: { Trout: 10 },
        is: { do: 'eat', bite: 'Trout' },
    },
    {
        what: 'a danger ahead and no food anywhere: not begun',
        b: body(39, {}, { restSafe: false }),
        ahead: danger([foe()]),
        is: { do: 'stop', code: 'no-food' },
    },
    {
        what: 'food to hold for the fight, the strongest first',
        b: body(99),
        ahead: danger([foe()], { leastHeld: 100 }),
        banks: [bank({ Swordfish: 20, Tuna: 20 })],
        is: { do: 'withdraw', name: 'Swordfish', count: 8 },
    },
    {
        what: 'more to hold than the slots take: not begun, nothing taken out',
        b: body(99, {}, { freeSlots: 2 }),
        ahead: danger([foe()], { leastHeld: 100 }),
        banks: [bank({ Swordfish: 20 })],
        is: { do: 'stop', code: 'no-food' },
    },
    {
        what: 'a fight that may kill from full before the next bite is refused',
        b: body(10, {}, { maxHp: 10 }),
        ahead: danger([foe({ maxHit: 8 })]),
        is: { do: 'stop', code: 'too-dangerous' },
    },
    {
        what: 'the way out counts: 20 ticks of it make the same foe too much',
        b: body(60, { Shark: 20 }, { maxHp: 60 }),
        ahead: danger([foe({ maxHit: 10 })], { wayOut: 20 }),
        is: { do: 'stop', code: 'too-dangerous' },
    },
    {
        what: 'a plan minimum over the full bar is refused, not rested for',
        b: body(40, {}, { maxHp: 40 }),
        ahead: danger([foe()], { leastHp: 50 }),
        is: { do: 'stop', code: 'too-dangerous' },
    },
    {
        what: '39 hp with a hit in the air, food banked: the guards own it, no trip',
        b: body(39, {}, { embattled: true }),
        banks: [bank({ Tuna: 6 })],
        is: { do: 'today' },
    },
    { what: 'the same without a bank: no rest', b: body(39, {}, { embattled: true }), is: { do: 'today' } },
    {
        what: 'one Tuna held and one banked: the held one first, no rest',
        b: body(39, { Tuna: 1 }),
        banks: [bank({ Tuna: 1 })],
        is: { do: 'eat', bite: 'Tuna' },
    },
    {
        what: 'then the banked one',
        b: body(49),
        banks: [bank({ Tuna: 1 })],
        spell: OPEN,
        is: { do: 'withdraw', name: 'Tuna', count: 1 },
    },
    {
        what: '40/99, two Tuna and 10 hp to hold: one is eaten',
        b: body(40, { Tuna: 2 }),
        ahead: danger([], { leastHeld: 10 }),
        is: { do: 'eat' },
    },
    {
        what: 'and then it goes, the other held',
        b: body(50, { Tuna: 1 }),
        ahead: danger([], { leastHeld: 10 }),
        spell: OPEN,
        is: { do: 'go' },
    },
    {
        what: 'low, with no more than is to be held and no bank: it is eaten, not rested beside',
        b: body(40, { Tuna: 1 }),
        ahead: danger([], { leastHeld: 10 }),
        is: { do: 'eat' },
    },
    {
        what: 'one free slot: one piece at a time',
        b: body(39, {}, { freeSlots: 1 }),
        ahead: danger([], { leastHeld: 10 }),
        banks: [bank({ Tuna: 20 })],
        is: { do: 'withdraw', name: 'Tuna', count: 1 },
    },
    {
        what: 'what a bite leaves of a Meat pizza is food',
        b: body(47, { '1/2 meat pizza': 1 }),
        is: { do: 'eat', bite: '1/2 Meat pizza' },
    },
    { what: 'a bite on its way is waited for', b: body(30, { Shark: 3 }, { bitePending: true }), is: { do: 'hold' } },
    {
        what: 'the record in doubt: nothing is begun',
        b: body(39),
        banks: [bank(RICH)],
        spell: null,
        is: { do: 'today' },
    },
    { what: 'dead: nothing', b: body(0, { Shark: 3 }), is: { do: 'today' } },
    {
        what: 'a restart after the withdrawal eats on over the trigger',
        b: body(60, { Tuna: 5 }),
        spell: TRIED,
        is: { do: 'eat', bite: 'Tuna' },
    },
    { what: 'without a spell it does not', b: body(60, { Tuna: 5 }), is: { do: 'go' } },
];

const ask = (c: Omit<Case, 'what' | 'is'>) =>
    decide(
        c.b,
        c.ahead ?? SAFE,
        c.banks ?? [],
        new Map(Object.entries(c.reserve ?? {})),
        c.spell === undefined ? NO_SPELL : c.spell,
    );

const same = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : v);

describe('decide', () => {
    for (const c of cases) {
        const { do: act, ...rest } = c.is;
        test(c.what, () => {
            const { choice } = ask(c);
            expect(choice.do).toBe(act);
            for (const [key, v] of Object.entries(rest))
                expect(same((choice as unknown as Record<string, unknown>)[key])).toBe(same(v));
        });
    }
    test('a trip over the ticks left in the spell is not made, and the log says at what price', () => {
        const far = bank({ Shark: 20 }, { extraTicks: 100, way: 'safe' });
        expect(ask({ b: body(39), banks: [far], spell: OPEN }).choice.do).toBe('withdraw');
        const v = ask({ b: body(39), banks: [far], spell: { ...OPEN, spentTicks: SPELL_CAP_TICKS - 100 } });
        expect(v.choice.do).toBe('rest');
        expect(v.rejected.find(x => x.source === 'bank')).toMatchObject({ why: 'over the ticks a spell may cost' });
    });
    test('the reserve comes off the bank first', () => {
        expect(lessReserve(stock({ Trout: 4 }), stock({ Trout: 8 }), new Map([['Trout', 10]]))).toEqual({
            pack: stock({ Trout: 2 }),
            bank: [],
        });
    });
});

const now = (a: Ahead) => needOf(body(90), a, []).now;

describe('needOf', () => {
    test("today's line is the floor, by the number of foes, also for those nobody has read", () => {
        const line = (count: number) => now(danger([foe({ maxHit: null, count })]));
        expect([1, 2, 3, 6].map(line)).toEqual([50, 65, 80, 80]);
        expect(needOf(body(90), danger([foe({ maxHit: null })]), []).unknown).toEqual(['Foe']);
        expect(now(danger([foe({ maxHit: 1 })], { leastHp: 72 }))).toBe(72);
        expect(needOf(body(39), SAFE, [])).toMatchObject({ now: 50, target: 85 });
    });
    test('slow food, poison and the way out all raise what must be left', () => {
        const survive = (b: Body, a: Ahead = danger([foe({ count: 2 })])) => needOf(b, a, b.pack).survive;
        // two Specters: 2 hits each in the 5 ticks to the next bite
        expect(survive(body(90))).toBe(1 + 4 * 8);
        expect(survive(body(90, {}, { poisonHit: 6 }))).toBe(1 + 6 + 4 * 8);
        expect(survive(body(90), danger([foe({ count: 2 })], { wayOut: 3 }))).toBe(1 + 6 * 8);
        const every6 = danger([foe({ every: 6 })]);
        expect(survive(body(90, { Shark: 1 }), every6)).toBe(1 + 8);
        expect(survive(body(90, { 'Cooked karambwan': 1 }), every6)).toBe(1 + 2 * 8);
    });
});

const TRIP: Trip = { do: 'withdraw', bank: 'bank', name: 'Tuna', count: 1 };

const asked = (hp: number, ahead: Ahead, spell: Spell | null, banks: Bank[] = [bank({ Tuna: 9 })], pack: Counts = {}) =>
    decide(body(hp, pack), ahead, banks, NONE, spell);

describe('the spell', () => {
    const FIGHT = danger([], { leastHeld: 10 });

    test('a fight that needs food and a safe run in turn: the failed trip is made once, not again without a loss', () => {
        let spell: Spell = NO_SPELL;
        let trips = 0;
        for (let round = 0; round < 6; round++) {
            const v = asked(99, FIGHT, spell);
            spell = v.spell!;
            if (v.choice.do === 'withdraw') {
                trips++;
                // it fails: nothing came out
                spell = { ...spellWith(spell, v.choice, v.price)!, trip: null };
            }
            spell = asked(99, SAFE, spell).spell!;
        }
        expect(trips).toBe(1);
    });
    test('it keeps the need it was opened for: a safe part between leaves it open', () => {
        const opened = asked(99, FIGHT, NO_SPELL, []).spell!;
        expect(opened.until).toEqual({ hp: 85, held: 10 });
        expect(asked(99, SAFE, opened, []).spell).toEqual(opened);
        expect(asked(99, SAFE, opened, [], { Tuna: 1 }).spell).toEqual({ ...NO_SPELL, closedAt: { hp: 99, held: 10 } });
    });
    test('rested to the trigger with every source used up it is over, and a loss from there opens the next', () => {
        const over = asked(50, SAFE, TRIED).spell!;
        expect(over).toEqual({ ...NO_SPELL, closedAt: { hp: 50, held: 0 } });
        expect(asked(50, SAFE, over).choice.do).toBe('go');
        expect(asked(45, SAFE, over).choice.do).toBe('withdraw');
        // a source left untried keeps it open
        expect(asked(50, SAFE, TRIED, [bank({ Tuna: 9 }, { id: 'other' })]).spell?.until).toEqual({ hp: 85, held: 0 });
    });
    test('without a new loss a harder part begins no trip, and is not told there is no food', () => {
        const over: Spell = { ...NO_SPELL, closedAt: { hp: 99, held: 0 } };
        expect(asked(99, FIGHT, over).choice).toMatchObject({ do: 'today' });
        expect(spellWith(over, TRIP, 7)).toBeNull();
        expect(asked(98, FIGHT, over).choice.do).toBe('withdraw');
    });
    test('a bank looked into is not looked into again, and what it showed is fetched', () => {
        const unseen = bank(null, { extraTicks: 30, way: 'safe' });
        const v = asked(20, SAFE, NO_SPELL, [unseen]);
        if (v.choice.do !== 'look') throw new Error(`chose ${v.choice.do}`);
        const after = { ...spellWith(v.spell!, v.choice, v.price)!, trip: null };
        expect(asked(20, SAFE, after, [unseen]).choice.do).toBe('rest');
        expect(asked(20, SAFE, after, [bank(RICH)]).choice.do).toBe('withdraw');
    });
});

test('a sent bite is pending until the food is used up or its time is over', () => {
    const bite = { name: 'Tuna', heldBefore: 5, tick: 100 };
    expect(biteFate(bite, 5, 101)).toBe('pending');
    expect(biteFate(bite, 4, 101)).toBe('landed');
    expect(biteFate(bite, 5, 103)).toBe('lost');
    expect(biteFate(bite, 5, 2)).toBe('lost');
});

test('food is what is worth a trip: quest food and scraps are none, a kebab is sure of nothing', () => {
    expect(stock({ Bread: 5, Coins: 100, tuna: 2 }).map(s => [s.food.name, s.count])).toEqual([['Tuna', 2]]);
    expect(stockHp(stock({ Kebab: 9, Tuna: 2 }))).toBe(20);
});

/** mulberry32: the same worlds every run. */
const dice = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe('random worlds', () => {
    const FOOD: Counts = {
        Tuna: 10,
        Swordfish: 14,
        Trout: 7,
        Shark: 20,
        Kebab: 0,
        'Meat pizza': 8,
        '1/2 meat pizza': 8,
    };
    const eaten = (pack: Counts, name: string): Counts => {
        const left = { ...pack, [name]: pack[name]! - 1 };
        if (name === 'Meat pizza') left['1/2 meat pizza'] = (left['1/2 meat pizza'] ?? 0) + 1;
        return Object.fromEntries(Object.entries(left).filter(([, n]) => n > 0));
    };
    const named = (counts: Counts, name: string) =>
        Object.keys(counts).find(k => k.toLowerCase() === name.toLowerCase())!;

    /** Plays one bot until it goes on, stops or has no answer. */
    function play(seed: number) {
        const roll = dice(seed);
        const upTo = (n: number) => Math.floor(roll() * (n + 1));
        const some = (most: number): Counts =>
            Object.fromEntries(
                Object.keys(FOOD)
                    .filter(() => roll() < 0.3)
                    .map(n => [n, 1 + upTo(most)]),
            );
        const maxHp = 10 + upTo(89);
        let hp = 1 + upTo(maxHp - 1);
        let pack = some(3);
        const places = Array.from({ length: upTo(2) }, (_, i) => ({
            id: `bank${i}`,
            extraTicks: roll() < 0.6 ? 0 : 1 + upTo(150),
            seen: roll() < 0.8,
            food: some(9),
            // the record names food that is not there
            wrong: roll() < 0.2,
        }));
        let slots = upTo(8);
        const poisonHit = roll() < 0.2 ? 1 + upTo(3) : 0;
        const restSafe = roll() < 0.8;
        const ahead: Ahead =
            roll() < 0.5
                ? SAFE
                : danger([foe({ maxHit: upTo(8), count: 1 + upTo(2) })], { leastHeld: 5 * upTo(6), wayOut: upTo(6) });
        let spell: Spell = NO_SPELL;
        let ticks = 0;
        for (let step = 0; step < 400; step++) {
            const b = body(hp, pack, { maxHp, freeSlots: slots, poisonHit, restSafe });
            const banks = places.map(p =>
                bank(p.seen ? p.food : null, { id: p.id, extraTicks: p.extraTicks, way: 'safe' }),
            );
            const v = decide(b, ahead, banks, NONE, spell);
            spell = v.spell!;
            const { choice, need } = v;
            const told = `seed ${seed} step ${step}: ${JSON.stringify({ hp, maxHp, pack, slots, places, need, choice })}`;
            if (choice.do === 'rest' || (choice.do === 'stop' && choice.code === 'no-food')) {
                // By the world's own numbers: the pack, and where the bot stands at a bank it may still use.
                const open = places.filter(
                    p =>
                        p.extraTicks === 0 &&
                        p.seen &&
                        spell.until !== null &&
                        slots > 0 &&
                        spell.spentTicks < SPELL_CAP_TICKS - 100 &&
                        (spell.trip?.bank === p.id || !spell.tried.includes(`withdraw:${p.id}`)),
                );
                const kinds = [pack, ...open.map(p => p.food)].flatMap(c => Object.keys(c));
                if (hp < need.now && kinds.length > 0) throw new Error(`food at hand: ${told}`);
            }
            if (choice.do === 'go' && (hp < need.now || stockHp(b.pack) < need.held)) throw new Error(`short: ${told}`);
            if (choice.do === 'eat') {
                const name = named(pack, choice.bite);
                const left = eaten(pack, name);
                slots += Object.keys(left).length === 0 && name !== 'Meat pizza' ? 1 : name === 'Meat pizza' ? 0 : 1;
                pack = left;
                hp = Math.min(maxHp, Math.max(1, hp + (name === 'Kebab' ? upTo(24) - 4 : FOOD[name]!)));
            } else if (choice.do === 'withdraw' || choice.do === 'look') {
                const next = spellWith(spell, choice, v.price);
                if (!next) throw new Error(`not to be begun: ${told}`);
                spell = next;
                ticks += v.price;
                const p = places.find(x => x.id === choice.bank)!;
                p.extraTicks = 0;
                if (choice.do === 'look') p.seen = true;
                else if (p.wrong) {
                    p.wrong = false;
                    p.food = {};
                    spell = { ...spell, trip: null };
                } else {
                    const name = named(p.food, choice.name);
                    if (choice.count > slots || choice.count > p.food[name]!) throw new Error(`too many: ${told}`);
                    p.food = { ...p.food, [name]: p.food[name]! - choice.count };
                    if (p.food[name] === 0) delete p.food[name];
                    pack = { ...pack, [name]: (pack[name] ?? 0) + choice.count };
                    slots -= choice.count;
                }
            } else if (choice.do === 'rest') {
                ticks += (choice.until - hp) * REGEN_TICKS;
                hp = choice.until;
            } else {
                if (spell.spentTicks > SPELL_CAP_TICKS) throw new Error(`over the cap: ${told}`);
                return { end: choice.do, trips: spell.tried.length, ticks };
            }
        }
        throw new Error(`seed ${seed} never ends`);
    }
    test('never a rest or a stop beside food that helps, and every bot comes to an end within the cap', () => {
        const ends = new Map<string, number>();
        for (let seed = 1; seed <= 20_000; seed++) {
            const { end } = play(seed);
            ends.set(end, (ends.get(end) ?? 0) + 1);
        }
        // Every kind of end is met, so the run says something.
        for (const end of ['go', 'stop', 'today']) expect(ends.get(end) ?? 0).toBeGreaterThan(50);
    });
});

const open = (path: string) => vitalsBook({ path, warn: () => undefined });

describe('the book on disk', () => {
    const dirs: string[] = [];
    afterEach(() => {
        for (const d of dirs.splice(0)) {
            chmodSync(d, 0o700);
            rmSync(d, { recursive: true, force: true });
        }
    });
    const place = () => {
        const dir = mkdtempSync(join(tmpdir(), 'vitals-'));
        dirs.push(dir);
        return { dir, path: join(dir, 'vitals.json') };
    };

    test('a process that dies on the way leaves the trip tried, in hand and paid for', () => {
        const { path } = place();
        const book = open(path);
        book.keep(OPEN);
        expect(book.begin(TRIP, 60)).toBe(true);
        expect(open(path).spell()).toEqual({
            ...OPEN,
            tried: ['withdraw:bank'],
            spentTicks: 60,
            trip: { bank: 'bank', spentBefore: 0 },
        });
    });
    test('the ticks a trip really took replace its prices, over its rounds', () => {
        const { path } = place();
        const book = open(path);
        book.keep({ ...OPEN, spentTicks: 10 });
        book.begin(TRIP, 60);
        book.begin(TRIP, 7);
        expect(book.spell()?.spentTicks).toBe(77);
        book.finish(200);
        expect(open(path).spell()).toMatchObject({ spentTicks: 210, trip: null });
    });
    test('without a loss or the ticks for it a trip is not begun', () => {
        const book = open(place().path);
        expect(book.begin(TRIP, 60)).toBe(false);
        book.keep(OPEN);
        expect(book.begin(TRIP, SPELL_CAP_TICKS + 1)).toBe(false);
    });
    test('a begin that cannot be written leaves nothing marked', () => {
        const { dir, path } = place();
        const book = open(path);
        book.keep(OPEN);
        chmodSync(dir, 0o500);
        expect(book.begin(TRIP, 60)).toBe(false);
        expect(book.spell()).toEqual(OPEN);
    });
    test('a finish that cannot be written puts the record in doubt until it can', () => {
        const { dir, path } = place();
        const book = open(path);
        book.keep(OPEN);
        book.begin(TRIP, 60);
        chmodSync(dir, 0o500);
        book.finish(200);
        expect(book.spell()).toBeNull();
        expect(book.begin(TRIP, 1)).toBe(false);
        chmodSync(dir, 0o700);
        expect(book.spell()).toMatchObject({ spentTicks: 200, trip: null });
        expect(open(path).spell()?.spentTicks).toBe(200);
    });
    test('an unreadable file allows no trip, over a restart too, until the bot has recovered', () => {
        const { path } = place();
        writeFileSync(path, '{');
        expect(open(path).spell()).toBeNull();
        const book = open(path);
        const low = ask({ b: body(39), banks: [bank(RICH)], spell: book.spell() });
        expect(low.choice.do).toBe('today');
        book.keep(low.spell);
        expect(readFileSync(path, 'utf8')).toBe('{');
        book.keep(ask({ b: body(90), spell: book.spell() }).spell);
        expect(open(path).spell()).toEqual({ ...NO_SPELL, closedAt: { hp: 90, held: 0 } });
        expect(existsSync(`${path}.tmp`)).toBe(false);
    });
});
