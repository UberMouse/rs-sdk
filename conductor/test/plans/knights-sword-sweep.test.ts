// The Knight's Sword from every state a leg put off can leave it in: each stage with each of the quest's things in the pack, in
// the bank or lost, the pack full or not, the bank seen or not, wherever the bot stands. Both plans play on from each to the
// reward, and come to no state twice. What a talk, a search and a rock give is quest_squire.rs2, thurgo.rs2 and cupboards.rs2;
// the journal's pages are read out of squire_journal.rs2.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import { fills } from '../../plans/knights-sword';
import maxing from '../../plans/knights-sword';
import stall from '../../plans/knights-sword-stall';
import { type Intent, isIntent, pattern } from '../../lib/intents';
import { objInfo } from '../../lib/packs';
import type { PlanDef } from '../../lib/plan';
import { keptNames } from '../../lib/plan/kit';
import pickup from '../../tasks/pickup';
import {
    type Act,
    count,
    dead,
    eachLost,
    gain,
    has,
    killed,
    need,
    owns,
    pay,
    type Paper,
    type PaperQuest,
    play,
    restarted,
    start,
    take,
    type Tile,
} from './paper-quest';

interface Bits {
    stage: number;
    /** Everything the bank holds, as `w.bank` lists it; seen in this run or before it. */
    seen: boolean;
    /** The client publishes no journal text. */
    unread: boolean;
    cupboard: boolean;
    /** A pie has burnt already, and a batch of ore made one bar. */
    burnt?: boolean;
    poor?: boolean;
}
type W = Paper<Bits>;

const [ORE, PORTRAIT, SWORD, PIE, BAR] = [
    'blurite_ore',
    'knights_portrait',
    'faladian_sword',
    'redberry_pie',
    'iron_bar',
];
const PICK = 'bronze_pickaxe';
const FISH = 'swordfish';
const LADDER: Tile = [3009, 3150, 0];
const FOOT: Tile = [3009, 9550, 0];
const inCave = (w: W) => w.at[1] > 9000;
const shown = (entry: string) => objInfo(entry.split(':')[0]!)!.name;

// ---- the journal, by its own script ----
const SCRIPT = readFileSync(
    join(REPO_ROOT, 'server/content/scripts/quests/quest_squire/scripts/squire_journal.rs2'),
    'utf8',
);
const STAGES = ['not_started', 'started', 'spoken_reldo', 'given_pie', 'spoken_thurgo', 'looking_portrait'].concat(
    'looking_blurite',
);
/** What the script writes at a stage, colours left out: the lines before its block, and its block. */
const page = (stage: number, sword: boolean): string => {
    const out: string[] = [];
    // whether each block open here is played
    const open: boolean[] = [];
    for (const line of SCRIPT.split('\n')) {
        const now = open.every(Boolean);
        const of = /if \(%squire = \^squire_(\w+)\)/.exec(line)?.[1];
        if (/^\s*\} else \{/.test(line)) open.push(!open.pop());
        else if (/^\s*if /.test(line)) open.push(of ? of === STAGES[stage] : line.includes('faladian_sword') && sword);
        else if (/^\s*\}/.test(line)) open.pop();
        else if (now && line.trim() === 'return;') break;
        else if (now) out.push(...(/append\(\$x, "([^"]*)"\)/.exec(line)?.slice(1) ?? []));
    }
    return out.map(l => l.replaceAll(/@\w+@/g, '').replaceAll('|', ' ')).join('');
};
const pageOf = (w: W) => page(w.bits.stage, owns(w, SWORD!));

// ---- what each phase does ----
const put = (w: W, item: string) => {
    // inv_add into a full pack leaves it on the ground
    if (w.pack.length < 28) w.pack.push(item);
};
const talkTo =
    (name: string, does: (w: W) => void): Act<Bits> =>
    w => {
        if (inCave(w)) throw new Error(`${name} is not in the cave`);
        does(w);
    };
const squire = talkTo('the Squire', w => {
    const b = w.bits;
    if (b.stage === 0) b.stage = 1;
    else if (b.stage === 4) b.stage = 5;
    else if (b.stage === 6 && has(w, SWORD!) && !w.bank.includes(SWORD!)) {
        take(w, SWORD!);
        b.stage = 7;
    }
});
const thurgo = talkTo('Thurgo', w => {
    const b = w.bits;
    if (b.stage < 2) throw new Error("Thurgo doesn't appear to be interested in talking.");
    if (b.stage === 2) {
        take(w, PIE!);
        b.stage = 3;
    } else if (b.stage === 3) b.stage = 4;
    else if (b.stage === 5 && has(w, PORTRAIT!)) {
        take(w, PORTRAIT!);
        b.stage = 6;
    } else if (b.stage === 6 && !has(w, SWORD!) && has(w, ORE!) && count(w, BAR!) >= 2) {
        take(w, ORE!, BAR!, BAR!);
        put(w, SWORD!);
    }
});
const matches = (item: string | Intent) => (isIntent(item) ? pattern(item) : new RegExp(`^${item}$`, 'i'));
interface Visit {
    deposit?: { item: string }[];
    withdraw?: ({ item: string; count: number; fillTo?: { count: number } } | { fill: Intent; count: number })[];
    kit?: { item: string | Intent; count: number; least?: number; optional?: boolean }[];
}
const fetch = (w: W, item: string | Intent, n: number): number => {
    let got = 0;
    for (const e of w.bank.filter(b => matches(item).test(shown(b))).slice(0, n)) {
        gain(w, e);
        w.bank.splice(w.bank.indexOf(e), 1);
        got++;
    }
    return got;
};
const bank: Act<Bits> = (w, params) => {
    const { deposit = [], withdraw = [], kit = [] } = params as Visit;
    if (inCave(w)) throw new Error('no bank in the cave');
    w.at = [3013, 3355, 0];
    w.bits.seen = true;
    for (const { item } of deposit) {
        const gone = w.pack.filter(e => matches(item).test(shown(e)));
        if (!gone.length) throw new Error(`${item} is not held`);
        w.pack = w.pack.filter(e => !gone.includes(e));
        w.bank.push(...gone);
    }
    for (const row of withdraw)
        if ('fill' in row) fetch(w, row.fill, row.count);
        else {
            const { item, count: n, fillTo } = row;
            fetch(w, item, fillTo ? fillTo.count - w.pack.filter(e => shown(e) === item).length : n);
        }
    for (const { item, count: n, least = n, optional } of kit) {
        const held = () => w.pack.filter(e => matches(item).test(shown(e))).length;
        const there = w.bank.filter(e => matches(item).test(shown(e))).length;
        if (held() + there < least && !(optional && !there)) throw new Error(`kit: bank holds ${there}`);
        const lacks = Math.min(there, n - held());
        const kept = [item, ...keptNames(maxing)].map(k => (typeof k === 'string' ? new RegExp(k, 'i') : matches(k)));
        while (w.pack.length + lacks > 28) {
            const spare = w.pack.find(e => !kept.some(k => k.test(shown(e))) && !/pickaxe/i.test(shown(e)));
            if (!spare) throw new Error('no room and nothing to deposit');
            w.pack.splice(w.pack.indexOf(spare), 1);
            w.bank.push(spare);
        }
        fetch(w, item, Math.max(0, lacks));
    }
};
const eats: Act<Bits> = w => {
    const food = w.pack.find(e => fills(shown(e)) > 0 && !/pie/i.test(e));
    if (!food) throw new Error('nothing to eat');
    take(w, food);
};
const climb =
    (from: Tile, to: Tile): Act<Bits> =>
    w => {
        if (inCave(w) !== from[1] > 9000) throw new Error('the ladder is not here');
        w.at = to;
    };
/** The runner eats a spare bite where a phase that `obtains` something finds the pack full (lib/plan/room.ts). */
const bite = (w: W) => {
    const food = w.pack.filter(e => fills(shown(e)) > 0 && !/pie/i.test(e));
    if (w.pack.length === 28 && food.length > 1) take(w, food[0]!);
    if (w.pack.length === 28) throw new Error('no room for it');
};
const mine: Act<Bits> = w => {
    if (!inCave(w)) throw new Error('no blurite up here');
    need(w, PICK);
    bite(w);
    w.at = [3049, 9567, 0];
    put(w, ORE!);
};
const search: Act<Bits> = w => {
    if (w.bits.stage < 5 || owns(w, PORTRAIT!)) throw new Error('There is just a load of junk in here.');
    bite(w);
    put(w, PORTRAIT!);
};
/** The dish, the flour and the rest of another pie, each where it is had, a slot for what it leaves (pies.rs2). */
const [DISH, SHELL, DOUGH, RAW, BURNT] = ['piedish', 'pie_shell', 'pastry_dough', 'uncooked_redberry_pie', 'burnt_pie'];
const room = (w: W) => {
    if (w.pack.length === 28) throw new Error('no room for it');
};
const got = (w: W, ...items: string[]) =>
    items.forEach(item => {
        room(w);
        w.pack.push(item);
    });
const shopAt =
    (at: Tile, cost: number, wares: (w: W) => string[]): Act<Bits> =>
    w => {
        if (inCave(w)) throw new Error('no shop in the cave');
        w.at = at;
        pay(w, cost);
        got(w, ...wares(w));
    };
const up =
    (at: Tile, does: Act<Bits>): Act<Bits> =>
    (w, p) => {
        if (inCave(w)) throw new Error('not in the cave');
        w.at = at;
        does(w, p);
    };
const made =
    (from: string[], to: string[]): Act<Bits> =>
    w => {
        take(w, ...from);
        got(w, ...to);
    };
const baking: Record<string, Act<Bits>> = {
    'pie-man': w => got(w, 'coins:30'),
    'pie-jug': shopAt([3211, 3246, 0], 1, () => ['jug_empty']),
    'pie-groceries': (w, p) =>
        shopAt([3014, 3204, 0], 15, () =>
            (p as { buy: { item: string }[] }).buy.map(b => (b.item === 'Redberries' ? 'redberries' : 'pot_flour')),
        )(w, p),
    'pie-bank': bank,
    'pickaxe-room': bank,
    'pie-clay-water': up([3221, 3226, 0], made(['jug_empty'], ['jug_water'])),
    'pie-clay': up([3178, 3371, 0], w => {
        need(w, PICK);
        got(w, 'clay');
    }),
    'pie-dish': up([3086, 3410, 0], made(['clay', 'jug_water'], [DISH!, 'jug_empty'])),
    'pie-water': up([2966, 3209, 0], made(['jug_empty'], ['jug_water'])),
    'pie-dough': made(['jug_water', 'pot_flour'], ['jug_empty', 'pot_empty', DOUGH!]),
    'pie-shell': made([DISH!, DOUGH!], [SHELL!]),
    'pie-berries': made([SHELL!, 'redberries'], [RAW!]),
    'pie-burnt': made([BURNT!], [DISH!]),
    // the first one burns
    'pie-cook': up([2969, 3209, 0], w => {
        const burns = !w.bits.burnt;
        w.bits.burnt = true;
        made([RAW!], [burns ? BURNT! : PIE!])(w, {});
    }),
};
const talksOf =
    (stages: number[], act: Act<Bits>): Act<Bits> =>
    (w, p) => {
        // a talk at the wrong stage is a walk for nothing
        if (!w.bits.unread && !stages.includes(w.bits.stage)) throw new Error(`asked at stage ${w.bits.stage}`);
        act(w, p);
    };
const acts: Record<string, Act<Bits>> = {
    'squire-start': talksOf([0], squire),
    'squire-report': talksOf([4], squire),
    'squire-finish': talksOf([6], squire),
    'thurgo-pie': talksOf([2], thurgo),
    'thurgo-ask': talksOf([3], thurgo),
    'thurgo-portrait': talksOf([5], thurgo),
    'thurgo-sword': talksOf([6], thurgo),
    reldo: talkTo('Reldo', w => {
        if (w.bits.stage !== 1) throw new Error('no choice for Imcando');
        w.bits.stage = 2;
    }),
    'journal-read': w => {
        if (w.bits.unread) throw new Error('no journal text');
        w.run.journal = pageOf(w);
    },
    'quest-things': bank,
    'bars-withdraw': bank,
    'stash-bars': bank,
    'dive-food': bank,
    'food-bank': bank,
    room: bank,
    ...baking,
    'pie-coins': (w, p) => {
        bank(w, { ...(p as object), withdraw: [] });
        const at = w.bank.findIndex(e => e.startsWith('coins'));
        if (at >= 0) got(w, ...w.bank.splice(at, 1));
    },
    'pie-room': bank,
    'bars-room': bank,
    'food-room': bank,
    'bars-ore': w => {
        if (inCave(w)) throw new Error('no iron in the cave');
        need(w, PICK);
        w.at = [2980, 3240, 0];
        room(w);
        while (w.pack.length < 28 && count(w, 'iron_ore') < 8) w.pack.push('iron_ore');
    },
    // the first batch makes one
    'bars-smelt': w => {
        w.at = [2975, 3368, 0];
        const makes = w.bits.poor ? 2 : 1;
        w.bits.poor = true;
        while (has(w, 'iron_ore')) take(w, 'iron_ore');
        for (let n = 0; n < makes; n++) w.pack.push(BAR!);
    },
    'pickaxe-bank': bank,
    'pickaxe-coins': (w, p) => acts['pie-coins']!(w, p),
    'pickaxe-man': (w, p) => acts['pie-man']!(w, p),
    'pickaxe-buy': (w, p) => shopAt([3231, 3203, 0], 1, () => [PICK])(w, p),
    'food-kebabs': w => {
        if (count(w, 'coins') < 24) throw new Error('not the coins for the gate and a dozen');
        w.at = [3273, 3180, 0];
        while (w.pack.length < 28 && count(w, 'kebab') < 16) w.pack.push('kebab');
    },
    'food-purse': (w, p) => acts['pie-coins']!(w, p),
    'food-coins': w => void w.pack.push('coins:40'),
    'eat-before-descent': eats,
    'exit-dungeon': climb(FOOT, LADDER),
    'leave-cave': climb(FOOT, LADDER),
    'enter-dungeon': climb(LADDER, FOOT),
    'mine-blurite': mine,
    'cupboard-open': w => {
        w.at = [2984, 3335, 2];
        w.bits.cupboard = true;
    },
    'cupboard-search': search,
};
const quest = (plan: PlanDef): PaperQuest<Bits> => ({
    plan,
    id: 'squire',
    tab: b => (b.stage === 0 ? 'none' : b.stage === 7 ? 'done' : 'started'),
    journal: pageOf,
    acts,
    locs: w => (w.at[2] === 2 ? [{ name: 'Cupboard', options: [w.bits.cupboard ? 'Search' : 'Open'] }] : []),
    // the plan knows a bank it saw, in this run or one before
    bank: (w, item) =>
        w.bits.seen ? w.bank.filter(e => shown(e).toLowerCase() === item.toLowerCase()).length : undefined,
    body: () => ({ hp: 43, maxHp: 43 }),
    way: (w, to) => {
        if (inCave(w) && to[1] < 9000) throw new Error('up the ladder first');
    },
    levels: { Mining: 40, Smithing: 15, Crafting: 7 },
});
const QUESTS = { maxing: quest(maxing), stall: quest(stall) };
type Name = keyof typeof QUESTS;

// ---- the states ----
const WHERE: Record<string, Tile> = {
    falador: [2965, 3370, 0],
    lumbridge: [3222, 3218, 0],
    castle: [2984, 3335, 2],
    cave: FOOT,
};
const PLACES = ['pack', 'bank', 'lost'] as const;
type Place = (typeof PLACES)[number];
const JUNK = ['bucket_empty', 'pot_empty', 'jug_empty', 'burnt_pie', 'needle'];
interface Case {
    stage: number;
    things: Record<string, Place>;
    fill: 'none' | 'junk' | 'food';
    seen: boolean;
    where: string;
    bars: 'pack' | 'bank';
}
/** The things a stage can have seen: no portrait before the Squire told of it, no sword before Thurgo has the portrait. */
const thingsAt = (stage: number): Record<string, Place>[] => {
    const second = stage < 3 ? PIE! : stage === 5 ? PORTRAIT! : stage === 6 ? SWORD! : undefined;
    return PLACES.flatMap(ore => (second ? PLACES.map(p => ({ [ORE!]: ore, [second]: p })) : [{ [ORE!]: ore }]));
};
/** Of place, filling, bank and bars every two together, not all four: 12 of 48. */
const ROUND = Object.keys(WHERE).flatMap((where, w) =>
    (['none', 'junk', 'food'] as const).map((fill, f) => ({
        where,
        fill,
        seen: (w + f) % 2 === 0,
        bars: ((w >> 1) + f) % 2 === 0 ? ('pack' as const) : ('bank' as const),
    })),
);
const cases: Case[] = [0, 1, 2, 3, 4, 5, 6].flatMap(stage =>
    thingsAt(stage).flatMap(things => ROUND.map(round => ({ stage, things, ...round }))),
);
const worldOf = (name: Name, c: Case, unread = false): W => {
    const food = name === 'maxing' ? FISH : 'cake';
    const pack = [PICK, 'coins:300', ...Array<string>(name === 'maxing' ? 6 : 5).fill(food)];
    const banked = Array<string>(12).fill(food);
    (c.bars === 'pack' ? pack : banked).push(BAR!, BAR!);
    for (const [item, at] of Object.entries(c.things)) if (at !== 'lost') (at === 'pack' ? pack : banked).push(item);
    while (c.fill !== 'none' && pack.length < 28) pack.push(c.fill === 'junk' ? JUNK[pack.length % 5]! : food);
    const w = start<Bits>(WHERE[c.where]!, { stage: c.stage, seen: c.seen, unread, cupboard: false }, pack, []);
    w.bank = banked;
    return w;
};
const pieless = (c: Case) => c.stage < 3 && c.things[PIE!] === 'lost';
/** Ore from before the pie was given: no plan mines it then, and without a journal nothing tells it from a second pie. */
const tooSoon = (c: Case) => c.stage < 3 && c.things[ORE!] !== 'lost';
/** Why the plan does not end as it should from there; undefined when it does. */
const wrong = (name: Name, w: W, levels = QUESTS[name].levels): string | undefined => {
    const q = { ...QUESTS[name], levels };
    const { stuck, states, path } = play(q, w);
    if (stuck) return stuck;
    const been = new Set<string>();
    for (const { phase, world: at } of states) {
        const key = JSON.stringify([phase, at.at, at.bits, at.pack.toSorted(), at.bank.toSorted(), at.run.journal]);
        if (been.has(key)) return `twice the same: ${path.join(' ')}`;
        been.add(key);
    }
    return undefined;
};
const told = (c: Case) => JSON.stringify(c);
const failingOf = (name: Name, of: Case[], unread = false) =>
    of.flatMap(c => {
        const why = wrong(name, worldOf(name, c, unread));
        return why ? [`${told(c)}: ${why}`] : [];
    });

for (const name of ['maxing', 'stall'] as const)
    describe(`the ${name} plan`, () => {
        // S7: what lies on a spawn's tile may be another player's, and taking it ends the Iron Man
        test('takes nothing off the ground', () =>
            expect(QUESTS[name].plan.phases.filter(p => p.task === pickup).map(p => p.name)).toEqual([]));

        test(
            'from every stage, each thing in the pack, in the bank or lost',
            () => expect(failingOf(name, cases)).toEqual([]),
            30_000,
        ); // 3 to 4 s on a busy machine

        test('a client that shows no journal text: a longer way, and the same end', () => {
            const talked = cases.filter(c => c.stage > 0 && c.where === 'falador' && !pieless(c) && !tooSoon(c));
            expect(failingOf(name, talked, true)).toEqual([]);
        });

        const lost = { stage: 2, things: { [ORE!]: 'lost', [PIE!]: 'lost' }, seen: true, bars: 'bank' } as const;

        test('a pie lost with too little Crafting for a dish: whatever of another the bank has is used', () => {
            const levels = { ...QUESTS[name].levels, Crafting: 1 };
            const ends = [RAW!, SHELL!, DISH!, BURNT!].map(part => {
                const w = worldOf(name, { ...lost, fill: 'none', where: 'lumbridge' });
                w.bank.push(part);
                return wrong(name, w, levels);
            });
            expect(ends).toEqual([undefined, undefined, undefined, undefined]);
        });

        test('a full pack and no pickaxe: a slot before one is bought', () => {
            const w = worldOf(name, { ...lost, stage: 3, fill: 'junk', where: 'lumbridge' });
            w.pack = w.pack.map(e => (e === PICK ? JUNK[0]! : e));
            expect(wrong(name, w)).toBeUndefined();
        });

        test('before each phase of a run: dead with the bank stocked, as it is or empty, each thing gone, killed, logged out', () => {
            const things = { [ORE!]: 'lost', [PIE!]: 'pack' } as const;
            const q = QUESTS[name];
            const after = (['none', 'junk'] as const).flatMap(fill => {
                const from = { stage: 0, things, fill, seen: fill === 'none', where: 'falador', bars: 'pack' } as const;
                const { states } = play(q, worldOf(name, from));
                expect(states.length).toBeGreaterThan(12);
                return states.flatMap(({ world: w }) => {
                    const cutOff = [killed(w), restarted(q, w)];
                    // ks-prep and the kit see to a quest not begun
                    if (w.bits.stage === 0) return cutOff;
                    const stocked = dead(q, w);
                    stocked.bank.push('coins:500', PICK);
                    return [...cutOff, { ...dead(q, w), bank: [] }, dead(q, w), stocked, ...eachLost(q, w, /^$/)];
                });
            });
            expect(after.flatMap(w => wrong(name, w) ?? [])).toEqual([]);
        });
    });
