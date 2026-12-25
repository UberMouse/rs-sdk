// Every state a run of Throne of Miscellania comes through, and from each: a restart, one with a full pack, a death, and
// each item lost or banked. What the acts do is read off server/content/scripts/quests/quest_misc and
// areas/area_miscellania. No fight in it, so no column for a restart in one.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/throne-of-miscellania';
import { offContent } from './paper-content';
import {
    banksUpstairs,
    type Act,
    bankBy,
    count,
    dead,
    eachBanked,
    eachFood,
    eachLost,
    filledWith,
    keptThings,
    gain,
    hand,
    hear,
    owns,
    packFull,
    type Paper,
    type PaperQuest,
    pay,
    play,
    restarted,
    start,
    stoppedUpstairs,
    stuckFrom,
    take,
    type Tile,
} from './paper-quest';

interface Bits {
    /** `%misc_quest` / 10; 10 is done. */
    stage: number;
    /** 0 not spoken to, 1 to 3 the rounds, 4 she agreed. */
    round: number;
    /** Questions of this round answered right. */
    right: number;
    given: boolean;
    emoted: boolean;
    /** Of 127. */
    approval: number;
    guard: boolean;
    /** The account's: Prince Brand is courted then. */
    woman: boolean;
}
type W = Paper<Bits>;
const BANK: Tile = [2946, 3369, 0];
const onIsland = (w: W) => w.at[0] >= 2480 && w.at[0] <= 2632 && w.at[1] >= 3835 && w.at[1] <= 3910;
const by =
    (x: number, z: number, level: number, act: Act<Bits>): Act<Bits> =>
    (w, p) => {
        if (!onIsland(w)) throw new Error('not on the islands');
        w.at = [x, z, level];
        act(w, p);
    };
/** princess_astrid.rs2 and prince_brand.rs2. */
const HER = {
    at: [2502, 3868, 1] as Tile,
    asks: [
        [
            'So, you practice archery? I see you have a bow mounted on your wall.',
            'So, tell me about all these other admirers you have.',
            'What do you think of Advisor Ghrim?',
        ],
        [
            'So why are you so interested in archery?',
            'What would you do if you ruled this Kingdom?',
            "So what's the history of these islands?",
        ],
        [
            'What do you think of your brother?',
            'Do you go out into battle often?',
            'So, my dear, what do you think of Miscellania?',
        ],
    ],
    right: [
        [/Archery is a noble art/, /Hahahaha/, /He's been very helpful/],
        [/I'm quite fond of it myself/, /That sounds like a good idea/, /What happened next/],
        [/And what a great bard/, /much opportunity to/, /lovely little country/],
    ],
    last: [
        'Haha! Oh yes, quite the bard, he is.',
        'Perhaps you could take me with you sometime, dear.',
        "I'm glad you like it.",
    ],
    idle: ['Good day, Sir.', 'Good day, Princess.', 'Hello, dear.'],
    risen: ["You may call me 'Princess'.", 'let us just say you have made it onto the shortlist.'],
    gift: /^((oak|willow|maple|yew|magic)_)?(shortbow|longbow)$/,
    sees: (x: number, z: number) => x >= 2498 && x <= 2502 && z >= 3866 && z <= 3871,
    emote: 'You dance well, Sir.',
    yes: "Oh, my dear, I thought you'd never ask! Of course I'll marry you!",
};
const HIM: typeof HER = {
    at: [2502, 3852, 1],
    asks: [
        [
            'I composed a poem, would you like to hear it?',
            'I am surprised you do not have hordes of admirers vying to be your significant other',
            'So, you practice the harp? I see you have one over there.',
        ],
        [
            'What would you do if you became ruler of Miscellania?',
            'I composed a saga, would you like to hear it?',
            'So, why did you decide to become a bard?',
        ],
        [
            'I wrote a song about you. Would you like to hear it?',
            'Tell me, have you ever composed any poems yourself?',
            'What do you think of your sister?',
        ],
    ],
    right: [
        [/Be still, my heart/, /They don't understand your poetry/, /You will be the greatest bard/],
        [/A much nobler pursuit/, /How inspiring/, /How poetic/],
        [/That was lovely/, /presume to have the skill/, /I'm glad to hear it/],
    ],
    last: [
        "I'm glad you liked it, my darling.",
        "You're right, it takes great skill and inspiration to be a great poet such as myself.",
        "Of course, she couldn't understand as well as you do, my dear.",
    ],
    idle: ['Good day, Madam.', 'Good day, my Prince.', 'Hello, dear.'],
    risen: [
        'Then I shall I call you Hilda, Madam, and you shall call me Prince.',
        'my heart is a maze of inescapable tunnels, and you are the light at the end of one of them.',
    ],
    gift: /^(chocolate_)?cake$/,
    sees: (x: number, z: number) => x >= 2498 && x <= 2502 && z >= 3849 && z <= 3854,
    emote: "Thank you. It's nice to be appreciated.",
    yes: 'My heart is an open book to you, my darling, and all the pages say yes... "Yes"!',
};
type Who = typeof HER;
/** The other one takes nothing: "No thank you, Sir." */
const mine = (w: W, who: Who) => {
    if (w.bits.woman !== (who === HIM)) throw new Error('No thank you.');
};
const court =
    (who: Who): Act<Bits> =>
    (w, p) => {
        mine(w, who);
        const { bits } = w;
        if (bits.stage === 0 || bits.round === 4) return hear(w, who.idle[0]!);
        if (bits.round === 0) {
            bits.round = 1;
            return hear(w, who.idle[0]!, 'I am willing to give you a chance; if you impress me enough');
        }
        const n = bits.round - 1;
        if (bits.right === 3 && bits.given && (n === 1 || bits.emoted) && n < 2) {
            hear(w, who.risen[n]!);
            Object.assign(bits, { round: bits.round + 1, right: 0, given: false, emoted: false });
            return;
        }
        if (bits.right === 3) return hear(w, who.idle[n]!);
        hear(w, who.asks[n]![bits.right]!);
        const choice = new RegExp((p['choices'] as string[])[0]!, 'i').source;
        if (!who.right[n]![bits.right]!.source.split('|').every(a => choice.includes(a))) throw new Error('no answer');
        // Her options come in any order, and a laugh is offered to the third of the second round: it may be taken.
        if (who === HER && n === 1 && bits.right === 2 && choice.includes('Hahahaha'))
            return hear(w, "It's not that funny.", 'Well excuse me, Princess!');
        if (n === 2) hear(w, who.last[bits.right]!);
        bits.right++;
    };
/** The first thing of the pack that he or she takes. */
const one = (w: W, takes: RegExp) => {
    const found = w.pack.find(i => takes.test(i));
    if (!found) throw new Error(`I couldn't possibly accept this: ${takes} not held`);
    return found;
};
const gives =
    (who: Who, round: number, takes: RegExp, thanks: string): Act<Bits> =>
    w => {
        mine(w, who);
        const item = one(w, takes);
        if (w.bits.round !== round) throw new Error("I couldn't possibly accept this.");
        if (w.bits.given) return hear(w, "You've already given me some, but thank you.");
        take(w, item);
        w.bits.given = true;
        hear(w, thanks);
    };
const emotes =
    (who: Who, round: number, line: string): Act<Bits> =>
    w => {
        mine(w, who);
        const [x, z, level] = w.at;
        if (level !== 1 || !who.sees(x, z)) throw new Error('nobody sees it');
        if (w.bits.round !== round) throw new Error('another answer');
        w.bits.emoted = true;
        hear(w, line);
    };
const suit = (who: Who, tag: string): Record<string, Act<Bits>> => {
    const by1 = (act: Act<Bits>) => by(...(who.at as [number, number, number]), act);
    return Object.fromEntries(
        Object.entries({
            floor: (w: W) => void (w.at = who === HER ? [2500, 3867, 1] : [2502, 3853, 1]),
            applaud: emotes(who, 1, who.emote),
            kiss: emotes(who, 3, 'You flatter me.'),
            flowers: by1(gives(who, 1, /^flowers_waterfall/, "Thank you! They're lovely!")),
            gift: by1(gives(who, 2, who.gift, "Thank you! It's lovely!")),
            ring: by1(w => {
                mine(w, who);
                if (w.bits.round !== 3 || w.bits.right < 3 || !w.bits.emoted)
                    throw new Error("I couldn't possibly accept this.");
                take(w, one(w, /^(gold|sapphire|emerald|ruby|diamond)_ring$/));
                w.bits.round = 4;
                hear(w, who.yes);
            }),
        })
            .flatMap(([name, act]) => [
                [`${name}${tag}`, act],
                [`${name}${tag}-again`, act],
            ])
            .concat(
                ['', ...Array.from({ length: 13 }, (_, n) => `-${n}`)].flatMap(n =>
                    ['', '-on'].map(on => [`court${n}${tag}${on}`, by1(court(who))] as [string, Act<Bits>]),
                ),
            ),
    );
};
const talks =
    (from: number, line: string): Act<Bits> =>
    w => {
        if (w.bits.stage !== from) throw new Error(`stage ${w.bits.stage}, not ${from}`);
        w.bits.stage = from + 1;
        hear(w, line);
    };
const king: Act<Bits> = w => {
    const { bits } = w;
    if (bits.round === 4) hear(w, 'Excellent, excellent.');
    hear(w, bits.approval >= 96 ? 'the population would be glad to have you as a ruler' : 'not yet very supportive');
    if (bits.round === 4 && bits.approval >= 96) bits.stage = 10;
};
const weeds: Act<Bits> = (w, p) => {
    if (!w.worn.some(i => i.endsWith('_sickle'))) throw new Error('You need a sickle to weed this herb.');
    w.bits.approval = Math.min(127, w.bits.approval + (p['count'] as number));
};
const OBJS: Record<string, string> = { Coins: 'coins', 'Law rune': 'lawrune', 'Air rune': 'airrune' };
/** Enough of each for the deaths of a sweep. */
const STOCK = ['shortbow', 'cake', 'gold_ring', 'iron_bar', 'logs'].flatMap(i => [i, i, i]);
const [KING, QUEEN, GHRIM] = [
    [2501, 3859, 1],
    [2612, 3877, 1],
    [2499, 3857, 1],
] as const;
const queen = (act: Act<Bits>) => by(...QUEEN, act);
const flowers: Act<Bits> = by(2514, 3866, 0, w => {
    pay(w, 15);
    gain(w, 'flowers_waterfall_quest_mixed');
});
const wears =
    (item: string): Act<Bits> =>
    w => {
        take(w, item);
        w.pack.push(...w.worn.splice(0));
        w.worn.push(item);
    };

const banks: Act<Bits> = bankBy(asked => (OBJS[asked] ? [OBJS[asked]] : []));

const quest: PaperQuest<Bits> = {
    plan,
    id: 'misc',
    remembers: 8,
    levels: { Herblore: 46, Magic: 88 },
    others: () => ({ hero: 'done', viking: 'done' }),
    tab: b => (b.stage === 0 ? 'none' : b.stage === 10 ? 'done' : 'started'),
    // misc_journal.rs2: what is struck out stays, the marriage's line is the last
    journal: ({ bits: { stage, round, approval, woman } }) =>
        [
            'I offered to become the new ruler of Miscellania.',
            stage === 1 ? 'I need to negotiate peace with Etceteria.' : 'I talked to Queen Sigrid.',
            stage === 2 ? 'She wants King Vargas to recognise Etceteria as a sovereign nation.' : '',
            stage > 2
                ? 'She wants King Vargas to recognise Etceteria as a sovereign nation. I talked to King Vargas.'
                : '',
            stage === 3 ? 'King Vargas will recognise Etceteria if it changes its national anthem.' : '',
            stage > 3
                ? 'King Vargas will recognise Etceteria if it changes its national anthem. I talked to Queen Sigrid.'
                : '',
            stage === 4 ? 'I need to find a bard to compose the anthem.' : '',
            stage > 4 ? "Prince Brand composed an anthem, but it's not very good." : '',
            stage > 5 ? 'Advisor Ghrim made a better version.' : '',
            stage > 6 ? 'Queen Sigrid gave me the treaty for the King to sign.' : '',
            stage > 7 ? 'I gave the King the treaty.' : '',
            stage > 8 ? 'I gave the King the giant pen, and he signed the treaty.' : '',
            stage === 9 && approval < 96 ? 'I need to get the support of the population.' : '',
            round === 4
                ? `The ${woman ? 'Prince' : 'Princess'} agreed to marry me.`
                : `I need to get the ${woman ? 'Prince' : 'Princess'} to agree to marry me.`,
        ].join(' '),
    way: (w, to) => {
        const there = to[0] >= 2480 && to[0] <= 2632 && to[1] >= 3835 && to[1] <= 3910;
        if (there !== onIsland(w)) throw new Error('no way over the sea');
    },
    acts: {
        gifts: banks,
        kit: banks,
        'gifts-isle': banks,
        'kit-isle': banks,
        north: w => {
            for (const [rune, n] of [
                ['lawrune', 1],
                ['airrune', 5],
            ] as const) {
                const left = count(w, rune) - n;
                if (left < 0) throw new Error(`no ${rune}`);
                take(w, rune);
                if (left) w.pack.push(`${rune}:${left}`);
            }
            w.at = [2757, 3478, 0];
        },
        sail: w => {
            if (onIsland(w)) throw new Error('there already');
            w.at = [2580, 3845, 0];
        },
        'flowers-buy': flowers,
        'flowers-buy-again': flowers,
        guard: by(2506, 3856, 1, w => {
            w.bits.guard = true;
            hear(w, 'Then you may pass.');
        }),
        king: by(...KING, w => {
            if (!w.bits.guard) throw new Error("the King won't give an audience");
            w.bits.approval = 32;
            hear(
                w,
                w.bits.woman
                    ? 'You will have to convince my son, Prince Brand, to marry you.'
                    : 'You will have to convince my daughter, Princess Astrid, to marry you.',
            );
            talks(0, 'one may not become ruler of the kingdom if one is not part of the royal family.')(w, {});
        }),
        ...suit(HER, ''),
        ...suit(HIM, '-prince'),
        'queen-peace': queen(talks(1, 'I shall go ask him to officially recognise Etceteria.')),
        'king-anthem': by(...KING, talks(2, "I'm sure I can convince her there are better anthems.")),
        'queen-bard': queen(talks(3, "I'll see what I can do, Your Majesty.")),
        brand: by(2502, 3852, 1, w => {
            if (w.bits.stage < 4 || w.bits.stage > 6) throw new Error('no anthem asked for');
            w.bits.stage = Math.max(5, w.bits.stage);
            hand(w, 'misc_awful_anthem');
        }),
        ghrim: by(...GHRIM, w => {
            take(w, 'misc_awful_anthem');
            w.bits.stage = 6;
            gain(w, 'misc_good_anthem');
        }),
        'queen-treaty': queen(w => {
            take(w, 'misc_good_anthem');
            talks(6, 'Here is a treaty declaring what we agreed to.')(w, {});
            gain(w, 'misc_treaty');
        }),
        'queen-lost': queen(w => {
            if (owns(w, 'misc_treaty')) return hear(w, 'Not yet, Your Majesty.');
            gain(w, 'misc_treaty');
        }),
        'king-treaty': by(...KING, w => {
            take(w, 'misc_treaty');
            talks(7, 'You will have to find a pen large enough for me to hold.')(w, {});
        }),
        nib: by(2551, 3897, 0, w => {
            if (w.bits.stage !== 8) throw new Error('nothing to ask for');
            take(w, 'iron_bar');
            gain(w, 'misc_giant_nib');
        }),
        pen: w => {
            take(w, one(w, /^((oak|willow|maple|yew|magic)_)?logs$/), 'misc_giant_nib');
            gain(w, 'misc_giant_pen');
        },
        sickle: by(2526, 3852, 0, w => {
            pay(w, 15);
            gain(w, 'iron_sickle');
        }),
        'sickle-on': wears('iron_sickle'),
        'silver-on': wears('silver_sickle'),
        weed: by(2527, 3851, 0, weeds),
        'weed-on': by(2527, 3851, 0, weeds),
        'king-pen': by(...KING, w => {
            take(w, 'misc_giant_pen');
            talks(8, 'And now, with a flourish, I sign the end of the rivalry')(w, {});
            king(w, {});
        }),
        ask: by(...GHRIM, w =>
            hear(
                w,
                `Currently, ${Math.floor((w.bits.approval * 100) / 127)}% of the population supports you.`,
                w.bits.approval >= 96
                    ? 'This is enough for you to become Regent'
                    : 'You will need 75 % of the population in your support in order to become Regent.',
            ),
        ),
        'king-end': by(...KING, king),
    },
};
const fresh = (woman: boolean): W => ({
    ...start(
        BANK,
        { stage: 0, round: 0, right: 0, given: false, emoted: false, approval: 0, guard: false, woman },
        [],
        ['rune_scimitar'],
    ),
    bank: [...STOCK],
});

describe.each([
    ['a man', false],
    ['a woman', true],
])('throne-of-miscellania from every state of a run, %s', (_name, woman) => {
    const plain = play(quest, fresh(woman));
    const stuck = (of: Parameters<typeof stuckFrom<Bits>>[2]) => stuckFrom(quest, plain.states, of);
    test('the plain run ends the quest', () => expect(plain.stuck).toBeUndefined());
    test('restarted', () => expect(stuck(w => [restarted(quest, w)])).toEqual([]));
    test(
        'every count of food, of one kind and of another',
        () => expect(stuck(w => eachFood(quest, w, 'lobster', ['shark', 'trout']))).toEqual([]),
        120_000,
    );
    test('restarted with a pack full of any one thing its keep lists name', () => {
        const things = [...keptThings(quest, plain.states), 'unstrung_shortbow', 'unstrung_longbow'];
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
    test('each item banked, and all of it', () =>
        expect(
            stuck(w => [
                ...eachBanked(quest, w, /./),
                { ...restarted(quest, w), at: BANK, pack: [], bank: [...w.pack, ...w.bank] },
            ]),
        ).toEqual([]));
    test('what it names is in the content', () => expect(offContent(quest, plain.states)).toEqual([]), 60_000);
});
