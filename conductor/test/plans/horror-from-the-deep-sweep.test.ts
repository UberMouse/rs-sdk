// Every state a run of Horror from the Deep comes through, and from each: a restart, one in a fight, one with a full pack, a
// death, and each item lost or banked. What the acts do is read off server/content/scripts/quests/quest_horror and
// areas/area_barbarian_outpost.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/horror-from-the-deep';
import { offContent } from './paper-content';
import {
    banksUpstairs,
    type Act,
    bankBy,
    count,
    dead,
    display,
    foodIn,
    eachBanked,
    eachFood,
    eachLost,
    filledWith,
    keptThings,
    lean,
    gain,
    hear,
    need,
    owns,
    packFull,
    type Paper,
    type PaperQuest,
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
    /** As the server's: 0, 1 begun, 2 in the lighthouse, 4 the light mended, 5 the first Dagannoth dead, 6 done. */
    stage: number;
    west: boolean;
    east: boolean;
    keyGiven: boolean;
    unlocked: boolean;
    tar: boolean;
    glass: boolean;
    torch: boolean;
    wall: string[];
    /** What stands in the cave for the bot: gone when it logs out or climbs away. */
    foe?: 'jr' | 'air' | 'water' | 'melee' | 'earth' | 'fire' | 'ranged';
    /** Casts that must land before the mother falls. */
    hits: number;
}
type W = Paper<Bits>;
type Part = 'inside' | 'lamp' | 'wall' | 'behind' | 'cave' | 'rocks' | 'coast' | 'yard' | 'course' | 'land';
const within = ([x, z]: Tile, x0: number, x1: number, z0: number, z1: number) =>
    x >= x0 && x <= x1 && z >= z0 && z <= z1;
const partOf = (at: Tile): Part => {
    const level = at[2] ?? 0;
    if (within(at, 2432, 2458, 4588, 4612)) return 'inside';
    if (level === 2 && within(at, 2500, 2514, 3630, 3650)) return 'lamp';
    if (level === 1 && within(at, 2505, 2525, 4610, 4626)) return 'wall';
    if (level === 1 && within(at, 2505, 2525, 4627, 4634)) return 'behind';
    if (level === 0 && within(at, 2496, 2559, 4608, 4671)) return 'cave';
    if (within(at, 2510, 2524, 3602, 3613)) return 'rocks';
    if (within(at, 2505, 2545, 3559, 3600)) return 'coast';
    if (within(at, 2546, 2562, 3559, 3575)) return 'yard';
    return within(at, 2528, 2558, 3540, 3558) ? 'course' : 'land';
};
const inPart = (w: W, part: Part, level?: number) => {
    if (partOf(w.at) !== part || (level !== undefined && (w.at[2] ?? 0) !== level))
        throw new Error(`in the ${partOf(w.at)} ${w.at[2] ?? 0}, not the ${part} ${level ?? ''}`);
};
const through =
    (part: Part, at: Tile, level?: number): Act<Bits> =>
    w => {
        inPart(w, part, level);
        if (part === 'cave') delete w.bits.foe;
        w.at = at;
    };
const climbs =
    (to: Tile, unmended: Tile, level: number): Act<Bits> =>
    w => {
        inPart(w, 'inside', level);
        w.at = w.bits.stage >= 4 ? to : unmended;
    };
const says = (w: W, line: string) => {
    hear(w, line);
    throw new Error(line);
};
const larrissa: Act<Bits> = w => {
    const { bits } = w;
    if (bits.stage === 0) {
        bits.stage = 1;
        return hear(w, 'OH! THANK YOU SO MUCH!');
    }
    if (bits.stage > 1) return;
    if (bits.west && bits.east && count(w, 'horror_key')) {
        bits.stage = 2;
        return hear(w, "I've got your key for you!", 'Quickly, we must go inside and find out what has happened');
    }
    if (bits.west && bits.east) return hear(w, "I've fixed the bridge for you!");
    if (bits.keyGiven) return hear(w, 'Thank you adventurer, but I need you to fix the bridge for me.');
    hear(w, 'Oh, please find my darling! I just know something horrible has happened!');
};
const plank =
    (side: 'west' | 'east'): Act<Bits> =>
    w => {
        need(w, 'woodplank');
        if (w.bits[side]) return hear(w, 'You have already fixed this half of the bridge.');
        if (count(w, 'nails') < 4 || !count(w, 'hammer')) throw new Error('You need 4 steel nails and a hammer');
        take(w, 'woodplank');
        const left = count(w, 'nails') - 4;
        take(w, 'nails');
        if (left) w.pack.push(`nails:${left}`);
        w.bits[side] = true;
        hear(
            w,
            w.bits.west && w.bits.east
                ? 'You have now made a makeshift walkway'
                : 'You create half a makeshift walkway',
        );
    };
const enter: Act<Bits> = w => {
    const { bits } = w;
    if (bits.stage < 2 && !(bits.unlocked && bits.west && bits.east)) {
        if (bits.unlocked) says(w, 'We are both curious as to what has happened in that lighthouse');
        if (!count(w, 'horror_key')) says(w, 'This door is locked securely shut.');
        take(w, 'horror_key');
        bits.unlocked = true;
        return hear(w, 'You unlock the Lighthouse front door.');
    }
    bits.stage = Math.max(bits.stage, 2);
    w.at = [2445, 4596, 0];
};
const light =
    (what: 'tar' | 'glass' | 'torch', item: string, line: string, uses: boolean): Act<Bits> =>
    w => {
        inPart(w, 'inside', 2);
        need(w, item);
        const { bits } = w;
        if (what === 'torch' && !bits.tar) throw new Error('The torch does not seem to be flammable...');
        if (bits[what]) return hear(w, `You have already ${line}`);
        if (uses) take(w, item);
        bits[what] = true;
        hear(w, line);
        if (!(bits.tar && bits.glass && bits.torch)) return;
        bits.stage = 4;
        hear(w, 'You have managed to repair the lighthouse torch!');
        w.at = [2507, 3639, 2];
    };
const wall =
    (what: string, item: string, line: string, no: string): Act<Bits> =>
    w => {
        inPart(w, 'wall');
        need(w, item);
        if (w.bits.wall.includes(what)) return hear(w, `There is no space to put ${no} into the wall.`);
        const left = count(w, item) - 1;
        take(w, item);
        if (left) w.pack.push(`${item}:${left}`);
        w.bits.wall.push(what);
        hear(w, `You place ${line} into the slot in the wall.`);
    };
const NEXT = { air: 'water', water: 'melee', melee: 'earth', earth: 'fire', fire: 'ranged', ranged: 'air' } as const;
const foeNamed = (foe: string) => (foe === 'jr' ? 'horror_dagannoth_jr4' : `horror_dagganoth_${foe}`);
const spend = (w: W, runes: Record<string, number>) => {
    for (const [rune, n] of Object.entries(runes)) {
        const left = count(w, rune) - n;
        if (left < 0) throw new Error(`fewer than ${n} ${rune}`);
        take(w, rune);
        if (left) w.pack.push(`${rune}:${left}`);
    }
};
/** Six casts before she changes. */
const hurts =
    (colour: 'air' | 'water' | 'melee' | 'earth' | 'fire', runes: Record<string, number>): Act<Bits> =>
    w => {
        const { bits } = w;
        if (bits.foe !== colour) throw new Error(`she is ${bits.foe}`);
        for (let i = 0; i < 6 && bits.hits > 0; i++) {
            spend(w, runes);
            bits.hits--;
        }
        bits.foe = NEXT[colour];
        delete w.attacked;
        if (bits.hits > 0) return;
        delete bits.foe;
        bits.stage = 6;
    };
const waits: Act<Bits> = w => {
    if (w.bits.foe && w.bits.foe !== 'jr') w.bits.foe = NEXT[w.bits.foe];
};
const OBJS: Record<string, string> = {
    Plank: 'woodplank',
    Nails: 'nails',
    Hammer: 'hammer',
    'Swamp tar': 'swamp_tar',
    'Molten glass': 'molten_glass',
    Tinderbox: 'tinderbox',
    'Bronze dagger': 'bronze_dagger',
    'Bronze arrow': 'bronze_arrow',
    'Death rune': 'deathrune',
    'Chaos rune': 'chaosrune',
    'Air rune': 'airrune',
    'Water rune': 'waterrune',
    'Earth rune': 'earthrune',
    'Fire rune': 'firerune',
    Lobster: 'lobster',
};
const kit = bankBy<Bits>(asked => (OBJS[asked] ? [OBJS[asked]!] : []));

const quest: PaperQuest<Bits> = {
    plan,
    id: 'horror',
    levels: { Agility: 60, Magic: 48 },
    tab: b => (b.stage === 0 ? 'none' : b.stage === 6 ? 'done' : 'started'),
    // horror_journal.rs2, without its colours: what is struck out reads as what is open
    journal: ({ bits: b }) =>
        [
            ...(b.stage > 1
                ? [
                      'I repaired the bridge leading to Rellekka and got a key from Gunnjorn so I could enter the lighthouse.',
                  ]
                : [
                      'Larrissa is very worried about her boyfriend Jossik. I need to repair the bridge leading to Rellekka.',
                      b.keyGiven
                          ? 'I also need to use the key I got from Gunnjorn to enter the lighthouse.'
                          : 'I also need to get the lighthouse key from her cousin Gunnjorn.',
                  ]),
            ...(b.stage > 2 ? ['I managed to repair the lighthouse light with some molten glass, some swamp tar'] : []),
            ...(b.stage === 2
                ? [
                      b.glass ? 'I have fixed the lighthouse lens.' : '',
                      b.tar ? 'I have re-tarred the lighthouse torch.' : '',
                      b.torch
                          ? 'I have relit the lighthouse torch.'
                          : 'Now I need to find some way of fixing the lighthouse lamp.',
                  ]
                : []),
            b.stage === 4
                ? "I must search this place and find out what has happened to Larrissa's boyfriend Jossik!"
                : '',
            b.stage === 5
                ? 'I found Jossik in an underground cavern. I must defeat these sea monsters to save him!'
                : '',
        ].join(' '),
    npcs: ({ bits: { foe } }) => (foe ? [{ npc: foeNamed(foe) }] : []),
    logOut: w => {
        delete w.bits.foe;
    },
    way: (w, to) => {
        const [here, there] = [partOf(w.at), partOf(to)];
        // the walker makes every jump but the two that can fail, and no gate the Barcrawl opens
        const open = ['land coast', 'coast land', 'rocks land', 'rocks coast'];
        if (here !== there && !open.includes(`${here} ${there}`)) throw new Error(`no way from ${here} to ${there}`);
        if (here === there && here === 'inside' && (w.at[2] ?? 0) !== (to[2] ?? 0)) throw new Error('on another floor');
    },
    acts: {
        'to-heal': w => void (w.at = [3185, 3440, 0]),
        kit: (w, p) => {
            const { withdraw } = p as { withdraw: { item: string }[] };
            const known = withdraw.filter(
                x => !x.item || OBJS[x.item] || [...w.bank, ...w.pack].some(e => display(e) === x.item),
            );
            kit(w, { ...p, withdraw: known });
        },
        wield: w => {
            take(w, 'rune_scimitar');
            w.worn.push('rune_scimitar');
        },
        altar: w => void (w.points = 70),
        room: w => take(w, foodIn(w)),
        larrissa,
        'larrissa-ask': larrissa,
        'plank-west': plank('west'),
        'plank-east': plank('east'),
        'rock-south': through('land', [2514, 3612, 0]),
        'rock-south-lands': () => {},
        'gate-in': through('coast', [2546, 3570, 0]),
        'pipe-in': through('yard', [2552, 3558, 0]),
        'pipe-in-again': through('yard', [2552, 3558, 0]),
        gunnjorn: w => {
            if (w.bits.unlocked || (w.bits.keyGiven && owns(w, 'horror_key'))) return;
            if (w.pack.length >= 28) throw new Error("apparently you don't have any room");
            gain(w, 'horror_key');
            w.bits.keyGiven = true;
        },
        'pipe-out': through('course', [2552, 3561, 0]),
        'pipe-out-again': through('course', [2552, 3561, 0]),
        'gate-out': through('yard', [2545, 3570, 0]),
        'rock-north': through('coast', [2522, 3603, 0]),
        'rock-north-lands': () => {},
        unlock: enter,
        enter,
        'up-1': climbs([2441, 4601, 1], [2441, 4601, 1], 0),
        'up-2': climbs([2505, 3641, 2], [2441, 4601, 2], 1),
        'light-tar': light('tar', 'swamp_tar', 'You use the swamp tar to make the torch flammable again.', true),
        'light-lens': light('glass', 'molten_glass', 'You use the molten glass to repair the lens.', true),
        'light-torch': light('torch', 'tinderbox', 'You light the torch with your tinderbox.', false),
        'down-2': through('lamp', [2442, 4602, 1]),
        'down-top': through('inside', [2442, 4602, 1], 2),
        'down-1': through('inside', [2442, 4602, 0], 1),
        'down-ladder': through('inside', [2518, 4618, 1], 0),
        'wall-fire': wall('fire', 'firerune', 'a fire rune', 'a fire rune'),
        'wall-water': wall('water', 'waterrune', 'a water rune', 'a water rune'),
        'wall-earth': wall('earth', 'earthrune', 'an earth rune', 'an earth rune'),
        'wall-air': wall('air', 'airrune', 'an air rune', 'an air rune'),
        'wall-blade': wall('blade', 'bronze_dagger', 'a sword', 'a weapon'),
        'wall-arrow': wall('arrow', 'bronze_arrow', 'an arrow', 'an arrow'),
        'wall-open': w => {
            inPart(w, 'wall');
            if (w.bits.wall.length < 6) says(w, 'You cannot see any way to move this part of the wall...');
            w.at = [2516, 4627, 1];
        },
        'down-cave': through('behind', [2515, 4632, 0]),
        comes: () => {},
        jossik: w => {
            if (w.bits.stage < 4) throw new Error('he is not there');
            w.bits.foe = w.bits.stage === 4 ? 'jr' : 'air';
        },
        jr: w => {
            if (w.bits.foe !== 'jr') throw new Error('nobody here');
            w.bits.stage = 5;
            w.bits.foe = 'air';
            delete w.attacked;
        },
        'mother-white': hurts('air', { deathrune: 1, airrune: 3 }),
        'mother-blue': hurts('water', { deathrune: 1, airrune: 3, waterrune: 3 }),
        'mother-orange': w => {
            w.bits.hits -= 1;
            hurts('melee', {})(w, {});
        },
        'mother-brown': hurts('earth', { chaosrune: 1, airrune: 2, earthrune: 3 }),
        'mother-red': hurts('fire', { chaosrune: 1, airrune: 3, firerune: 4 }),
        ...Object.fromEntries(['white', 'blue', 'brown', 'red', 'green'].map(c => [`mother-holds-${c}`, waits])),
        'back-cave': through('cave', [2515, 4629, 1]),
        'back-wall': through('behind', [2513, 4626, 1]),
        'back-ladder': through('wall', [2446, 4604, 0]),
        'back-lamp': through('lamp', [2442, 4602, 1]),
        'back-top': through('inside', [2442, 4602, 1], 2),
        'back-middle': through('inside', [2442, 4602, 0], 1),
        'back-door': through('inside', [2509, 3635, 0], 0),
    },
};
const fresh = (o: Partial<Bits> = {}): W =>
    start(
        [2725, 3491, 0],
        {
            stage: 0,
            west: false,
            east: false,
            keyGiven: false,
            unlocked: false,
            tar: false,
            glass: false,
            torch: false,
            wall: [],
            hits: 9,
            ...o,
        },
        [],
        ['rune_scimitar'],
    );

describe.each([
    ['as it comes', {}],
    ['she takes all her colours', { hits: 24 }],
])('horror-from-the-deep from every state of a run, %s', (_name, o) => {
    const plain = play(quest, fresh(o));
    const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(quest, plain.states, of);
    test('the plain run ends the quest', () => expect(plain.stuck).toBeUndefined());
    test('restarted', () => expect(stuck(w => [restarted(quest, w)])).toEqual([]));
    test('killed in a fight, where no journal opens', () =>
        expect(stuck(w => (w.bits.foe ? [{ ...restartedInFight(quest, w), bits: w.bits }] : []))).toEqual([]));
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
            Number(/of (\d+)\)/.exec(play(quest, { ...fresh(o), larder: 'trout', left: 0 }).stuck ?? '')?.[1]) / 7;
        expect(play(quest, { ...fresh(o), larder: 'trout', left: Math.ceil(left) }).stuck).toBeUndefined();
        expect(play(quest, { ...fresh(o), larder: 'trout', left: Math.ceil(left) - 1 }).stuck).toContain(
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
    test('each item lost', () => expect(stuck(w => eachLost(quest, w, /^$/))).toEqual([]), 60_000);
    test(
        'each item banked, and all of it',
        () =>
            expect(
                stuck(w => [
                    ...eachBanked(quest, w, /./),
                    { ...restarted(quest, w), at: [2725, 3491, 0] as Tile, pack: [], bank: w.pack },
                ]),
            ).toEqual([]),
        20_000,
    );
    test('what it names is in the content', () => expect(offContent(quest, plain.states)).toEqual([]), 60_000);
});
