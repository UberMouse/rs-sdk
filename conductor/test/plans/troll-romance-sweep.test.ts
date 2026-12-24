// Every state a run of Troll Romance comes through, and from each: a restart, one in a fight, one with a full pack, a death,
// and each item lost. What the acts do is read off server/content/scripts/quests/quest_troll_love and quest_death's Tenzing
// and Dunstan.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/troll-romance';
import { offContent } from './paper-content';
import {
    banksUpstairs,
    type Act,
    bankBy,
    dead,
    eachBanked,
    eachFood,
    foodIn,
    eachLost,
    filledWith,
    keptThings,
    lean,
    gain,
    hand,
    hear,
    need,
    owns,
    packFull,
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
    unnamed,
} from './paper-quest';

interface Bits {
    /** 0 not begun, 1 off to Aga, 2 to Tenzing, 3 to Dunstan, 4 his materials, 5 the sled, 6 waxed, 7 the flower, 8 Arrg, 9 he fell, 10 done. */
    stage: number;
    arrg: boolean;
}
type W = Paper<Bits>;
type Part = 'ice' | 'out' | 'top' | 'flowers' | 'foot' | 'land';
const SLED = 'trollromance_toboggon';
const WAXED = 'trollromance_toboggon_waxed';
const FLOWER = 'trollromance_rare_flower';

/** Falador's west bank: who banks the whole pack stands at one. */
const BANK: Tile = [2946, 3369, 0];
const within = ([x, z]: Tile, x0: number, x1: number, z0: number, z1: number) =>
    x >= x0 && x <= x1 && z >= z0 && z <= z1;
const partOf = (at: Tile): Part => {
    if (within(at, 2760, 2815, 10170, 10240)) return 'ice';
    if (within(at, 2760, 2812, 10125, 10169)) return 'out';
    if (within(at, 2760, 2815, 3830, 3903)) return 'top';
    if (within(at, 2760, 2815, 3772, 3829)) return 'flowers';
    return within(at, 2770, 2815, 3712, 3771) ? 'foot' : 'land';
};
const inPart = (w: W, part: Part) => {
    if (partOf(w.at) !== part) throw new Error(`in the ${partOf(w.at)}, not the ${part}`);
};
const through =
    (from: Part, at: Tile): Act<Bits> =>
    w => {
        inPart(w, from);
        w.at = at;
        stow(w);
    };
/** The tunnels take the sled out of the hand. */
const stow = (w: W) => {
    if (!w.worn.includes(WAXED)) return;
    w.worn = w.worn.filter(i => i !== WAXED);
    gain(w, WAXED);
};
const slide =
    (from: Part, at: Tile): Act<Bits> =>
    w => {
        inPart(w, from);
        if (!w.worn.includes(WAXED)) throw new Error('You need to have a waxed sled equipped!');
        w.at = at;
    };
const rides: Act<Bits> = w => {
    if (partOf(w.at) !== 'top' && partOf(w.at) !== 'flowers') throw new Error('You cannot use that here!');
    take(w, WAXED);
    const held = w.worn.indexOf('rune_scimitar');
    if (held >= 0) w.pack.push(...w.worn.splice(held, 1));
    w.worn.push(WAXED);
};
const MATERIALS = ['iron_bar', 'rope'];
const woodOf = (w: Paper<Bits>) => ['yew_logs', 'maple_logs'].find(i => w.pack.includes(i)) ?? 'maple_logs';
const makes: Act<Bits> = w => {
    need(w, woodOf(w), ...MATERIALS);
    take(w, woodOf(w), ...MATERIALS);
    hear(w, 'Dunstan takes the materials and some of his tools and starts making a sled.');
    gain(w, SLED);
    w.bits.stage = Math.max(w.bits.stage, 5);
};
const step =
    (from: number, line: string): Act<Bits> =>
    w => {
        if (w.bits.stage !== from) throw new Error(`stage ${w.bits.stage}, not ${from}`);
        w.bits.stage = from + 1;
        hear(w, line);
    };
const OBJS: Record<string, string> = {
    Coins: 'coins',
    'Law rune': 'lawrune',
    'Air rune': 'airrune',
    'Water rune': 'waterrune',
    'Fire rune': 'firerune',
    'Climbing boots': 'death_climbingboots',
    'Maple logs': 'maple_logs',
    'Iron bar': 'iron_bar',
    Rope: 'rope',
    'Bucket of wax': 'bucket_wax',
    'Swamp tar': 'swamp_tar',
    'Cake tin': 'cake_tin',
    Lobster: 'lobster',
};

const trollRomance: PaperQuest<Bits> = {
    plan,
    id: 'troll_love',
    levels: { Agility: 60, Magic: 63 },
    others: () => ({ troll: 'done', death: 'done', eadgar: 'done' }),
    tab: b => (b.stage === 0 ? 'none' : b.stage === 10 ? 'done' : 'started'),
    // troll_love_journal.rs2: what is struck out stays, the last line is the stage's
    journal: ({ bits: { stage } }) =>
        [
            'I have spoken to Ug and found out that he is in love with Aga.',
            stage > 2
                ? 'I have spoken to Tenzing who told me where to find Trollweiss and that I will need a sled'
                : '',
            stage > 6 ? 'I got the Trollweiss.' : '',
            [
                '',
                'I should speak to Aga.',
                'I should ask someone about Trollweiss who knows a lot about these mountains.',
                'I should talk to Dunstan about the sled.',
                'I need some yew or maple logs, an iron bar and rope for the sled.',
                'I need to get wax, swamp tar and a cake tin to make some sled wax.',
                'I need to get the Trollweiss from the plateau past the realm of the ice trolls.',
                'I should give the Trollweiss to Ug.',
                'I have to defeat Arrg.',
                'I should talk to Ug to get my reward.',
            ][stage],
        ].join(' '),
    npcs: w => (w.bits.arrg ? [{ npc: 'trollromance_arrg_attackable' }] : []),
    logOut: w => {
        w.bits.arrg = false;
        stow(w);
    },
    way: (w, to) => {
        const [here, there] = [partOf(w.at), partOf(to)];
        if (here !== there) throw new Error(`no way from ${here} to ${there}`);
    },
    acts: {
        'to-heal': w => void (w.at = [3185, 3440, 0]),
        ...Object.fromEntries(
            ['fetch-sled', 'fetch-wax', 'fetch-flower'].map(n => [n, bankBy<Bits>(() => [])] as const),
        ),
        kit: bankBy(asked => [OBJS[asked]!]),
        'wax-mix': w => {
            need(w, 'cake_tin');
            take(w, 'bucket_wax', 'swamp_tar', 'cake_tin');
            gain(w, 'trollromance_wax');
        },
        'wax-sled': w => {
            take(w, SLED, 'trollromance_wax');
            gain(w, WAXED);
            gain(w, 'cake_tin');
            if (w.bits.stage === 5) w.bits.stage = 6;
        },
        altar: w => void (w.points = 70),
        room: w => take(w, foodIn(w)),
        ug: step(0, 'I will go and talk to Aga.'),
        aga: step(1, 'He very strong, if he love Aga he will get Trollweiss.'),
        tenzing: step(2, "Why don't you ask Dunstan. He's always helped me with my spiked boots."),
        dunstan: step(3, 'I should have my designs ready by the time you have brought me all the materials.'),
        'dunstan-sled': makes,
        // no "I've lost my sled." while the plain one lies in the bank (death_smithy.rs2:96)
        'dunstan-lost': (w, p) => {
            if (owns(w, SLED)) throw new Error('the choice is not offered');
            makes(w, p);
        },
        'dunstan-another': makes,
        'hut-door': () => {},
        'hut-door-b': () => {},
        'boots-buy': w => {
            pay(w, 12);
            gain(w, 'death_climbingboots');
        },
        boots: w => {
            take(w, 'death_climbingboots');
            w.worn.push('death_climbingboots');
        },
        'boots-wear': w => {
            take(w, 'death_climbingboots');
            w.worn.push('death_climbingboots');
        },
        'cave-in': through('land', [2803, 10187, 0]),
        crevasse: through('ice', [2778, 3869, 0]),
        'sled-on-1': rides,
        'sled-on-2': rides,
        'slide-1': slide('top', [2790, 3794, 0]),
        'slide-2': slide('flowers', [2794, 3719, 0]),
        flower: w => {
            hand(w, FLOWER);
            if (w.bits.stage === 6) w.bits.stage = 7;
        },
        // teleport.rs2: Magic 61 and Eadgar's Ruse
        up: w => {
            for (const r of ['lawrune', 'lawrune', 'firerune', 'firerune']) spendOne(w, r);
            stow(w);
            w.at = [2890, 3679, 0];
        },
        'leave-snow': w => {
            for (const [r, k] of [
                ['lawrune', 1],
                ['airrune', 3],
                ['waterrune', 1],
            ] as const)
                for (let i = 0; i < k; i++) spendOne(w, r);
            w.at = [2964, 3378, 0];
        },
        'out-ice': through('ice', [2822, 3744, 0]),
        'out-top': through('top', [2772, 10231, 0]),
        'out-foot': through('foot', [2799, 10134, 0]),
        'out-rellekka': through('out', [2730, 3713, 0]),
        'ug-flower': w => {
            take(w, FLOWER);
            step(7, 'I suppose I am a bit of a legend. Ok I will do it!')(w, {});
        },
        'arrg-out': w => {
            if (w.bits.stage !== 8) throw new Error('nothing to fight for');
            w.at = [2914, 3611, 0];
            w.bits.arrg = true;
        },
        wield: w => {
            take(w, 'rune_scimitar');
            w.worn.push('rune_scimitar');
        },
        arrg: w => {
            if (!w.bits.arrg) throw new Error('nobody here');
            w.bits.arrg = false;
            delete w.attacked;
            w.bits.stage = 9;
        },
        'ug-end': w => {
            if (w.bits.stage !== 9) throw new Error('You defeat Arrg yet?');
            w.bits.stage = 10;
        },
    },
};
const spendOne = (w: W, rune: string) => {
    const i = w.pack.findIndex(e => e.startsWith(`${rune}:`));
    if (i < 0) throw new Error(`no ${rune}`);
    const left = Number(w.pack[i]!.split(':')[1]) - 1;
    if (left) w.pack[i] = `${rune}:${left}`;
    else w.pack.splice(i, 1);
};
const fresh = (): W => start([2946, 3369, 0], { stage: 0, arrg: false }, [], ['rune_scimitar', 'death_climbingboots']);

describe.each([
    ['by Trollheim Teleport', trollRomance],
    [
        "on foot, before Eadgar's Ruse",
        { ...trollRomance, others: () => ({ troll: 'done', death: 'done' }) } as PaperQuest<Bits>,
    ],
])('troll-romance %s from every state of a run', (_, quest) => {
    const plain = play(quest, fresh());
    const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(quest, plain.states, of);
    test('the plain run ends the quest', () => expect(plain.stuck).toBeUndefined());
    test('restarted', () => expect(stuck(w => [restarted(quest, w)])).toEqual([]));
    test('killed in a fight, where no journal opens', () =>
        // wolves and trolls: on the mountain and the ways to it
        expect(
            stuck(w => (w.at[1] > 3700 && partOf(w.at) !== 'land' && !w.bits.arrg ? [restartedInFight(quest, w)] : [])),
        ).toEqual([]));
    test('killed in the fight with Arrg, who is still there', () => {
        const fights = plain.states.filter(s => s.world.bits.arrg);
        expect(fights.length).toBeGreaterThan(0);
        expect(
            stuck(w => (w.bits.arrg ? [{ ...restartedInFight(quest, w), bits: { ...w.bits, arrg: true } }] : [])),
        ).toEqual([]);
    });
    test(
        'every count of food, of one kind and of another',
        () => expect(stuck(w => eachFood(quest, w, 'lobster', ['shark', 'trout']))).toEqual([]),
        120_000,
    );
    test(
        'every count of the poorest food, in the pack or in the bank: done, or told how much is wanting',
        () => expect(unnamed(stuck(w => lean(quest, w)))).toEqual([]),
        120_000,
    );
    test('it sets out with just what it asks for', () => {
        const left =
            Number(/of (\d+)\)/.exec(play(quest, { ...fresh(), larder: 'trout', left: 0 }).stuck ?? '')?.[1]) / 7;
        expect(play(quest, { ...fresh(), larder: 'trout', left: Math.ceil(left) }).stuck).toBeUndefined();
        expect(play(quest, { ...fresh(), larder: 'trout', left: Math.ceil(left) - 1 }).stuck).toContain(
            'for the quest',
        );
    });
    test('no Prayer point left, and a few', () =>
        expect(stuck(w => [0, 5].map(points => ({ ...restarted(quest, w), points })))).toEqual([]));
    test('restarted with a pack full of any one thing its keep lists name', () => {
        const things = [...keptThings(quest, plain.states), 'rune_scimitar'];
        expect(stuck(w => things.map(i => filledWith(quest, w, i)))).toEqual([]);
    }, 120_000);
    test('restarted, stopped upstairs in a bank and dead, where every bank without an area is upstairs', () => {
        const upstairs = (w: (typeof plain.states)[number]['world']) => [
            restarted(quest, w),
            stoppedUpstairs(quest, w),
            dead(quest, w),
        ];
        expect(stuckFrom(banksUpstairs(quest), plain.states, upstairs)).toEqual([]);
    });
    test('restarted with a full pack', () => expect(stuck(w => [packFull(quest, w)])).toEqual([]));
    test('dead, with nothing left', () => expect(stuck(w => [dead(quest, w)])).toEqual([]));
    test('each item banked, and all of it', () =>
        expect(
            stuck(w => [...eachBanked(quest, w, /./), { ...restarted(quest, w), at: BANK, pack: [], bank: w.pack }]),
        ).toEqual([]));
    test('each item lost', () => expect(stuck(w => eachLost(quest, w, /^$/))).toEqual([]), 60_000);
    test('what it names is in the content', () => expect(offContent(quest, plain.states)).toEqual([]), 60_000);
});
