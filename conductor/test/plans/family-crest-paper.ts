// Every state a run of Family Crest comes through, and from each: a restart, one in the fight with Chronozon, one with a full
// pack, a death, and each item lost. What the acts do is read off server/content/scripts/quests/quest_crest; the parts of the
// lever mine off the map and its collision data.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/family-crest';
import { offContent } from './paper-content';
import {
    banksUpstairs,
    type Act,
    bankBy,
    dead,
    display,
    eachBanked,
    eachFood,
    foodIn,
    eachLost,
    filledWith,
    keptThings,
    killed,
    lean,
    gain,
    hand,
    has,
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
    swap,
    take,
    type Tile,
    unnamed,
    viewAt,
} from './paper-quest';

export interface Bits {
    stage: number;
    g: boolean;
    h: boolean;
    i: boolean;
    /** The Blasts that ever landed: the server keeps them till the quest is done. */
    blasts: number[];
    /** His piece lies where he fell. */
    lies: boolean;
    /** Blasts that splash before each lands. */
    splashes: number;
    /** Times the big net fills the pack with boots before it holds a bass. */
    junk: number;
}
type W = Paper<Bits>;

const OVER_MINE = 6400;
type Part = 'mine' | 'north' | 'south' | 'gold' | 'demon' | 'ship' | 'brimhaven' | 'johnathon' | 'land';
const within = ([x, z]: Tile, x0: number, x1: number, z0: number, z1: number) =>
    x >= x0 && x <= x1 && z >= z0 && z <= z1;
export const partOf = (at: Tile): Part => {
    if (within(at, 2690, 2745, 9660, 9725)) {
        if (within(at, 2714, 2727, 9711, 9719)) return 'north';
        if (within(at, 2713, 2726, 9664, 9671)) return 'south';
        return within(at, 2728, 2745, 9679, 9697) ? 'gold' : 'mine';
    }
    if (within(at, 3070, 3150, 9820, 9980)) return 'demon';
    if (at[2] === 1 && within(at, 2670, 2790, 3225, 3275)) return 'ship';
    if (within(at, 2740, 2960, 2880, 3240)) return 'brimhaven';
    return 'land';
};
const inPart = (w: W, part: Part) => {
    if (partOf(w.at) !== part) throw new Error(`in the ${partOf(w.at)}, not the ${part}`);
};
const locked = (open: boolean) => {
    if (!open) throw new Error('This door is locked.');
};
const door =
    (from: Part, at: Tile, opens: (b: Bits) => boolean): Act<Bits> =>
    w => {
        inPart(w, from);
        locked(opens(w.bits));
        w.at = at;
    };
const lever =
    (which: 'g' | 'h' | 'i', part: Part, to: boolean): Act<Bits> =>
    w => {
        inPart(w, part);
        // pulled until it says what the phase waits for
        if (w.bits[which] === to) hear(w, `The lever is now ${to ? 'down' : 'up'}.`);
        w.bits[which] = to;
        hear(w, `The lever is now ${to ? 'up' : 'down'}.`);
    };
const mines: Act<Bits> = w => {
    inPart(w, 'gold');
    gain(w, 'perfect_gold_ore');
    hear(w, 'You manage to mine some gold.');
};
const buys =
    (item: string, price: number): Act<Bits> =>
    w => {
        pay(w, price);
        gain(w, item);
    };
const G2H1 = (b: Bits) => b.g && !b.h;
const G2H2 = (b: Bits) => b.g && b.h;
const G1H2 = (b: Bits) => !b.g && b.h;

const dimintheis: Act<Bits> = w => {
    if (w.bits.stage > 2 && has(w, 'family_crest')) {
        take(w, 'family_crest');
        w.bits.stage = 11;
    } else if (w.bits.stage === 0) {
        w.bits.stage = 1;
        hear(w, 'I thank you greatly adventurer! Also... if you find Caleb...');
    }
};
const caleb: Act<Bits> = w => {
    const { bits } = w;
    const fish = ['swordfish', 'bass', 'tuna', 'salmon', 'shrimp'];
    if (bits.stage === 1) {
        bits.stage = 2;
        hear(w, 'You will? It would help me a lot!');
    } else if (bits.stage === 2 && fish.every(f => has(w, f))) {
        take(w, ...fish);
        gain(w, 'avan_crest');
        bits.stage = 4;
        hear(w, "You exchange the fish for Caleb's piece of the crest.");
        hear(w, 'He said he was on some kind of search for treasure, or gold, or something out in the desert.');
    } else if (bits.stage === 3) {
        bits.stage = 4;
        hear(w, 'He said he was on some kind of search for treasure, or gold, or something out in the desert.');
    } else if (bits.stage >= 4 && !owns(w, 'avan_crest') && !has(w, 'family_crest')) hand(w, 'avan_crest');
};
const avan: Act<Bits> = w => {
    const { bits } = w;
    if (bits.stage === 5) {
        bits.stage = 6;
        hear(w, 'Unfortunately he has apparently returned to his home, somewhere in the mountains');
    } else if (bits.stage === 7 && has(w, 'perfect_ruby_ring') && has(w, 'perfect_ruby_necklace')) {
        take(w, 'perfect_ruby_ring', 'perfect_ruby_necklace');
        gain(w, 'caleb_crest');
        bits.stage = 8;
        hear(w, 'You hand Avan the perfect gold ring and necklace.');
    } else if (bits.stage >= 9 && !owns(w, 'caleb_crest') && !has(w, 'family_crest')) hand(w, 'caleb_crest');
};
const RUNES: Record<string, string[]> = {
    'Death rune': ['deathrune'],
    'Air rune': ['airrune'],
    'Water rune': ['waterrune'],
    'Earth rune': ['earthrune'],
    'Fire rune': ['firerune'],
    'Law rune': ['lawrune'],
};
const spend = (w: W, item: string, n: number) => {
    const at = w.pack.findIndex(e => e.startsWith(`${item}:`));
    const left = at < 0 ? -1 : Number(w.pack[at]!.split(':')[1]) - n;
    if (left < 0) throw new Error(`fewer than ${n} ${item}`);
    if (left) w.pack[at] = `${item}:${left}`;
    else w.pack.splice(at, 1);
};
/** His gate lets one through and shuts behind it. */
const needIn = (w: W) => {
    if (partOf(w.at) !== 'demon' || w.at[1] > 9945) throw new Error('not in his den');
};
const varrock: Act<Bits> = w => {
    spend(w, 'lawrune', 1);
    spend(w, 'firerune', 1);
    spend(w, 'airrune', 3);
    w.at = [3213, 3424, 0];
};
const blast =
    (n: number, runes: Record<string, number>): Act<Bits> =>
    w => {
        needIn(w);
        for (let i = 0; i <= w.bits.splashes; i++) for (const [r, k] of Object.entries(runes)) spend(w, r, k);
        if (!w.bits.blasts.includes(n)) w.bits.blasts.push(n);
        hear(w, 'Chronozon weakens...');
    };
const kit = bankBy<Bits>(asked =>
    asked === 'Coins'
        ? ['coins']
        : asked === 'Uncut ruby'
          ? ['uncut_ruby']
          : asked === 'Lobster'
            ? ['lobster']
            : (RUNES[asked] ?? (asked.startsWith('{') ? ['steel_pickaxe'] : [])),
);

/** What the start save's bank has; the pickaxe is asked for by its kind. */
const banked = (i: unknown) =>
    typeof i !== 'string' || (i in RUNES ? i !== 'Death rune' : ['Coins', 'Lobster', 'Uncut ruby'].includes(i));

const sip: Act<Bits> = w => {
    const dose = [1, 2, 3, 4].find(n => has(w, `${n}doseantipoison`));
    if (!dose) throw new Error('none held');
    take(w, `${dose}doseantipoison`);
    gain(w, dose === 1 ? 'vial_empty' : `${dose - 1}doseantipoison`);
    hear(w, 'You drink some of your antipoison potion.');
};
export const quest: PaperQuest<Bits> = {
    plan,
    id: 'crest',
    levels: { Magic: 88 },
    tab: b => (b.stage === 0 ? 'none' : b.stage === 11 ? 'done' : 'started'),
    // crest_journal.rs2: what is struck out stays, the last line is the stage's
    journal: ({ bits: { stage } }) =>
        [
            "I have agreed to restore Dimintheis' family crest to him.",
            stage > 1 ? 'I found Caleb working as a Chef in Catherby and told him of my Quest' : '',
            stage > 5 ? 'I found Avan by some gold rocks North of Al-Kharid.' : '',
            stage > 7
                ? "Avan gave me his crest piece in return for a ruby ring and ruby necklace made of high quality 'perfect gold'."
                : '',
            stage > 9 ? 'I found Johnathan looking very ill at the Jolly Boar Inn.' : '',
            [
                '',
                'I need to find his son Caleb. The last Dimintheis heard of',
                'Caleb will let me have his piece in return for:',
                'I have one crest piece, I need to find the other two',
                'Caleb told me his brother Avan is on a treasure hunt in the desert somewhere',
                'The Al-Kharid Gem Trader told me that Avan is wearing a yellow cape',
                'I should find a dwarf named Boot who lives somewhere in the mountains',
                "Boot told me 'perfect gold' can be found underground",
                'The final crest piece is with their brother Johnathon who is a magical demon hunter',
                'I found Johnathon looking very ill at the Jolly Boar Inn',
                'Johnathon lost his piece of the family crest to a demon named Chronozon',
            ][stage],
        ].join(' '),
    npcs: w => (partOf(w.at) === 'demon' ? [{ npc: 'chronozon' }] : []),
    logOut: w => void (w.bits.lies = false),
    others: () => ({ biohazard: 'done' }),
    way: (w, to) => {
        const [here, there] = [partOf(w.at), partOf(to)];
        if (['north', 'south', 'gold'].includes(here) && here !== there && (to[1] ?? 0) > OVER_MINE)
            throw new Error(`no way from the ${here} to the ${there}`);
        if (here === 'mine' && here !== there && (to[1] ?? 0) < OVER_MINE)
            throw new Error('the ladder up is no way for the walker');
        if (['north', 'south', 'gold'].includes(there) && here !== there) throw new Error(`no way into the ${there}`);
        if (here === 'brimhaven' && here !== there) throw new Error('no way off Karamja for the walker');
        if (there === 'mine' && here !== there) throw new Error('the ladder down is no way for the walker');
    },
    acts: {
        'to-heal': w => void (w.at = [3185, 3440, 0]),
        kit: (w, p) => {
            if (partOf(w.at) === 'brimhaven') throw new Error('no bank on Karamja');
            const { withdraw } = p as { withdraw: { item?: unknown; best?: string }[] };
            kit(w, {
                ...p,
                withdraw: withdraw.filter(
                    x => banked(x.item) || [...w.bank, ...w.pack].some(e => display(e) === x.item),
                ),
            });
        },
        food: kit,
        lighten: kit,
        runes: (w, p) => {
            for (const { item, count } of (p as { buy: { item: string; count: number }[] }).buy) {
                pay(w, count * (item === 'Death rune' ? 30 : 4));
                const obj = RUNES[item]![0]!;
                const held = w.pack.findIndex(e => e.startsWith(`${obj}:`));
                if (held < 0) gain(w, `${obj}:${count}`);
                else w.pack[held] = `${obj}:${Number(w.pack[held]!.split(':')[1]) + count}`;
            }
        },
        dimintheis,
        'dimintheis-far': dimintheis,
        'dimintheis-end': dimintheis,
        'mine-down': w => void (w.at = [2696, 9683, 0]),
        'g-up': lever('g', 'mine', true),
        'g-up-again': lever('g', 'mine', true),
        'g-down': lever('g', 'mine', false),
        'h-up': lever('h', 'south', true),
        'h-down': lever('h', 'south', false),
        'i-up': lever('i', 'north', true),
        // Without a line to wait for, a locked door's answer is an effect: the phase ends done on this side.
        'south-in-a': w => {
            inPart(w, 'mine');
            if (G2H1(w.bits)) w.at = [2722, 9671, 0];
        },
        'south-in-b': door('mine', [2719, 9671, 0], G2H2),
        'south-out': door('south', [2719, 9672, 0], G2H2),
        'south-again': door('mine', [2719, 9671, 0], G2H2),
        'south-leave': door('south', [2722, 9672, 0], G2H1),
        'north-in': door('mine', [2723, 9711, 0], G1H2),
        'north-out': door('north', [2723, 9710, 0], G1H2),
        // the Hellhounds go for whoever comes in
        'gold-door': (w, p) => {
            door('mine', [2728, 9690, 0], b => G2H1(b) && b.i)(w, p);
            w.attacked = w.at;
        },
        'gold-leave': w => {
            spend(w, 'lawrune', 2);
            spend(w, 'waterrune', 2);
            w.at = [2661, 3305, 0];
        },
        'mine-up': w => {
            inPart(w, 'mine');
            w.at = [2696, 3283, 0];
        },
        'gold-out': door('gold', [2727, 9690, 0], () => true),
        'gold-a': mines,
        'gold-b': mines,
        salmon: buys('salmon', 60),
        'brimhaven-fish': w => {
            pay(w, 390);
            gain(w, 'swordfish', 'tuna');
        },
        antipoison: (w, p) => {
            for (let i = (p as { buy: { count: number }[] }).buy[0]!.count; i > 0; i--)
                buys('3doseantipoison', 432)(w, p);
        },
        'sip-in': sip,
        'sip-out': sip,
        sail: w => {
            if (partOf(w.at) === 'brimhaven') throw new Error('no captain here');
            pay(w, 30);
            w.at = [2775, 3234, 1];
        },
        'ashore-brimhaven': w => void (w.at = [2772, 3234, 0]),
        'to-varrock': varrock,
        'piece-home': varrock,
        'to-catherby': w => {
            for (const [r, k] of [
                ['lawrune', 1],
                ['airrune', 5],
            ] as const)
                spend(w, r, k);
            w.at = [2757, 3478, 0];
        },
        'fare-room': w => void w.pack.splice(w.pack.indexOf(foodIn(w)), 1),
        fare: w => gain(w, 'coins:30'),
        ferry: w => {
            pay(w, 30);
            w.at = [3032, 3217, 1];
        },
        cross: w => void (w.at = [3029, 3217, 0]),
        'ashore-ardougne': w => void (w.at = [2683, 3272, 0]),
        nets: (w, p) => {
            for (const { item } of (p as { buy: { item: string }[] }).buy)
                buys(item === 'Small fishing net' ? 'net' : 'big_net', 20)(w, p);
        },
        shrimps: w => {
            need(w, 'net');
            gain(w, 'raw_shrimp');
        },
        bass: w => {
            need(w, 'big_net');
            if (w.bits.junk > 0) {
                w.bits.junk--;
                while (w.pack.length < 28) gain(w, 'leather_boots');
                return;
            }
            gain(w, 'raw_bass');
        },
        'cook-shrimps': w => swap(w, 'raw_shrimp', 'shrimp'),
        'cook-bass': w => swap(w, 'raw_bass', 'bass'),
        caleb,
        'caleb-salad': caleb,
        'caleb-where': caleb,
        'caleb-lost': caleb,
        'nets-away': w => void (w.pack = w.pack.filter(i => i !== 'net' && i !== 'big_net')),
        trader: w => {
            if (w.bits.stage !== 4) return;
            w.bits.stage = 5;
            hear(w, "Maybe we'll all get lucky and the scorpions will deal with him.");
        },
        moulds: (w, p) => {
            for (const { item } of (p as { buy: { item: string }[] }).buy)
                buys({ 'Ring mould': 'ring_mould', 'Necklace mould': 'necklace_mould', Chisel: 'chisel' }[item]!, 5)(
                    w,
                    p,
                );
        },
        'cut-a': w => swap(w, 'uncut_ruby', 'ruby'),
        'cut-b': w => swap(w, 'uncut_ruby', 'ruby'),
        'smelt-a': w => swap(w, 'perfect_gold_ore', 'perfect_gold_bar'),
        'smelt-b': w => swap(w, 'perfect_gold_ore', 'perfect_gold_bar'),
        ring: w => {
            need(w, 'ring_mould');
            swap(w, ['perfect_gold_bar', 'ruby'], 'perfect_ruby_ring');
        },
        necklace: w => {
            need(w, 'necklace_mould');
            swap(w, ['perfect_gold_bar', 'ruby'], 'perfect_ruby_necklace');
        },
        avan,
        'avan-jewels': avan,
        'avan-lost': avan,
        boot: w => {
            if (w.bits.stage === 6) w.bits.stage = 7;
            hear(w, 'the very best quality gold that I know of, is just East of the large city Ardougne');
        },
        johnathon: w => {
            if (w.bits.stage === 8) w.bits.stage = 9;
            hear(w, 'The.. poison.. it is all.. too much... My head... will not... stop spinning...');
        },
        ...Object.fromEntries(
            [1, 2, 3, 4].map((dose): [string, Act<Bits>] => [
                `cure-${dose}`,
                w => {
                    if (w.bits.stage !== 9) throw new Error('Why would I do that?');
                    take(w, `${dose}doseantipoison`);
                    w.bits.stage = 10;
                    hear(w, "Ooooh... thank you... Wow! That's completely cured me!");
                },
            ]),
        ),
        'blast-1': blast(1, { deathrune: 1, airrune: 3 }),
        'blast-2': blast(2, { deathrune: 1, airrune: 3, waterrune: 3 }),
        'blast-3': blast(3, { deathrune: 1, airrune: 3, earthrune: 4 }),
        'blast-4': blast(4, { deathrune: 1, airrune: 4, firerune: 5 }),
        room: w => take(w, foodIn(w)),
        'den-gate': w => {
            if (partOf(w.at) !== 'demon') throw new Error('no gate here');
            w.at = [3090, 9945, 0];
        },
        'den-wait': () => {},
        demon: w => {
            w.at = [3087, 9938, 0];
            if (w.bits.blasts.length < 4) hear(w, 'Chronozon regenerates...');
            else w.bits.lies = w.bits.stage === 10;
        },
        piece: w => {
            if (!w.bits.lies) throw new Error('no Crest part appeared');
            gain(w, 'johnathon_crest');
            w.bits.lies = false;
        },
        altar: w => void (w.points = 70),
        restore: w => swap(w, ['johnathon_crest', 'avan_crest', 'caleb_crest'], 'family_crest'),
    },
};
export const fresh = (o: Partial<Bits> = {}): W =>
    start(
        [2655, 3283, 0],
        { stage: 0, g: false, h: false, i: false, blasts: [], lies: false, splashes: 0, junk: 0, ...o },
        [],
        ['rune_scimitar'],
    );

/** Every state of a run, and every way to start again from it. A world of its own a file: each takes half a minute. */
export const sweep = (name: string, o: Partial<Bits>) =>
    describe(`family-crest from every state of a run, ${name}`, () => {
        const plain = play(quest, fresh(o));
        const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(quest, plain.states, of);
        test('the plain run ends the quest', () => expect(plain.stuck).toBeUndefined());
        test('restarted', () => expect(stuck(w => [restarted(quest, w)])).toEqual([]));
        test('killed in the fight, where no journal opens', () =>
            expect(stuck(w => (['demon', 'gold'].includes(partOf(w.at)) ? [restartedInFight(quest, w)] : []))).toEqual(
                [],
            ));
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
        // The rubies are not to be had again: the plan says so and stops (bankNeeds).
        test('each item lost', () => expect(stuck(w => eachLost(quest, w, /ruby|^steel_pickaxe/))).toEqual([]), 60_000);
        // The brothers look in the bank and give no second piece while one lies there.
        test('each item banked', () => expect(stuck(w => eachBanked(quest, w, /./))).toEqual([]), 60_000);
        test('all of it banked', () =>
            expect(stuck(w => [{ ...restarted(quest, w), pack: [], bank: w.pack }])).toEqual([]));
        test('what it names is in the content', () => expect(offContent(quest, plain.states)).toEqual([]), 60_000);
    });

/** Apart from the rest, for its many plays. */
export const foodSweep = (name: string, o: Partial<Bits>) =>
    test(`family-crest with every count of food, of one kind and of another, ${name}`, () => {
        const plain = play(quest, fresh(o));
        const foods = ['shark', 'swordfish', 'trout'];
        expect(stuckFrom(quest, plain.states, w => eachFood(quest, w, 'lobster', foods))).toEqual([]);
    }, 180_000);
export const thingSweep = (name: string, o: Partial<Bits>) =>
    test(`family-crest with a pack full of any one thing its keep lists name, ${name}`, () => {
        const plain = play(quest, fresh(o));
        const things = [...keptThings(quest, plain.states), 'rune_scimitar', 'steel_pickaxe'];
        expect(stuckFrom(quest, plain.states, w => things.map(i => filledWith(quest, w, i)))).toEqual([]);
    }, 180_000);

const troutBanked = (left: number) => play(quest, { ...fresh(), larder: 'trout', left });
const spent = (w: W, points: number) => ({ ...restarted(quest, w), points });
const RUNES_LEFT = {
    none: [],
    few: ['deathrune:8', 'airrune:67', 'waterrune:11', 'earthrune:12', 'firerune:15'],
    enough: ['deathrune:12', 'airrune:39', 'waterrune:9', 'earthrune:12', 'firerune:15'],
};
/** A bank without a rune, and with no coins but those that lie in it. */
const poorer =
    (act: Act<Bits>): Act<Bits> =>
    (w, p) => {
        const { withdraw } = p as { withdraw: { item?: unknown }[] };
        const lies = (item: unknown) => [...w.bank, ...w.pack].some(e => display(e) === item);
        const none = (item: unknown) => typeof item === 'string' && (item in RUNES || item === 'Coins') && !lies(item);
        act(w, { ...p, withdraw: withdraw.filter(x => !none(x.item) && !(String(x.item) in RUNES)) });
    };
const noRunesBanked: PaperQuest<Bits> = {
    ...quest,
    acts: { ...quest.acts, kit: poorer(quest.acts.kit!), food: poorer(quest.acts.food!) },
};
/** The bank runs dry, the Prayer points are gone, or a step in the den is refused. */
export const leanSweep = () =>
    describe('family-crest with little left', () => {
        const plain = play(quest, fresh());
        const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(quest, plain.states, of);
        test(
            'every count of the poorest food, in the pack or in the bank: done, or told how much is wanting',
            () => expect(unnamed(stuck(w => lean(quest, w)))).toEqual([]),
            120_000,
        );
        test('it sets out with just what it asks for', () => {
            expect(troutBanked(12).stuck).toBeUndefined();
            expect(troutBanked(11).stuck).toContain('plan needs food that heals 7 Hitpoints more for the quest');
        });
        test('no Prayer point left', () => {
            expect(stuck(w => [spent(w, 0), spent(w, 5), { ...spent(w, 0), larder: 'trout', left: 12 }])).toEqual([]);
        });
        test('out of the den with none to four Blasts told of: it buys runes and goes in, or names the coins', () => {
            const { world: before } = plain.states.findLast(x => x.phase === 'den')!;
            const pieces = before.pack.filter(e => !/rune:/.test(e));
            const seen = [0, 1, 2, 3, 4].flatMap(told =>
                Object.entries(RUNES_LEFT).flatMap(([left, runes]) =>
                    [3000, 0].map(coins => {
                        const from = killed(before);
                        from.pack = [...pieces, ...runes];
                        from.bank = coins ? [`coins:${coins}`] : [];
                        for (let n = 0; n < told; n++) hear(from, 'Chronozon weakens...');
                        const { stuck: why, path } = play(noRunesBanked, from);
                        const end = why
                            ? why.replace(/ at \(.*/, '')
                            : `done${path.includes('runes') ? ', bought' : ''}`;
                        return [told, left, coins, end] as const;
                    }),
                ),
            );
            for (const [told, left, coins, end] of seen)
                expect([told, left, coins, end]).toEqual([
                    told,
                    left,
                    coins,
                    left === 'enough'
                        ? 'done'
                        : coins
                          ? 'done, bought'
                          : expect.stringMatching(/^plan needs \d+ Coins for Aubury's runes/),
                ]);
        });
        test('a crest piece that cannot be had three times is left, and the run ends outside', () => {
            const none: PaperQuest<Bits> = {
                ...quest,
                acts: {
                    ...quest.acts,
                    piece: () => {
                        throw new Error('other players stayed in view');
                    },
                },
            };
            const { stuck: why, path, end } = play(none, fresh());
            expect(why).toBeDefined();
            expect(path.filter(p => p === 'piece')).toHaveLength(3);
            expect(end.at[1]).toBeLessThan(OVER_MINE);
        });
        test('a player who attacks at the gate ends the wait there, and the next step leads out', () => {
            const { world: waits } = plain.states.findLast(x => x.phase === 'den-gate')!;
            const v = viewAt(quest, waits);
            const { combatLevel } = v.state.player!;
            const [x, z] = waits.at;
            v.state.nearbyPlayers = [
                { kind: 'player', index: 2, name: 'Bob', combatLevel, x: x + 1, z, distance: 1, headicons: 1 },
            ];
            v.last = { phase: 'den-wait', status: 'failed', reason: '', code: 'attacked' };
            expect(plan.phases.find(p => !p.when || p.when(v))?.name).toBe('player-near');
        });
        test('a step refused in the Wilderness is no place to end', () => {
            for (const phase of ['den-gate', 'den-in', 'blast-1', 'blast-3', 'demon', 'piece']) {
                const { stuck: why, end } = play(quest, { ...fresh(), refuses: [phase, 'no'] });
                expect([phase, why]).toEqual([phase, expect.stringContaining("a way through Chronozon's den")]);
                expect(end.at[1]).toBeLessThan(OVER_MINE);
            }
        });
    });
