// Every state a run of Black Knights' Fortress comes through, and from each: a restart, a death, and each item lost.
// What the acts do is read off server/content/scripts/quests/quest_blackknight; the parts of the fortress and what joins
// them off its collision data.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/black-knights-fortress';
import { offContent } from './paper-content';
import {
    banksUpstairs,
    type Act,
    bankBy,
    dead,
    eachBanked,
    eachFood,
    eachLost,
    filledWith,
    keptThings,
    gain,
    hear,
    type Paper,
    type PaperQuest,
    pay,
    play,
    restarted,
    restartedInFight,
    start,
    stoppedUpstairs,
    stuckFrom,
    take,
    type Tile,
} from './paper-quest';

interface Bits {
    stage: number;
    /** The bank has the uniform; else it is bought. */
    banked: boolean;
    /** The bank has a Law rune; else the way home is walked. */
    laws: boolean;
}
type W = Paper<Bits>;

const HELM = 'bronze_med_helm';
const BODY = 'iron_chainbody';
/** Parts of the fortress with no step between them; `null` is everywhere else. */
const PARTS: [name: string, level: number, x0: number, x1: number, z0: number, z1: number][] = [
    ['foot', 0, 3014, 3016, 3517, 3518],
    ['grill', 0, 3021, 3026, 3505, 3510],
    ['entrance', 0, 3008, 3019, 3515, 3518],
    ['hall', 0, 3020, 3031, 3506, 3518],
    ['cell', 1, 3014, 3016, 3517, 3518],
    ['passage', 1, 3022, 3030, 3517, 3518],
    ['passage', 1, 3030, 3030, 3510, 3518],
    ['hole', 1, 3027, 3033, 3503, 3509],
    ['west', 1, 3014, 3024, 3514, 3518],
    ['east', 1, 3021, 3029, 3505, 3514],
    ['west roof', 2, 3007, 3018, 3503, 3519],
    ['east roof', 2, 3019, 3033, 3503, 3519],
];
const partOf = ([x, z, level = 0]: Tile) =>
    PARTS.find(([, l, x0, x1, z0, z1]) => l === level && x >= x0 && x <= x1 && z >= z0 && z <= z1)?.[0] ?? 'outside';
/** What the walker crosses by itself: the front door, the first secret wall from the south, every ladder. */
const JOINS: [string, string][] = [
    ['foot', 'cell'],
    ['cell', 'west roof'],
    ['west roof', 'west'],
    ['west', 'east roof'],
    ['east roof', 'east'],
    ['east', 'grill'],
    ['hall', 'passage'],
];
const MOST_LADDERS = 4;
const dressed = (w: W) => w.worn.includes(HELM) && w.worn.includes(BODY);
/** Ladders from a part to another as the walker counts them; Infinity where it has no way. */
function ladders(w: W, from: string, to: string): number {
    const dist = new Map([[from, 0]]);
    for (const part of dist.keys()) {
        const d = dist.get(part)!;
        const next: [string, number][] = JOINS.flatMap(([a, b]) =>
            a === part ? [[b, 1]] : b === part ? [[a, 1]] : [],
        );
        if (part === 'outside' && dressed(w)) next.push(['entrance', 0]);
        if (part === 'entrance') next.push(['outside', 0], ['foot', 0]);
        for (const [p, n] of next) if (d + n < (dist.get(p) ?? Infinity)) dist.set(p, d + n);
    }
    return dist.get(to) ?? Infinity;
}
const need = (w: W, part: string) => {
    if (partOf(w.at) !== part) throw new Error(`in the ${partOf(w.at)}, not the ${part}`);
};
const moves =
    (from: string, at: Tile): Act<Bits> =>
    w => {
        need(w, from);
        w.at = at;
    };

const HELD: Record<string, string> = {
    Coins: 'coins',
    'Bronze med helm': HELM,
    'Iron chainbody': BODY,
    'Law rune': 'lawrune',
    'Air rune': 'airrune',
    'Water rune': 'waterrune',
};
const amik: Act<Bits> = w => {
    if (w.bits.stage === 0) w.bits.stage = 1;
    else if (w.bits.stage === 3) w.bits.stage = 4;
};
const buys =
    (item: string, price: number): Act<Bits> =>
    w => {
        pay(w, price);
        gain(w, item);
    };
const pushOut = moves('foot', [3016, 3516, 0]);

const quest: PaperQuest<Bits> = {
    plan,
    id: 'fortress',
    levels: { Magic: 48 },
    tab: b => (b.stage === 0 ? 'none' : b.stage === 4 ? 'done' : 'started'),
    journal: ({ bits: { stage } }) =>
        [
            "Sir Amik Varze asked me to investigate the Black Knight's Fortress",
            stage >= 2 ? 'I eavesdropped on a Witch and the Black Knight Captain and discovered that their potion' : '',
            stage === 3 ? "Now that I have sabotaged the witch's potion, I can claim my reward" : '',
        ].join(' '),
    way: (w, to) => {
        const n = ladders(w, partOf(w.at), partOf(to));
        if (n > MOST_LADDERS) throw new Error(`no way from the ${partOf(w.at)} to the ${partOf(to)}`);
    },
    acts: {
        'to-heal': w => void (w.at = [3185, 3440, 0]),
        kit: (w, p) => {
            const { withdraw } = p as { withdraw: { item?: string; upTo?: boolean }[] };
            const has = (i?: string) =>
                (w.bits.banked || !/helm|chainbody/.test(i ?? '')) && (w.bits.laws || i !== 'Law rune');
            bankBy<Bits>(asked => (HELD[asked] ? [HELD[asked]!] : ['cake']))(w, {
                ...p,
                withdraw: withdraw.filter(x => has(x.item)),
            });
            w.at = [2947, 3368, 0];
        },
        'amik-start': amik,
        'amik-end': amik,
        'buy-body': buys(BODY, 210),
        'buy-helm': buys(HELM, 24),
        cabbages: w => {
            w.at = [3051, 3504, 0];
            gain(w, 'cabbage', 'cabbage');
        },
        uniform: w => {
            for (const i of [HELM, BODY])
                if (!w.worn.includes(i)) {
                    take(w, i);
                    w.worn.push(i);
                }
        },
        listen: w => {
            need(w, 'grill');
            if (w.bits.stage !== 1) return hear(w, "I can't hear much right now.");
            w.bits.stage = 2;
            hear(w, 'any old cabbage, THAT would ENTIRELY wreck the potion!');
        },
        'push-out': pushOut,
        'out-wall': pushOut,
        'hall-door': moves('entrance', [3020, 3515, 0]),
        'out-hall': moves('hall', [3019, 3515, 0]),
        'push-hole': moves('passage', [3030, 3509, 1]),
        'out-hole': moves('hole', [3030, 3510, 1]),
        sabotage: w => {
            need(w, 'hole');
            if (w.bits.stage !== 2) throw new Error('Why would I want to do that?');
            take(w, 'cabbage');
            w.bits.stage = 3;
            hear(w, 'You hear the witch groan in dismay.');
        },
        home: w => {
            take(w, 'lawrune');
            w.at = [2965, 3378, 0];
        },
    },
};
const fresh = (o: Partial<Bits>): W =>
    start([2970, 3380, 0], { stage: 0, banked: false, laws: true, ...o }, ['cake', 'cake'], ['rune_scimitar']);

/** The ways a run can go, and what is asked of the first alone: a sweep of packs costs seconds. */
const RUNS: [string, Partial<Bits>][] = [
    ['the uniform bought', {}],
    ['the uniform banked', { banked: true }],
    ['no Law rune: out on foot', { laws: false }],
];
describe('black-knights-fortress, whatever a leg before it left in the pack', () => {
    const plain = play(quest, fresh({}));
    const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(quest, plain.states, of);
    test(
        'every count of food, of one kind and of another',
        () => expect(stuck(w => eachFood(quest, w, 'cake', ['lobster', 'swordfish']))).toEqual([]),
        120_000,
    );
    test('restarted with a pack full of any one thing its keep lists name', () => {
        const things = [...keptThings(quest, plain.states), 'rune_scimitar'];
        expect(stuck(w => things.map(i => filledWith(quest, w, i)))).toEqual([]);
    }, 120_000);
    test('what it names is in the content', () => expect(offContent(quest, plain.states)).toEqual([]), 60_000);
});
describe.each(RUNS)('black-knights-fortress from every state of a run, %s', (_name, o) => {
    const plain = play(quest, fresh(o));
    const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(quest, plain.states, of);
    // the first state restarted is the plain run
    test('restarted', () => expect(stuck(w => [restarted(quest, w)])).toEqual([]));
    test('dead, with nothing left', () => expect(stuck(w => [dead(quest, w)])).toEqual([]));
    test('each item banked, and all of it', () =>
        expect(stuck(w => [...eachBanked(quest, w, /./), { ...restarted(quest, w), pack: [], bank: w.pack }])).toEqual(
            [],
        ));
    test('each item lost', () => expect(stuck(w => eachLost(quest, w, /^cake/))).toEqual([]));
    // The Black Knights attack whoever is in the hall and upstairs of it.
    test('killed in a fight inside, where no journal opens', () =>
        expect(
            stuck(w => (['outside', 'cell', 'foot'].includes(partOf(w.at)) ? [] : [restartedInFight(quest, w)])),
        ).toEqual([]));
    // The ladder's top is in the passage, a wall from the rooms west of it.
    test('stopped at the top of the hall ladder, it goes on to the hole', () => {
        const [w] = plain.states.filter(x => x.phase === 'hall-ladder').map(x => x.world);
        const { path, stuck: why } = play(quest, { ...restarted(quest, w!), at: [3022, 3517, 1] });
        expect(why).toBeUndefined();
        expect(path.slice(0, 2)).toEqual(['journal-read', 'push-hole']);
    });
    test('restarted, stopped upstairs in a bank and dead, where every bank without an area is upstairs', () => {
        const upstairs = (w: (typeof plain.states)[number]['world']) => [
            restarted(quest, w),
            stoppedUpstairs(quest, w),
            dead(quest, w),
        ];
        expect(stuckFrom(banksUpstairs(quest), plain.states, upstairs)).toEqual([]);
    });
    // every count is asked of the first run above
    test('no food, a slot free, a pack full of it, and a little of another', () => {
        const counts: [string, number][] = [
            ['cake', 0],
            ['cake', 27],
            ['cake', 28],
            ['lobster', 28],
        ];
        expect(
            stuck(w => {
                const next = restarted(quest, w);
                const rest = next.pack.filter(i => i !== 'cake');
                const filled = counts.map(([larder, slots]) => ({
                    ...next,
                    larder,
                    pack: [...rest, ...Array<string>(Math.max(0, slots - rest.length)).fill(larder)],
                }));
                return [...filled, { ...next, larder: 'lobster', pack: [...rest, 'lobster', 'lobster'] }];
            }),
        ).toEqual([]);
    });
    // The low-HP guard may take both for food.
    test('both cabbages eaten', () =>
        expect(stuck(w => [{ ...restarted(quest, w), pack: w.pack.filter(i => i !== 'cabbage') }])).toEqual([]));
    test('undressed', () =>
        expect(stuck(w => [{ ...restarted(quest, w), pack: [...w.pack, ...w.worn], worn: [] }])).toEqual([]));
});
