// What a bot does about its Hitpoints and food, case by case, and the spell that keeps it from doing it over and over.
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
    type Need,
    needOf,
    NO_SPELL,
    SPELL_CAP_TICKS,
    type Spell,
    spellAfter,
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
    fire: 'none',
    attackers: 0,
    inAir: 0,
    held: false,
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
const OPEN: Spell = { ...NO_SPELL, open: true };
const RICH = { Tuna: 69, Trout: 64, Salmon: 29, Kebab: 41 };

interface Case {
    what: string;
    b: Body;
    ahead?: Ahead;
    banks?: Bank[];
    reserve?: Counts;
    spell?: Spell;
    is: Partial<Choice> & { do: Choice['do'] };
}
const cases: Case[] = [
    {
        what: '39/99 at a full bank, no food held: it fetches the least food',
        b: body(39),
        banks: [bank(RICH)],
        is: { do: 'fetch', take: [{ name: 'Kebab', count: 7 }], keepHeld: 0 },
    },
    { what: 'full but for 1 hp: nothing is done', b: body(98), banks: [bank(RICH)], is: { do: 'go' } },
    {
        what: '48/99 and the bank 400 ticks off: resting costs less',
        b: body(48),
        banks: [bank(RICH, { extraTicks: 400, way: 'safe' })],
        is: { do: 'rest', until: 50 },
    },
    {
        what: '45/99 with food held: it eats, no bank',
        b: body(45, { Tuna: 6 }),
        banks: [bank(RICH)],
        is: { do: 'eat' },
    },
    { what: 'food held out of fire is eaten, not rested beside', b: body(30, { Shark: 4 }), is: { do: 'eat' } },
    {
        what: 'a bank not seen yet is looked into rather than resting for long',
        b: body(20),
        banks: [bank(null, { extraTicks: 30, way: 'safe' })],
        is: { do: 'look', bank: 'bank' },
    },
    { what: 'an empty bank: rest', b: body(39), banks: [bank({})], is: { do: 'rest' } },
    { what: 'no free slot: rest', b: body(39, {}, { freeSlots: 0 }), banks: [bank(RICH)], is: { do: 'rest' } },
    {
        what: 'a bank already tried in this spell is not tried again',
        b: body(39),
        banks: [bank(RICH)],
        spell: { ...OPEN, tried: ['fetch:bank'] },
        is: { do: 'rest' },
    },
    {
        what: 'poisoned: never a rest',
        b: body(39, {}, { poisonHit: 4 }),
        is: { do: 'today' },
    },
    {
        what: 'poison that kills on the way: no trip',
        b: body(5, {}, { poisonHit: 4 }),
        banks: [bank(RICH, { extraTicks: 60, way: 'safe' })],
        is: { do: 'today' },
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
        what: 'a danger ahead and no food anywhere: not begun',
        b: body(39, {}, { restSafe: false }),
        ahead: danger([foe()]),
        is: { do: 'stop', code: 'no-food' },
    },
    {
        what: 'food to hold for the fight is taken on top, the strongest first',
        b: body(99),
        ahead: danger([foe()], { leastHeld: 100 }),
        banks: [bank({ Swordfish: 20, Tuna: 20 })],
        is: { do: 'fetch', take: [{ name: 'Swordfish', count: 8 }], keepHeld: 8 },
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
        what: 'Specters, 60/99 with 11 Swordfish: it stays',
        b: body(60, { Swordfish: 11 }, { fire: 'npc', attackers: 1 }),
        ahead: danger([foe({ name: 'Aberrant specter' })], { leastHeld: 60 }),
        is: { do: 'go' },
    },
    {
        what: 'such a fight already under way is left, at full hp too',
        b: body(40, { Shark: 9 }, { maxHp: 40, fire: 'npc', attackers: 1 }),
        ahead: danger([foe({ maxHit: 25 })]),
        is: { do: 'leave', why: '51 hp needed of 40' },
    },
    {
        what: 'under fire no trip, though the bot stands at a bank',
        b: body(30, {}, { fire: 'npc', attackers: 1 }),
        banks: [bank(RICH)],
        is: { do: 'leave', why: 'no food' },
    },
    {
        what: 'under fire and low: one bite, the one that mends most',
        b: body(30, { Shark: 1, Trout: 3 }, { fire: 'npc', attackers: 1 }),
        is: { do: 'eat', bites: ['Shark'] },
    },
    {
        what: 'a bite sent by another owner is waited for',
        b: body(30, { Shark: 3 }, { fire: 'npc', attackers: 1, bitePending: true }),
        is: { do: 'hold' },
    },
    {
        what: 'the same out of fire',
        b: body(30, { Shark: 3 }, { bitePending: true }),
        is: { do: 'hold' },
    },
    {
        what: 'a player attacks at 96/99: it leaves at once',
        b: body(96, { Tuna: 17 }, { fire: 'player', attackers: 1 }),
        is: { do: 'leave', why: 'a player attacks' },
    },
    {
        what: 'held with nothing to eat: no walk',
        b: body(30, {}, { fire: 'player', held: true }),
        is: { do: 'hold' },
    },
    { what: 'dead: nothing', b: body(0, { Shark: 3 }), is: { do: 'today' } },
];

describe('decide', () => {
    for (const c of cases)
        test(c.what, () => {
            const reserve = new Map(Object.entries(c.reserve ?? {}));
            const { choice } = decide(c.b, c.ahead ?? SAFE, c.banks ?? [], reserve, c.spell ?? NO_SPELL);
            expect(choice).toMatchObject(c.is);
        });

    test('a trip over the ticks left in the spell is not made, and the log says at what price', () => {
        const far = bank({ Shark: 20 }, { extraTicks: 100, way: 'safe' });
        const spent = { ...OPEN, spentTicks: SPELL_CAP_TICKS - 100 };
        expect(decide(body(39), SAFE, [far], NONE, OPEN).choice.do).toBe('fetch');
        const v = decide(body(39), SAFE, [far], NONE, spent);
        expect(v.choice.do).toBe('rest');
        expect(v.rejected.find(x => x.source === 'bank')).toMatchObject({ why: 'over the ticks a spell may cost' });
    });
    test('reserved Trout in the pack is not eaten while the bank is unseen, and is once the bank holds the ten', () => {
        const b = body(30, { Trout: 10 });
        const reserve = new Map([['Trout', 10]]);
        expect(decide(b, SAFE, [], reserve, NO_SPELL).choice.do).toBe('rest');
        expect(decide(b, SAFE, [bank({ Trout: 10 })], reserve, { ...OPEN, tried: ['fetch:bank'] }).choice.do).toBe(
            'eat',
        );
        expect(lessReserve(stock({ Trout: 4 }), stock({ Trout: 8 }), reserve)).toEqual({
            pack: stock({ Trout: 2 }),
            bank: [],
        });
    });
    test('a restart after the withdrawal eats to the target, and what the fight must hold is left alone', () => {
        const spell = { ...OPEN, tried: ['fetch:bank'] };
        expect(decide(body(60, { Tuna: 5 }), SAFE, [], NONE, spell).choice).toEqual({
            do: 'eat',
            bites: ['Tuna', 'Tuna', 'Tuna'],
        });
        expect(decide(body(60, { Tuna: 5 }), SAFE, [], NONE, NO_SPELL).choice.do).toBe('go');
        const ahead = danger([foe()], { leastHeld: 50 });
        expect(decide(body(60, { Tuna: 5 }), ahead, [], NONE, spell).choice.do).toBe('go');
    });
});

const now = (b: Body, a: Ahead = SAFE) => needOf(b, a, b.pack).now;

describe('needOf', () => {
    test("today's line is the floor, by the number of attackers, also for foes nobody has read", () => {
        const under = (attackers: number) => body(90, {}, { fire: 'npc', attackers });
        expect([1, 2, 3, 6].map(n => now(under(n)))).toEqual([50, 65, 80, 80]);
        expect(now(body(90), danger([foe({ maxHit: null, count: 2 })]))).toBe(65);
        expect(needOf(body(90), danger([foe({ maxHit: null })]), []).unknown).toEqual(['Foe']);
        expect(now(body(90), danger([foe({ maxHit: 1 })], { leastHp: 72 }))).toBe(72);
    });
    test('hits in the air, slow food, poison and the way out all raise what must be left', () => {
        const survive = (b: Body, a: Ahead = danger([foe({ count: 2 })])) => needOf(b, a, b.pack).survive;
        // two Specters: 2 hits each in the 5 ticks to the next bite
        expect(survive(body(90))).toBe(1 + 4 * 8);
        expect(survive(body(90, {}, { inAir: 16 }))).toBe(1 + 16 + 4 * 8);
        expect(survive(body(90, {}, { poisonHit: 6 }))).toBe(1 + 6 + 4 * 8);
        expect(survive(body(90), danger([foe({ count: 2 })], { wayOut: 3 }))).toBe(1 + 6 * 8);
        const every3 = danger([foe({ every: 6 })]);
        expect(survive(body(90, { Shark: 1 }), every3)).toBe(1 + 8);
        expect(survive(body(90, { 'Cooked karambwan': 1 }), every3)).toBe(1 + 2 * 8);
    });
    test('trigger and target are two numbers', () => {
        expect(needOf(body(39), SAFE, [])).toMatchObject({ now: 50, target: 85 });
    });
});

describe('the spell', () => {
    const need: Need = { now: 50, target: 85, held: 0, survive: 1, unknown: [] };
    const run = (hps: number[], from: Spell = NO_SPELL) => hps.reduce((s, hp) => spellAfter(s, hp, 0, need), from);
    test('it opens under the trigger, closes at the target, and opens again only on a new loss', () => {
        expect(run([60]).open).toBe(false);
        expect(run([60, 40]).open).toBe(true);
        expect(run([60, 40, 60]).open).toBe(true);
        const closed = run([60, 40, 90]);
        expect(closed).toEqual({ ...NO_SPELL, closedAt: { hp: 90, held: 0 } });
        expect(run([40], closed).open).toBe(true);
        // The need rose over what the bot closed at (a harder part ahead): nothing was lost, so no new trip.
        expect(spellAfter(closed, 90, 0, { ...need, now: 95, target: 99 })).toBe(closed);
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

const attackedAt = (hp: number, food: number, held: boolean) =>
    decide(body(hp, { Tuna: food }, { fire: 'player', attackers: 1, held }), danger([]), [], NONE, NO_SPELL).choice;

// Bone Yard, 2026-12-24, public bot: a level-126 player with a whip held the bot with Entangle. It clicked at the ground
// while held and took its first bite at 22 hp. [tick, hp, Tuna held, held in place]
describe('the death in the Bone Yard', () => {
    const ticks: [number, number, number, boolean, Partial<Choice>][] = [
        [31261, 96, 17, false, { do: 'leave' }],
        [31273, 92, 17, true, { do: 'hold' }],
        [31275, 80, 17, true, { do: 'eat', bites: ['Tuna'] }],
        [31279, 55, 17, true, { do: 'eat', bites: ['Tuna'] }],
        [31283, 22, 17, true, { do: 'eat', bites: ['Tuna'] }],
        [31304, 40, 10, false, { do: 'leave', bite: 'Tuna' }],
        [31321, 69, 7, true, { do: 'eat', bites: ['Tuna'] }],
        [31330, 54, 6, true, { do: 'eat', bites: ['Tuna'] }],
    ];
    for (const [tick, hp, food, held, is] of ticks)
        test(`tick ${tick}: ${hp} hp${held ? ', held' : ''}`, () =>
            expect(attackedAt(hp, food, held)).toMatchObject(is));
});

describe('the book on disk', () => {
    const dirs: string[] = [];
    afterEach(() => {
        for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    });
    const place = () => {
        const dir = mkdtempSync(join(tmpdir(), 'vitals-'));
        dirs.push(dir);
        return dir;
    };
    const TRIP: Trip = { do: 'fetch', bank: 'bank', take: [], keepHeld: 0 };
    const warned: string[] = [];
    const open = (path: string) => vitalsBook({ path, warn: m => warned.push(m) });

    test('a process that dies on the way leaves the trip tried and paid for', () => {
        const path = join(place(), 'vitals.json');
        expect(open(path).begin(TRIP, 60)).toBe(true);
        const next = open(path).spell();
        expect(next).toMatchObject({ open: true, tried: ['fetch:bank'], spentTicks: 60 });
        expect(decide(body(39), SAFE, [bank(RICH)], NONE, next).choice.do).toBe('rest');
    });
    test('a bank looked into is not looked into again, and what it showed is fetched', () => {
        const book = open(join(place(), 'vitals.json'));
        const unseen = bank(null, { extraTicks: 30, way: 'safe' });
        const { choice, price } = decide(body(20), SAFE, [unseen], NONE, book.spell());
        if (choice.do !== 'look') throw new Error(`chose ${choice.do}`);
        book.begin(choice, price);
        expect(decide(body(20), SAFE, [unseen], NONE, book.spell()).choice.do).toBe('rest');
        expect(decide(body(20), SAFE, [bank(RICH)], NONE, book.spell()).choice.do).toBe('fetch');
    });
    test('the ticks a trip really took replace its price, and recovery is kept too', () => {
        const path = join(place(), 'vitals.json');
        const book = open(path);
        book.begin(TRIP, 60);
        book.finish(200);
        expect(open(path).spell().spentTicks).toBe(200);
        book.observe(90, 0, needOf(body(90), SAFE, []));
        expect(open(path).spell()).toEqual({ ...NO_SPELL, closedAt: { hp: 90, held: 0 } });
    });
    test('where it cannot be written the trip is refused; an unreadable file is said', () => {
        const dir = place();
        writeFileSync(join(dir, 'file'), '{');
        expect(open(join(dir, 'file', 'vitals.json')).begin(TRIP, 60)).toBe(false);
        expect(open(join(dir, 'file')).spell()).toEqual(NO_SPELL);
        expect(warned.length).toBeGreaterThanOrEqual(2);
    });
});
